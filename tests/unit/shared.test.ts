// Unit tests for the rule-based modules. Run: node --test tests/unit/
import { test } from "node:test";
import assert from "node:assert/strict";
import { pickModel, costUsd, isModelRejected, extractJson } from "../../supabase/functions/_shared/ai.ts";
import { estimateSavings } from "../../supabase/functions/_shared/estimates.ts";
import { findTools, toolCostLabel, applyToolCosts, UNKNOWN_TOOL_COST } from "../../supabase/functions/_shared/tools.ts";
import { matchFaq, FAQ_ENTRIES } from "../../supabase/functions/_shared/faq.ts";

test("models: cheap model executes, expensive model decides", () => {
  const none = () => "";
  assert.equal(pickModel("diagnostic_draft", none).model, "claude-haiku-5-5");
  assert.equal(pickModel("copilot_chat", none).model, "claude-haiku-5-5");
  assert.equal(pickModel("site_extract", none).model, "claude-haiku-5-5");
  assert.equal(pickModel("report_final", none).model, "claude-opus-5-5");
});

test("models: a secret overrides the model and the default becomes the fallback", () => {
  const c = pickModel("report_final", (n) => (n === "AI_MODEL_REPORT_FINAL" ? "claude-sonnet-5-5" : ""));
  assert.deepEqual(c, { model: "claude-sonnet-5-5", fallback: "claude-opus-5-5" });
});

test("cost: known models are priced, unknown models are never guessed", () => {
  assert.equal(costUsd("claude-opus-5-5", 10_000, 6_000), 0.16);
  assert.equal(costUsd("claude-haiku-5-5", 10_000, 6_000), 0.004);
  assert.equal(costUsd("some-future-model", 1, 1), null);
});

test("model rejection is told apart from other errors", () => {
  assert.equal(isModelRejected(404, ""), true);
  assert.equal(isModelRejected(400, '{"error":{"type":"not_found_error","message":"model: x"}}'), true);
  assert.equal(isModelRejected(400, '{"error":{"message":"Your credit balance is too low"}}'), false);
  assert.equal(isModelRejected(529, "overloaded"), false);
});

test("extractJson tolerates fences and stray text", () => {
  assert.deepEqual(extractJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(extractJson('Aqui está: {"a":{"b":2}} fim'), { a: { b: 2 } });
  assert.equal(extractJson("sem json"), null);
  assert.equal(extractJson('{"a":'), null);
});

test("savings: uses the customer's own hours when they answered", () => {
  // 7.5 h/week typing + 30 h/month reports (6.9 h/week) = 14.4 h/week; 50% => 7 h
  const e = estimateSavings({ ap01_manual_hours: 30, ap10_report_hours: 25 }, "6-20", "50");
  assert.equal(e.hours_saved_week, "7");
  assert.equal(e.money_saved_month, "R$450 a R$900");
  assert.match(e.estimate_basis, /horas que você informou/);
});

test("savings: falls back to the size table and clamps the model's percentage", () => {
  const e = estimateSavings({}, "2-5", "100%");
  assert.equal(e.automation_potential, 90);
  assert.equal(e.hours_saved_week, "7"); // 8 h × 90%
  assert.match(e.estimate_basis, /referência para empresas do seu porte/);
  const low = estimateSavings(null, "desconhecido", null);
  assert.equal(low.automation_potential, 50);
  assert.equal(low.hours_saved_week, "4");
});

test("savings: same input always gives the same output", () => {
  const a = estimateSavings({ ap01_manual_hours: 0 }, "solo", 70);
  const b = estimateSavings({ ap01_manual_hours: 0 }, "solo", 70);
  assert.deepEqual(a, b);
  assert.equal(a.hours_saved_week, "8"); // 12 h × 70%
  assert.equal(a.money_saved_month, "R$500 a R$1.050");
});

test("tools: cost comes from the catalog, never from the model", () => {
  assert.equal(toolCostLabel("Looker Studio"), "Gratuito");
  assert.equal(toolCostLabel("HubSpot Free + Make"), "Gratuito (planos iniciais)");
  assert.match(toolCostLabel("Z-API + Make.com"), /Z-API: Pago/);
  assert.equal(toolCostLabel("Ferramenta Inventada 3000"), UNKNOWN_TOOL_COST);
  assert.deepEqual(findTools("Claude API").map((t) => t.name), ["Claude API"]);
  assert.deepEqual(findTools("ChatGPT ou Claude").map((t) => t.name), ["ChatGPT", "Claude"]);
  assert.deepEqual(findTools("makeup studio"), []);
  const report = { quick_wins: [{ tool: "Typebot", tool_cost: "R$ 999/mês" }, { tool: "Pipedrive", tool_cost: "Gratuito" }] };
  applyToolCosts(report);
  assert.equal(report.quick_wins[0].tool_cost, "Gratuito (plano inicial)");
  assert.equal(report.quick_wins[1].tool_cost, "Pago — veja pipedrive.com");
});

test("faq: every kit problem was parsed", () => {
  assert.equal(FAQ_ENTRIES.length, 20);
});

test("faq: a clear known problem gets the documented fix", () => {
  const m = matchFaq("o bot está respondendo a si mesmo em loop, o que eu faço?", ["kit_kit1"]);
  assert.ok(m);
  assert.match(m.reply, /isGroup=false/);
  const m2 = matchFaq("meu Buffer não publica mais os posts", ["kit_bundle"]);
  assert.ok(m2);
  assert.match(m2.reply, /reconectar conta Instagram/i);
  const m3 = matchFaq("o lembrete de 24h não foi enviado pro cliente", ["kit_kit3"]);
  assert.ok(m3);
  assert.match(m3.reply, /agendado/);
});

test("faq: stays silent when unsure, off-topic, or the kit is not owned", () => {
  assert.equal(matchFaq("como eu configuro o webhook do Z-API no Make?", ["kit_kit1"]), null);
  assert.equal(matchFaq("qual a melhor estratégia de vendas para minha clínica?", ["kit_bundle"]), null);
  assert.equal(matchFaq("o bot está respondendo a si mesmo em loop", ["kit_kit4"]), null);
  assert.equal(matchFaq("o bot está respondendo a si mesmo em loop", []), null);
  assert.equal(matchFaq("não funciona", ["kit_bundle"]), null);
  assert.equal(matchFaq("oi", ["kit_bundle"]), null);
  // "mensagens não chegam" exists in two kits with different fixes: ambiguous for a bundle owner
  assert.equal(matchFaq("as mensagens chegam mas ele não responde", ["kit_kit1"])?.entry.kit, "kit_kit1");
});
