"""Diagnostic funnel: quiz -> result -> checkout -> return, with the backend mocked.

Covers the customer-facing failure modes fixed in December 2026:
AI analysis unavailable, cancelled checkout, browser back, pending Pix/boleto,
reload after paying, and starting over.
"""
import json
import uuid

from _common import BASE, CORS, STRIPE_MOCK, check, finish, launch, phone, shot, sync_playwright, visible, watch

AI_OK = {"ok": True, "data": {
  "level_title": "Em Transição", "level_description": "Descrição personalizada de teste.",
  "benchmark": {"sector": "Serviços", "sector_avg_score": 44, "company_score": 34, "position": "abaixo", "sector_context": "Contexto.", "area_comparison": {}},
  "quick_wins": [{"title": f"QW IA {i}", "description": "Desc.", "tool": "Make", "tool_cost": "Gratuito", "impact": "x", "area": a} for i, a in ((1, "service"), (2, "sales"), (3, "data"))],
  "roadmap": {k: {"title": f"Fase {k}", "subtitle": "sub", "actions": [{"title": f"Ação {k}-{i}", "description": "Fazer X", "tool": "Make"} for i in range(1, 4)]} for k in ("d30", "d60", "d90")},
  "process_audit": {"process_name": "Atendimento inicial", "current_state": "Manual.", "automation_potential": "70", "hours_saved_week": "6", "money_saved_month": "R$800", "steps": [{"label": "Triagem", "status": "manual", "fix": "Bot"}]},
  "gaps": [{"area": "service", "title": "Gap IA", "severity": "critico", "metric": "40%"}]}}
mode = {"ai": "fail", "verify": "paid"}
calls = []

with sync_playwright() as p:
    b = launch(p)
    ctx = phone(b)
    page = ctx.new_page()
    watch(page)
    page.on("dialog", lambda d: d.accept())
    def fulfill(route, body, status=200):
        route.fulfill(status=status, content_type="application/json", body=json.dumps(body), headers=CORS)
    def handler(route, request):
        url = request.url
        if request.method == "OPTIONS":
            return route.fulfill(status=200, headers=CORS)
        name = url.split("/functions/v1/")[-1].split("?")[0] if "/functions/v1/" in url else url.split("/rest/v1/")[-1].split("?")[0]
        body = None
        try: body = request.post_data_json
        except Exception: pass
        calls.append({"name": name, "body": body})
        if name == "capture-lead": return fulfill(route, {"ok": True, "lead_id": str(uuid.uuid4()), "email_sent": True})
        if name == "scrape-company": return fulfill(route, {"ok": True, "intel": None})
        if name == "generate-diagnostic": return fulfill(route, AI_OK if mode["ai"] == "ok" else {"error": "ai_error", "fallback": True})
        if name == "diagnostic_responses": return route.fulfill(status=201, body="", headers=CORS)
        if name == "create-checkout": return fulfill(route, {"ok": True, "url": BASE + STRIPE_MOCK})
        if name == "verify-premium":
            if mode["verify"] == "paid": return fulfill(route, {"ok": True, "paid": True, "via": "stripe", "diag_id": (body or {}).get("diag_id"), "linked": True})
            if mode["verify"] == "pending": return fulfill(route, {"ok": False, "paid": False, "status": "complete", "payment_status": "unpaid"})
            return fulfill(route, {"ok": False, "paid": False, "status": "open", "payment_status": "unpaid"})
        if name == "upgrade-report":
            final = json.loads(json.dumps(AI_OK["data"])); final["quick_wins"][0]["title"] = "QW FINAL"
            final["process_audit"]["estimate_basis"] = "Estimativa: base de teste."; final["_meta"] = {"tier": "premium"}
            return fulfill(route, {"status": "done", "data": final})
        return fulfill(route, {})
    page.route("**/functions/v1/**", handler); page.route("**/rest/v1/**", handler)

    def do_quiz():
        page.fill("#introName", "Teste Auditoria"); page.fill("#introEmail", "teste-auditoria@example.com")
        page.click("#startBtn"); page.wait_for_selector("#screenQuiz.on")
        n = 0
        while page.locator("#screenQuiz.on").count() and n < 60:
            opts = page.locator("#qOpts .opt"); opts.nth(min(1, opts.count() - 1)).click(); page.click("#fwdBtn"); n += 1; page.wait_for_timeout(40)
        page.wait_for_selector("#screenFinalStep.on", timeout=5000)
        page.dispatch_event("#fsSkip", "pointerdown")
        page.wait_for_selector("#screenResult.on", timeout=60000); page.wait_for_timeout(600)
        return n

    # ---------- 1. AI unavailable
    page.goto(BASE + "/diagnostico.html", wait_until="networkidle")
    fs = page.evaluate("getComputedStyle(document.getElementById('introEmail')).fontSize")
    check("1.0 intro inputs are >=16px on mobile (no iOS zoom)", fs == "16px", fs)
    n = do_quiz()
    check("1.1 quiz has 35 questions", n == 35, n)
    check("1.2 AI down: retry box shown", visible(page, "#aiRetryBox"))
    check("1.3 AI down: R$99 upsell hidden", not visible(page, "#upsellBox"))
    check("1.4 AI down: no checkout call possible", not any(c["name"] == "create-checkout" for c in calls))
    ins = [c for c in calls if c["name"] == "diagnostic_responses"]
    check("1.5 diagnostic saved as plan_tier=free, unlocked=false", len(ins) == 1 and ins[0]["body"]["plan_tier"] == "free" and ins[0]["body"]["unlocked"] is False, ins[0]["body"].get("plan_tier") if ins else None)
    shot(page, "new_1_ai_down", full_page=True)
    page.click("#aiRetryBtn"); page.wait_for_function("document.getElementById('aiRetryBtn').disabled===false", timeout=30000)
    check("1.6 retry while still down: explains, stays on retry box", visible(page, "#aiRetryBox") and "Ainda não foi possível" in page.inner_text("#aiRetryMsg"))
    # reload while AI missing -> result restored with retry box (not the empty form)
    page.reload(wait_until="networkidle"); page.wait_for_timeout(300)
    check("1.7 reload keeps the result (AI missing)", page.locator("#screenResult.on").count() == 1 and visible(page, "#aiRetryBox"))
    # AI comes back
    mode["ai"] = "ok"
    page.click("#aiRetryBtn"); page.wait_for_function("getComputedStyle(document.getElementById('aiRetryBox')).display==='none'", timeout=30000)
    check("1.8 retry success: upsell back, retry box gone", visible(page, "#upsellBox") and not visible(page, "#aiRetryBox"))
    check("1.9 retry success: AI quick win rendered", page.inner_text("#qwTitle") == "QW IA 1", page.inner_text("#qwTitle"))
    ins = [c for c in calls if c["name"] == "diagnostic_responses"]
    check("1.10 retry saved a new row with the analysis", len(ins) == 2 and bool(ins[1]["body"]["ai_data"]) and ins[1]["body"]["stripe_session_id"] is None)
    check("1.11 roadmap section rendered after retry", page.locator("#rmPhases .rm-phase").count() == 3)

    # ---------- 2. checkout + cancel
    page.click("#premiumBtn"); page.wait_for_url("**/__stripe_mock.html", timeout=15000)
    co = [c for c in calls if c["name"] == "create-checkout"][-1]["body"]
    check("2.1 checkout carries diag_id + cancel returns to result", bool(co.get("diag_id")) and co["cancel_url"].endswith("/diagnostico.html?cancelled=1") and "premium=1" in co["success_url"], co)
    page.goto(BASE + "/diagnostico.html?cancelled=1", wait_until="networkidle"); page.wait_for_timeout(300)
    check("2.2 cancelled checkout: result restored with upsell", page.locator("#screenResult.on").count() == 1 and visible(page, "#upsellBox") and page.inner_text("#resNum").strip() != "")
    check("2.3 URL cleaned after cancel", "cancelled" not in page.url)
    # browser back from Stripe (bfcache or reload) -> button usable
    page.click("#premiumBtn"); page.wait_for_url("**/__stripe_mock.html", timeout=15000)
    page.go_back(wait_until="load"); page.wait_for_timeout(500)
    check("2.4 back from Stripe: result visible, pay button usable", page.locator("#screenResult.on").count() == 1 and page.evaluate("!document.getElementById('premiumBtn').disabled"))

    # ---------- 3. pending payment (Pix/boleto)
    mode["verify"] = "pending"
    page.goto(BASE + "/diagnostico.html?premium=1&session_id=cs_test_pending", wait_until="networkidle"); page.wait_for_timeout(600)
    check("3.1 pending payment: notice shown, no second buy button", visible(page, "#payPendingBox") and not visible(page, "#upsellBox") and page.locator("#screenResult.on").count() == 1)
    shot(page, "new_3_pending", full_page=True)

    # ---------- 4. paid return
    mode["verify"] = "paid"
    page.goto(BASE + "/diagnostico.html?premium=1&session_id=cs_test_paid", wait_until="networkidle"); page.wait_for_timeout(800)
    locked = page.evaluate("['areaSection','gapsSection','roadmapSection','processSection'].filter(id=>document.getElementById(id).classList.contains('is-locked'))")
    check("4.1 paid: full report unlocked", page.locator("#screenResult.on").count() == 1 and locked == [] and not visible(page, "#upsellBox") and not visible(page, "#payPendingBox"), locked)
    page.wait_for_function("document.getElementById('qwTitle').textContent === 'QW FINAL'", timeout=15000)
    check("4.1b paid: final report from the decision model replaces the draft", "revisado" in page.inner_text("#finalReportNote") and "Estimativa: base de teste." in page.inner_text("#procMetrics"))
    check("4.1c paid: upgrade requested for this diagnostic only after unlock", [c["body"].get("diag_id") for c in calls if c["name"] == "upgrade-report"] == [[c for c in calls if c["name"] == "verify-premium"][-1]["body"]["diag_id"]])
    vp = [c for c in calls if c["name"] == "verify-premium"][-1]["body"]
    check("4.2 verify-premium sent session + diag id", vp.get("session_id") == "cs_test_paid" and bool(vp.get("diag_id")), vp)
    shot(page, "new_4_paid", full_page=True)
    page.reload(wait_until="networkidle"); page.wait_for_timeout(400)
    locked = page.evaluate("['areaSection','gapsSection','roadmapSection','processSection'].filter(id=>document.getElementById(id).classList.contains('is-locked'))")
    check("4.3 reload after paying: still unlocked", page.locator("#screenResult.on").count() == 1 and locked == [] and not visible(page, "#upsellBox"), locked)

    # ---------- 5. starting over
    page.goto(BASE + "/diagnostico.html?sector=saude", wait_until="networkidle"); page.wait_for_timeout(300)
    check("5.1 sector chip from homepage starts a new quiz", page.locator("#screenIntro.on").count() == 1)
    page.goto(BASE + "/diagnostico.html", wait_until="networkidle"); page.wait_for_timeout(300)
    check("5.2 plain return in same tab shows saved result", page.locator("#screenResult.on").count() == 1)
    page.click("#restartBtn"); page.wait_for_load_state("networkidle"); page.wait_for_timeout(300)
    check("5.3 'Refazer' goes back to a clean intro", page.locator("#screenIntro.on").count() == 1 and page.evaluate("sessionStorage.getItem('mapeia_diag_meta')") is None)
    page.goto(BASE + "/diagnostico.html?novo=1", wait_until="networkidle")
    check("5.4 ?novo=1 opens a clean intro", page.locator("#screenIntro.on").count() == 1 and "novo" not in page.url)

    # ---------- 6. fresh context, AI ok first time (the normal happy path)
    ctx2 = phone(b)
    page = ctx2.new_page(); watch(page)
    page.route("**/functions/v1/**", handler); page.route("**/rest/v1/**", handler)
    page.goto(BASE + "/diagnostico.html", wait_until="networkidle"); do_quiz()
    check("6.1 happy path: upsell shown, no retry box", visible(page, "#upsellBox") and not visible(page, "#aiRetryBox") and not visible(page, "#payPendingBox"))
    check("6.2 happy path: premium sections stay locked for free tier", page.evaluate("document.getElementById('roadmapSection').classList.contains('is-locked')"))
    shot(page, "new_6_happy", full_page=True)
    b.close()

finish()
