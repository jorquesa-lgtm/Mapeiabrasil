"""Shared helpers for the end-to-end checks.

These scripts drive a real Chrome against a local production build
(`npm run build && npx vite preview --port 4173`). Every call to the backend
(Supabase REST, edge functions, Stripe redirect) is intercepted and answered
by the test, so nothing is ever written to production and no e-mail is sent.
"""
import os
import re
import sys

from playwright.sync_api import sync_playwright  # noqa: F401  (re-exported)

BASE = (sys.argv[1] if len(sys.argv) > 1 else os.environ.get("BASE_URL", "http://localhost:4173")).rstrip("/")
SHOTS = os.environ.get("E2E_SCREENSHOT_DIR", "")
CORS = {"access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*"}
TRACKERS = re.compile(r"googletagmanager|facebook|fbevents|google-analytics|doubleclick")
STRIPE_MOCK = "/__stripe_mock.html"

results = []
page_errors = []


def launch(p):
    """Start Chrome. Uses the system Chrome; honours HTTPS_PROXY when set."""
    kwargs = {"headless": True}
    chrome = os.environ.get("CHROME_PATH")
    if chrome:
        kwargs["executable_path"] = chrome
    else:
        kwargs["channel"] = "chrome"
    proxy = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy")
    if proxy:
        kwargs["proxy"] = {"server": proxy, "bypass": "localhost,127.0.0.1"}
    return p.chromium.launch(**kwargs)


def phone(browser, **extra):
    return browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True, **extra)


def watch(page):
    page.on("pageerror", lambda e: page_errors.append(str(e)[:300]))
    page.route(TRACKERS, lambda r: r.abort())
    page.route("**" + STRIPE_MOCK, lambda r: r.fulfill(status=200, content_type="text/html", body="<h1>STRIPE MOCK</h1>"))


def check(name, cond, extra=""):
    results.append((name, bool(cond)))
    print(("PASS " if cond else "FAIL ") + name + (("  -> " + str(extra)[:300]) if (extra and not cond) else ""))


def visible(page, selector):
    return page.evaluate(
        """(s) => { const e = document.querySelector(s); if (!e) return false;
            const cs = getComputedStyle(e); return cs.display !== 'none' && cs.visibility !== 'hidden' && e.offsetParent !== null; }""",
        selector,
    )


def shot(page, name, **kw):
    if SHOTS:
        os.makedirs(SHOTS, exist_ok=True)
        page.screenshot(path=os.path.join(SHOTS, name + ".png"), **kw)


def finish():
    check("no uncaught page errors", page_errors == [], page_errors)
    failed = [n for n, ok in results if not ok]
    print(f"\n{len(results) - len(failed)}/{len(results)} passed")
    sys.exit(1 if failed else 0)
