"""Dashboard (painel): plan detection, per-diagnostic paywall and the in-panel unlock.

Uses a fake Supabase session in localStorage and a mocked REST/functions backend.
"""
import base64
import json
import time

from _common import BASE, STRIPE_MOCK, check, finish, launch, phone, shot, sync_playwright, watch

REF = "vaekdvwevooqrlubctoj"; UID = "11111111-1111-4111-8111-111111111111"; EMAIL = "cliente@example.com"
def b64(d): return base64.urlsafe_b64encode(json.dumps(d).encode()).decode().rstrip("=")
now = int(time.time())
JWT = b64({"alg": "HS256", "typ": "JWT"}) + "." + b64({"sub": UID, "email": EMAIL, "role": "authenticated", "aud": "authenticated", "exp": now + 36000, "iat": now}) + ".sig"
SESSION = {"access_token": JWT, "token_type": "bearer", "expires_in": 36000, "expires_at": now + 36000, "refresh_token": "r", "user": {"id": UID, "aud": "authenticated", "role": "authenticated", "email": EMAIL, "app_metadata": {}, "user_metadata": {}, "created_at": "2026-01-01T00:00:00Z"}}
AI = {"level_title": "Em Transição", "level_description": "Descrição personalizada.",
      "benchmark": {"sector_avg_score": 44, "company_score": 34, "position": "abaixo", "sector_context": "Contexto.", "area_comparison": {"infra": {"company": 40, "sector_avg": 48}}},
      "quick_wins": [{"title": f"Quick win número {i}", "description": "Desc.", "tool": "Make", "tool_cost": "R$0", "impact": "x"} for i in (1, 2, 3)],
      "roadmap": {k: {"title": f"Fase {k}", "subtitle": "s", "actions": [{"title": f"Ação {k}", "description": "d", "tool": "Make"}]} for k in ("d30", "d60", "d90")},
      "process_audit": {"process_name": "Processo auditado XYZ", "current_state": "Manual.", "automation_potential": 70, "hours_saved_week": 6, "money_saved_month": "800", "steps": [{"label": "Triagem", "status": "manual", "fix": "Bot"}]},
      "gaps": [{"area": "service", "title": "Gap", "severity": "critico", "metric": "40%"}]}
def diag(unlocked, ai=True, id="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"):
    return {"id": id, "created_at": "2026-12-01T12:00:00Z", "global_score": 34, "maturity_level": 2, "sector": "servicos",
            "area_scores": {"infra": 40, "process": 30, "ai": 25, "data": 35, "sales": 45, "service": 30}, "ai_data": AI if ai else {},
            "plan_tier": "free", "unlocked": unlocked, "stripe_session_id": None, "email": EMAIL, "leads": {"name": "Cliente Teste", "company": "Empresa Teste"}}
db = {"diags": [diag(False)], "reports": [], "subs": None, "kits": []}
calls = []

with sync_playwright() as p:
    b = launch(p)
    ctx = phone(b)
    ctx.add_init_script(f"localStorage.setItem('sb-{REF}-auth-token', JSON.stringify({json.dumps(SESSION)}));")
    page = ctx.new_page(); watch(page)
    H = {"access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-expose-headers": "*"}
    def fulfill(route, body, status=200): route.fulfill(status=status, content_type="application/json", body=json.dumps(body), headers=H)
    def handler(route, request):
        url = request.url
        if request.method == "OPTIONS": return route.fulfill(status=200, headers={**H, "access-control-allow-methods": "*"})
        accept = request.headers.get("accept", ""); single = "vnd.pgrst.object" in accept
        body = None
        try: body = request.post_data_json
        except Exception: pass
        if "/auth/v1/" in url:
            if "/user" in url: return fulfill(route, SESSION["user"])
            return fulfill(route, SESSION)
        if "/functions/v1/" in url:
            name = url.split("/functions/v1/")[-1].split("?")[0]; calls.append({"name": name, "body": body})
            if name == "create-checkout": return fulfill(route, {"ok": True, "url": BASE + STRIPE_MOCK})
            if name == "verify-premium":
                for d in db["diags"]:
                    if d["id"] == (body or {}).get("diag_id"): d["unlocked"] = True
                return fulfill(route, {"ok": True, "paid": True, "linked": True})
            return fulfill(route, {})
        name = url.split("/rest/v1/")[-1].split("?")[0]; calls.append({"name": name, "body": body})
        if name == "rpc/claim_my_diagnostics": return route.fulfill(status=204, body="", headers=H)
        if name == "rpc/get_kit_subscriptions": return fulfill(route, [{"plan": k, "status": "active"} for k in db["kits"]])
        if name == "rpc/is_admin": return fulfill(route, False)
        if name == "user_profiles": return fulfill(route, {"name": "Cliente Teste", "email": EMAIL, "company": "Empresa Teste", "plan_tier": "free"} if single else [])
        if name == "subscriptions": return fulfill(route, db["subs"]) if single else fulfill(route, [db["subs"]] if db["subs"] else [])
        if name == "report_data": return fulfill(route, db["reports"])
        if name == "diagnostic_responses": return fulfill(route, db["diags"])
        return fulfill(route, None if single else [])
    page.route("**/rest/v1/**", handler); page.route("**/functions/v1/**", handler); page.route("**/auth/v1/**", handler)

    def plan():
        return page.evaluate("""()=>{const l=[...document.querySelectorAll('div')].find(d=>d.children.length===0 && d.textContent.trim()==='Seu Plano'); return l? l.nextElementSibling.textContent.trim() : null}""")
    def load(path="/painel.html"):
        page.goto(BASE + path, wait_until="networkidle"); page.wait_for_timeout(700); return page.inner_text("body")

    # A. free user, locked diagnostic
    t = load()
    check("A0 dashboard rendered for logged-in user", "SEU PLANO" in t.upper() and "Cliente" in t, t[:300])
    check("A1 plan shows Gratuito for unpaid user", plan() == "Gratuito", plan())
    check("A2 only quick win 1 visible", "Quick win número 1" in t and "Quick win número 2" not in t and "Quick win número 3" not in t)
    check("A3 roadmap + process audit hidden", "Fase d30" not in t and "Processo auditado XYZ" not in t)
    check("A4 unlock card shown with R$99", "Desbloquear por R$99" in t and "Relatório completo bloqueado" in t.replace("RELATÓRIO COMPLETO BLOQUEADO", "Relatório completo bloqueado"))
    check("A5 no 'Baixar PDF' for locked report", "Baixar PDF" not in t)
    check("A6 retired 'plano Evolução' copy gone", "plano Evolução" not in t)
    check("A7 kit price copy says R$149/mês", "R$149" in t and "pagamento único" not in t.replace("Pagamento único · Stripe · liberado na hora", ""), [l for l in t.split("\n") if "pagamento único" in l.lower()])
    check("A8 Copilot not offered on a locked diagnostic", page.locator("text=Copiloto").count() == 0 or "Copiloto de Implementação" in t and page.locator("button:has-text('Copiloto')").count() == 0)
    shot(page, "dash_A_locked", full_page=True)
    page.click("text=Desbloquear por R$99"); page.wait_for_url("**/__stripe_mock.html", timeout=15000)
    co = [c for c in calls if c["name"] == "create-checkout"][-1]["body"]
    check("A9 unlock checkout targets this diagnostic and returns to the panel", co.get("diag_id") == db["diags"][0]["id"] and "/painel.html?paid=1&diag=" + db["diags"][0]["id"] in co["success_url"] and co.get("email") == EMAIL, co)

    # C. back from Stripe
    t = load("/painel.html?paid=1&diag=" + db["diags"][0]["id"] + "&session_id=cs_test_123")
    vp = [c for c in calls if c["name"] == "verify-premium"]
    check("C1 verify-premium called with session + diag + user", len(vp) == 1 and vp[0]["body"] == {"session_id": "cs_test_123", "diag_id": db["diags"][0]["id"], "user_id": UID}, vp)
    check("C2 confirmation notice shown, URL cleaned", "Pagamento confirmado" in t and "session_id" not in page.url)
    check("C3 report now fully visible", "Quick win número 3" in t and "Fase d30" in t and "Processo auditado XYZ" in t and "Baixar PDF" in t)
    check("C4 plan now shows Premium (paid R$99, no subscriptions row)", plan() == "Premium", plan())
    shot(page, "dash_C_unlocked", full_page=True)

    # B. paying customer on a normal visit (unlocked row, no subscription row)
    t = load()
    check("B1 paid customer recognized without subscriptions.user_id", plan() == "Premium" and "Desbloquear por R$99" not in t and "Processo auditado XYZ" in t, plan())

    # D. locked diagnostic whose analysis was never generated
    db["diags"] = [diag(False, ai=False)]
    t = load()
    check("D1 no payment offered for a diagnostic without analysis", "Desbloquear por R$99" not in t and "não foi gerada" in t and "Refazer o diagnóstico" in t)
    href = page.get_attribute("a:has-text('Refazer o diagnóstico')", "href")
    check("D2 'Refazer' starts a clean quiz", href == "/diagnostico.html?novo=1", href)

    # E. kit subscriber sees everything
    db["diags"] = [diag(False)]; db["kits"] = ["kit_kit3"]
    t = load()
    check("E1 kit subscriber: full report + Kit Ativo", "Kit Ativo" in t and "Quick win número 3" in t and "Desbloquear por R$99" not in t)
    b.close()

finish()
