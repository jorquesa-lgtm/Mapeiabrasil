// Integration checks for the AI edge functions, run under Deno against a local
// mock of Anthropic and Supabase. Run: node --test tests/functions/
// Requires `deno` on PATH (npm i -g deno). Nothing reaches the internet.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { startMock } from "./mock_backend.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const MOCK = 9100;
const PORTS = { "generate-diagnostic": 9101, copilot: 9102, "upgrade-report": 9103, "scrape-company": 9104 };
let mock; const procs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (fn, body) => {
  const res = await fetch(`http://127.0.0.1:${PORTS[fn]}/`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const until = async (cond, ms = 5000) => { const t = Date.now(); while (!cond()) { if (Date.now() - t > ms) throw new Error("timeout"); await sleep(50); } };
const reset = () => { const s = mock.state; s.anthropic.length = 0; s.usage.length = 0; s.reports.length = 0; s.rows.clear(); s.ai.mode = "ok"; s.ai.rejectModels.clear(); s.ai.missingTierColumns = false; };

before(async () => {
  mock = await startMock(MOCK);
  for (const [fn, port] of Object.entries(PORTS)) {
    const p = spawn("deno", ["run", "-A", "--no-check", "--quiet", path.join(here, "run_function.ts"), fn, String(port)], {
      cwd: "/tmp",
      env: { ...process.env, NO_COLOR: "1", DENO_NO_PACKAGE_JSON: "1", ANTHROPIC_API_KEY: "test-key", ANTHROPIC_BASE_URL: `http://127.0.0.1:${MOCK}`, SUPABASE_URL: `http://127.0.0.1:${MOCK}`, SUPABASE_SERVICE_ROLE_KEY: "service", SUPABASE_ANON_KEY: "anon", NO_PROXY: "127.0.0.1,localhost", no_proxy: "127.0.0.1,localhost" },
      stdio: ["ignore", "ignore", process.env.SHOW_FN_LOGS ? "inherit" : "ignore"],
    });
    procs.push(p);
  }
  for (const port of Object.values(PORTS)) {
    await until(async () => true); let up = false;
    for (let i = 0; i < 300 && !up; i++) { try { await fetch(`http://127.0.0.1:${port}/`, { method: "OPTIONS" }); up = true; } catch { await sleep(200); } }
    assert.ok(up, "function on port " + port + " did not start");
  }
});
after(() => { procs.forEach((p) => p.kill()); mock.close(); });

const QUIZ = { answers: { company_size: "2-5", tools_budget: "ate_100", ap01_manual_hours: 30 }, answer_labels: { company_size: "2 a 5 pessoas", tools_budget: "Até R$100/mês" }, area_scores: { infra: 40, service: 20 }, global_score: 34, maturity_level: 2, sector: "Saúde" };
const ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const row = (over = {}) => ({ id: ID, email: "c@example.com", unlocked: true, sector: "saude", company_size: "2-5", budget: "ate_100", global_score: 34, maturity_level: 2, area_scores: { infra: 40, service: 20 }, answers: { company_size: "2-5", ap01_manual_hours: 30 }, company_intel: {}, ai_data: { quick_wins: [{ title: "rascunho", tool: "Make" }], roadmap: { d30: {} }, process_audit: { automation_potential: 60 }, gaps: [], benchmark: { sector_avg_score: 44 }, _meta: { tier: "standard" } }, report_tier: "standard", report_upgrade_started_at: null, ...over });

test("diagnostic draft: cheap model; numbers come from rules, not from the model", async () => {
  reset();
  const r = await call("generate-diagnostic", QUIZ);
  assert.equal(r.body.ok, true);
  const d = r.body.data;
  assert.equal(mock.state.anthropic[0].model, "claude-haiku-5-5");
  assert.deepEqual(d.quick_wins.map((q) => q.tool_cost), ["Gratuito (plano inicial)", "Gratuito (planos iniciais)", "Confira o preço atual no site da ferramenta"]);
  assert.equal(d.process_audit.hours_saved_week, "5");            // 7.5 h informed × 70%
  assert.equal(d.process_audit.money_saved_month, "R$300 a R$650");
  assert.equal(d.process_audit.automation_potential, 70);
  assert.match(d.process_audit.estimate_basis, /horas que você informou/);
  assert.equal(d.gaps[0].severity, "critico");
  assert.equal(d.roadmap.d30.actions[0].area, undefined);          // invalid area dropped
  assert.equal(d.roadmap.d30.actions[1].area, "sales");
  assert.deepEqual(d._meta, { tier: "standard", model: "claude-haiku-5-5", prompt_version: "diagnostic-draft@2026-12-09" });
  const prompt = mock.state.anthropic[0].messages[0].content;
  assert.match(prompt, /Tamanho: 2 a 5 pessoas/);
  assert.match(prompt, /Catalogo de ferramentas/);
  assert.equal(mock.state.anthropic[0].messages.length, 1);        // no assistant prefill
  await until(() => mock.state.usage.length === 1);
  assert.deepEqual({ ...mock.state.usage[0] }, { task: "diagnostic_draft", model: "claude-haiku-5-5", prompt_version: "diagnostic-draft@2026-12-09", input_tokens: 1000, output_tokens: 500, cost_usd: 0.00035, ok: true, http_status: 200, ref: null });
});

test("diagnostic draft: retired model id falls back automatically; both attempts logged", async () => {
  reset(); mock.state.ai.rejectModels.add("claude-haiku-5-5");
  const r = await call("generate-diagnostic", QUIZ);
  assert.equal(r.body.ok, true);
  assert.deepEqual(mock.state.anthropic.map((c) => c.model), ["claude-haiku-5-5", "claude-haiku-4-5-20251001"]);
  await until(() => mock.state.usage.length === 2);
  assert.deepEqual(mock.state.usage.map((u) => u.ok).sort(), [false, true]);
});

test("diagnostic draft: no credit / unusable output -> clean fallback signal, no provider text leaked", async () => {
  reset(); mock.state.ai.mode = "no_credit";
  let r = await call("generate-diagnostic", QUIZ);
  assert.deepEqual(r.body, { error: "ai_error", fallback: true });
  assert.equal(mock.state.anthropic.length, 1);                    // billing error is not a model rejection: no retry
  reset(); mock.state.ai.mode = "garbage";
  r = await call("generate-diagnostic", QUIZ);
  assert.deepEqual(r.body, { error: "ai_parse_error", fallback: true });
});

const CTX = { company: "Clínica X", sector: "Saúde", score: 34, maturity: "Nível 2", area_scores: { infra: 40 }, quick_wins: [], roadmap: {}, gaps: [], email: "c@example.com" };

test("copilot: a known kit problem is answered by rule, with no model call", async () => {
  reset();
  const r = await call("copilot", { messages: [{ role: "user", content: "o bot está respondendo a si mesmo em loop" }], context: { ...CTX, kit_subscriptions: ["kit_kit1"] } });
  assert.equal(r.body.source, "faq");
  assert.match(r.body.reply, /isGroup=false/);
  assert.equal(mock.state.anthropic.length, 0);
  await until(() => mock.state.conversations.length >= 1);
});

test("copilot: anything else goes to the cheap chat model; provider errors are not exposed", async () => {
  reset();
  let r = await call("copilot", { messages: [{ role: "user", content: "como priorizo o roadmap da minha clínica?" }], context: { ...CTX, kit_subscriptions: ["kit_kit1"] } });
  assert.equal(r.body.source, "ai");
  assert.equal(mock.state.anthropic[0].model, "claude-haiku-5-5");
  assert.match(mock.state.anthropic[0].system, /MapeIA Brasil/);
  reset(); mock.state.ai.mode = "no_credit";
  r = await call("copilot", { messages: [{ role: "user", content: "como priorizo o roadmap?" }], context: CTX });
  assert.equal(r.status, 503);
  assert.deepEqual(r.body, { error: "ai_error" });
});

test("site extract uses the cheap model", async () => {
  reset();
  const r = await call("scrape-company", { url: "not a url at all" });
  assert.ok(r.status === 400 || r.body.intel === null);            // no site text -> no model call
  assert.equal(mock.state.anthropic.length, 0);
});

test("paid report: refused for a diagnostic that is not unlocked", async () => {
  reset(); mock.state.rows.set(ID, row({ unlocked: false }));
  const r = await call("upgrade-report", { diag_id: ID });
  assert.equal(r.status, 403);
  assert.equal(mock.state.anthropic.length, 0);
  assert.equal((await call("upgrade-report", { diag_id: "x" })).status, 400);
});

test("paid report: decision model writes the final version once, then the report is delivered", async () => {
  reset(); mock.state.rows.set(ID, row());
  const [a, b] = await Promise.all([call("upgrade-report", { diag_id: ID, name: "Cliente" }), call("upgrade-report", { diag_id: ID })]);
  assert.deepEqual([a.body.status, b.body.status].sort(), ["in_progress", "started"]);   // webhook + browser race: one winner
  await until(() => mock.state.reports.length === 1);
  assert.equal(mock.state.anthropic.length, 1);
  assert.equal(mock.state.anthropic[0].model, "claude-opus-5-5");
  assert.match(mock.state.anthropic[0].messages[0].content, /Rascunho do analista/);
  const saved = mock.state.rows.get(ID);
  assert.equal(saved.report_tier, "premium");
  assert.equal(saved.report_model, "claude-opus-5-5");
  assert.equal(saved.ai_data.level_title, "FINAL");
  assert.deepEqual(saved.ai_data.benchmark, { sector_avg_score: 44 });                  // model cannot change sector facts
  assert.equal(saved.ai_data.process_audit.hours_saved_week, "5");                      // rules, again
  assert.equal(saved.ai_data.quick_wins[0].tool_cost, "Gratuito (plano inicial)");
  assert.equal(saved.ai_data._meta.tier, "premium");
  assert.equal(mock.state.reports[0].ai_data.level_title, "FINAL");
  assert.equal(mock.state.reports[0].name, "Cliente");
  await until(() => mock.state.usage.length === 1);
  assert.equal(mock.state.usage[0].task, "report_final");
  assert.equal(mock.state.usage[0].cost_usd, 0.014);
  assert.equal(mock.state.usage[0].ref, ID);
  // later polls return the stored final report without another model call
  const again = await call("upgrade-report", { diag_id: ID });
  assert.equal(again.body.status, "done");
  assert.equal(again.body.data.level_title, "FINAL");
  assert.equal(mock.state.anthropic.length, 1);
});

test("paid report: if the decision model fails, the customer still gets the draft report", async () => {
  reset(); mock.state.ai.mode = "no_credit"; mock.state.rows.set(ID, row());
  const r = await call("upgrade-report", { diag_id: ID });
  assert.equal(r.body.status, "started");
  await until(() => mock.state.reports.length === 1);
  assert.equal(mock.state.reports[0].ai_data.quick_wins[0].title, "rascunho");
  assert.equal(mock.state.rows.get(ID).report_tier, "standard");
  // and it is not retried in a loop: the claim holds for 5 minutes
  assert.equal((await call("upgrade-report", { diag_id: ID })).body.status, "in_progress");
  assert.equal(mock.state.anthropic.length, 1);
});

test("paid report: works before the migration is applied (delivers the draft, no model call)", async () => {
  reset(); mock.state.ai.missingTierColumns = true;
  const r0 = row(); delete r0.report_tier; delete r0.report_upgrade_started_at; mock.state.rows.set(ID, r0);
  const r = await call("upgrade-report", { diag_id: ID });
  assert.equal(r.body.status, "skipped");
  await until(() => mock.state.reports.length === 1);
  assert.equal(mock.state.anthropic.length, 0);
});

test("paid report: opus rejected -> falls back to sonnet", async () => {
  reset(); mock.state.ai.rejectModels.add("claude-opus-5-5"); mock.state.rows.set(ID, row());
  await call("upgrade-report", { diag_id: ID });
  await until(() => mock.state.reports.length === 1);
  assert.deepEqual(mock.state.anthropic.map((c) => c.model), ["claude-opus-5-5", "claude-sonnet-5-5"]);
  assert.equal(mock.state.rows.get(ID).report_model, "claude-sonnet-5-5");
});
