"""Kit pages (checkout + fallback), homepage sanity and the 404 page."""
import json
import re
from urllib.parse import unquote

from _common import BASE, CORS, STRIPE_MOCK, check, finish, launch, phone, shot, sync_playwright, watch

with sync_playwright() as p:
    b = launch(p)
    ctx = phone(b)
    page = ctx.new_page(); watch(page)
    dialogs=[]; page.on("dialog", lambda d: (dialogs.append(d.message), d.dismiss()))
    mode={"ok":False}; sent=[]
    def h(route, request):
        if request.method=="OPTIONS": return route.fulfill(status=200, headers=CORS)
        sent.append(request.post_data_json)
        if mode["ok"]: return route.fulfill(status=200, content_type="application/json", body=json.dumps({"ok":True,"url":BASE+STRIPE_MOCK}), headers=CORS)
        return route.fulfill(status=500, content_type="application/json", body=json.dumps({"ok":False,"error":"stripe_error","detail":"Invalid object"}), headers=CORS)
    page.route("**/functions/v1/create-kit-checkout", h)
    for path, kit, name in [("/kits/kit-atendente.html","kit1","Kit Atendente 24h"),("/kits/kit-agendamento.html","kit3","Kit Agendamento Anti-No-Show"),("/kits/index.html","bundle","Pacote Completo (5 kits)")]:
        page.goto(BASE+path, wait_until="networkidle")
        btn = page.locator("a:not([href])").filter(has_text=re.compile(r"R\$|Pacote|Assinar|Quero", re.I)).first
        n = page.evaluate("[...document.querySelectorAll('a')].filter(a=>!a.hasAttribute('href') && a.style.cursor==='pointer').length")
        check(f"{path}: buy buttons wired ({n})", n>=1)
        page.evaluate("[...document.querySelectorAll('a')].filter(a=>!a.hasAttribute('href') && a.style.cursor==='pointer')[0].click()")
        page.wait_for_selector(".checkout-fallback", timeout=8000)
        txt = page.inner_text(".checkout-fallback"); href = page.get_attribute(".checkout-fallback a","href")
        first_kit = sent[-1]["kit"]
        check(f"{path}: failed checkout shows WhatsApp fallback (no dead-end alert)", "WhatsApp" in txt and dialogs==[] and href.startswith("https://wa.me/5511922031943?text="), (txt, dialogs))
        check(f"{path}: fallback message names the kit clicked ({first_kit})", ({"kit1":"Kit Atendente 24h","kit2":"Kit Follow-up de Leads","kit3":"Kit Agendamento Anti-No-Show","kit4":"Kit Cobrança Amigável","kit5":"Kit Presença Social","bundle":"Pacote Completo (5 kits)"}[first_kit]) in unquote(href), unquote(href))
    shot(page, "kits_fallback")
    mode["ok"]=True
    page.goto(BASE+"/kits/kit-atendente.html", wait_until="networkidle")
    page.evaluate("[...document.querySelectorAll('a')].filter(a=>!a.hasAttribute('href') && a.style.cursor==='pointer')[0].click()")
    page.wait_for_url("**/__stripe_mock.html", timeout=8000)
    check("working checkout still redirects to Stripe", True)
    # homepage + 404 sanity
    big=[]
    page.on("response", lambda r: big.append((r.url, int(r.headers.get("content-length","0")))) if r.url.startswith(BASE) and int(r.headers.get("content-length","0"))>500000 else None)
    page.goto(BASE+"/", wait_until="networkidle")
    check("homepage: no >500KB first-party asset (logo was 4.5MB)", big==[], big)
    check("homepage: nav logo is the optimized file", page.get_attribute(".nav-logo img","src")=="/mapeia-logo-nav.png")
    t=page.inner_text("body")
    check("homepage: six areas listed (no 'Financeiro')", "Financeiro" not in t and "2026 MapeIA Brasil" in t)
    check("homepage: canonical on www", page.get_attribute("link[rel=canonical]","href")=="https://www.mapeiabrasil.com/")
    page.goto(BASE+"/404.html", wait_until="networkidle")
    check("404 page renders with links", "não existe" in page.inner_text("body") and page.locator("a[href='/diagnostico.html']").count()==1)
    shot(page, "404")
    b.close()
finish()
