import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { callClaude, extractJson, PROMPT_VERSIONS } from "../_shared/ai.ts";
import { catalogForPrompt } from "../_shared/tools.ts";
import { finalizeReport, isCompleteReport } from "../_shared/report.ts";

// upgrade-report — the one place where the expensive model is used.
//
// "The most expensive model makes the decisions; the cheaper ones do the
// execution." The cheap model drafts an analysis for every visitor. When a
// customer pays (or redeems an access code), this function has the decision
// model review that draft against the customer's answers and write the final
// report, exactly once per diagnostic. Then it hands over to generate-report,
// which stores the report, creates the goals and sends the e-mail.
//
// Called by verify-premium and stripe-webhook right after they unlock a
// diagnostic, and polled by the browser to pick up the result.
//
// Guarantees:
//   - only runs for rows the server already marked `unlocked = true`
//   - at most one upgrade per diagnostic (atomic claim on the row)
//   - if the upgrade fails for any reason, the customer still gets the draft
//     report: generate-report is always triggered
//   - numbers (tool costs, savings, benchmark) are set by code, not by the model

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";

const CLAIM_TTL_MS = 5 * 60 * 1000; // a crashed upgrade can be retried after this
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const AREA_PT: Record<string, string> = {
  infra: "Infraestrutura", process: "Processos", ai: "IA & Automação",
  data: "Dados", sales: "Vendas", service: "Atendimento",
};

function respond(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

interface DiagRow {
  id: string;
  email: string | null;
  unlocked: boolean;
  sector: string | null;
  company_size: string | null;
  budget: string | null;
  global_score: number;
  maturity_level: number;
  area_scores: Record<string, number> | null;
  answers: Record<string, unknown> | null;
  company_intel: Record<string, unknown> | null;
  ai_data: Record<string, unknown> | null;
  report_tier?: string | null;
}

function buildFinalPrompt(row: DiagRow, draft: Record<string, unknown>): { system: string; user: string } {
  const scores = Object.entries(row.area_scores ?? {})
    .map(([k, v]) => `- ${AREA_PT[k] ?? k} (${k}): ${v}/100`).join("\n");
  const answers = Object.entries(row.answers ?? {})
    .filter(([, v]) => typeof v === "number" || (typeof v === "string" && v.length < 80))
    .map(([k, v]) => `- ${k}: ${v}`).join("\n");
  const intel = row.company_intel && Object.keys(row.company_intel).length
    ? JSON.stringify(row.company_intel).slice(0, 2500)
    : "não disponível";
  const { _meta: _m, ...draftBody } = draft;

  const system =
    "Você é o consultor sênior que assina o relatório final de maturidade digital da MapeIA Brasil para uma PME brasileira que acabou de pagar por ele. " +
    "Um analista júnior preparou um rascunho. Seu trabalho é decidir: conferir o rascunho contra as respostas do cliente, corrigir o que estiver genérico, " +
    "errado ou fora de ordem, e entregar o plano que você mesmo recomendaria. Seja específico para este setor, este porte e estas respostas. " +
    "A MapeIA não implementa pelo cliente: tudo deve ser executável pelo próprio cliente, sem programador.";

  const user = `## Cliente
- Setor: ${row.sector || "não informado"}
- Porte (pessoas): ${row.company_size || "não informado"}
- Orçamento mensal para ferramentas: ${row.budget || "não informado"}
- Score global: ${row.global_score}/100 · Nível de maturidade: ${row.maturity_level}/5

## Scores por área
${scores}

## Respostas do questionário (id: valor)
Valores numéricos vão de 0 (prática inexistente/manual) a 100 (prática madura/automatizada).
${answers}

## Informações extraídas do site do cliente
${intel}

## Catálogo de ferramentas (escolha daqui sempre que possível)
${catalogForPrompt()}

## Rascunho do analista (JSON)
${JSON.stringify(draftBody)}

## O que entregar
Devolva o relatório FINAL no MESMO formato JSON do rascunho, com exatamente as mesmas chaves e a mesma estrutura.

Regras:
- Mantenha o objeto "benchmark" idêntico ao do rascunho (são dados fixos do setor).
- NÃO escreva preços, custos de ferramentas, horas economizadas nem valores em reais: o sistema calcula esses números. Em process_audit, informe apenas automation_potential (número de 0 a 100) além dos textos e etapas.
- EXATAMENTE 3 quick_wins, ordenados por impacto; o primeiro ataca a área de MENOR score. Cada um com "area" (infra, process, ai, data, sales, service).
- EXATAMENTE 3 ações em cada fase do roadmap (d30, d60, d90), em ordem de execução, cada ação com "area". O que vem em d60 deve depender do que foi feito em d30.
- 2 a 4 gaps; process_audit com 3 steps sobre o processo mais crítico que as respostas revelam.
- Com orçamento baixo ou não informado, use somente ferramentas com plano gratuito.
- Valores de lista fixa (severity, position, status, area) sem acento, como no rascunho.
- Português brasileiro correto, frases curtas, sem aspas duplas dentro dos textos.
- Retorne APENAS o JSON.`;
  return { system, user };
}

async function triggerGenerateReport(payload: Record<string, unknown>): Promise<void> {
  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/generate-report`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${ANON_KEY}`, apikey: ANON_KEY },
      body: JSON.stringify(payload),
    });
    if (!res.ok) console.error("[upgrade-report] generate-report answered", res.status, (await res.text()).slice(0, 200));
  } catch (err) {
    console.error("[upgrade-report] generate-report trigger failed", err);
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });
  if (req.method !== "POST") return respond({ error: "method_not_allowed" }, 405);

  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { /* empty body */ }
  const diagId = typeof body.diag_id === "string" ? body.diag_id : "";
  if (!UUID_RE.test(diagId)) return respond({ error: "invalid_diag_id" }, 400);
  if (!SUPABASE_URL || !SERVICE_KEY) return respond({ error: "not_configured" }, 500);

  const supabase = createClient(SUPABASE_URL, SERVICE_KEY);

  // `select("*")` on purpose: the tier columns come from a later migration and
  // this function must keep working (and keep delivering reports) without them.
  const { data: row, error } = await supabase
    .from("diagnostic_responses").select("*").eq("id", diagId).maybeSingle<DiagRow>();
  if (error) {
    console.error("[upgrade-report] lookup failed", error);
    return respond({ error: "lookup_failed" }, 500);
  }
  if (!row) return respond({ error: "not_found" }, 404);
  if (row.unlocked !== true) return respond({ error: "not_unlocked" }, 403);

  // What generate-report needs. Identity is re-read from our own records there.
  const reportPayload: Record<string, unknown> = {
    ...body,
    diag_id: row.id,
    email: body.email ?? row.email ?? "",
    sector: row.sector ?? "",
    global_score: row.global_score,
    maturity_level: row.maturity_level,
    area_scores: row.area_scores ?? {},
  };

  const draft = row.ai_data && typeof row.ai_data === "object" && Object.keys(row.ai_data).length > 0 ? row.ai_data : null;
  if (!draft) return respond({ status: "no_draft" }, 409);

  if (row.report_tier === "premium") {
    // Already upgraded. Make sure the report was delivered (idempotent) and return it.
    EdgeRuntime.waitUntil(triggerGenerateReport({ ...reportPayload, ai_data: draft }));
    return respond({ status: "done", data: draft });
  }

  // Atomic claim: only one caller gets to run the upgrade.
  const staleBefore = new Date(Date.now() - CLAIM_TTL_MS).toISOString();
  const { data: claimed, error: claimErr } = await supabase
    .from("diagnostic_responses")
    .update({ report_upgrade_started_at: new Date().toISOString() })
    .eq("id", diagId)
    .eq("unlocked", true)
    .neq("report_tier", "premium")
    .or(`report_upgrade_started_at.is.null,report_upgrade_started_at.lt.${staleBefore}`)
    .select("id");

  if (claimErr) {
    // Most likely the migration is not applied yet. Never hold the report hostage.
    console.error("[upgrade-report] claim failed; delivering the draft", claimErr);
    EdgeRuntime.waitUntil(triggerGenerateReport({ ...reportPayload, ai_data: draft }));
    return respond({ status: "skipped" });
  }
  if (!claimed || claimed.length === 0) return respond({ status: "in_progress" });

  EdgeRuntime.waitUntil((async () => {
    let finalData = draft;
    try {
      const prompt = buildFinalPrompt(row, draft);
      const ai = await callClaude({
        task: "report_final",
        system: prompt.system,
        messages: [{ role: "user", content: prompt.user }],
        maxTokens: 7000,
        timeoutMs: 110_000,
        ref: diagId,
      });
      const parsed = ai.ok ? extractJson(ai.text) : null;
      if (isCompleteReport(parsed)) {
        if (draft.benchmark) parsed.benchmark = draft.benchmark; // sector facts never change
        finalizeReport(parsed, row.answers, String(row.answers?.company_size ?? row.company_size ?? ""), {
          tier: "premium",
          model: ai.model,
          prompt_version: PROMPT_VERSIONS.report_final,
        });
        const { error: saveErr } = await supabase
          .from("diagnostic_responses")
          .update({ ai_data: parsed, report_tier: "premium", report_model: ai.model })
          .eq("id", diagId);
        if (saveErr) console.error("[upgrade-report] save failed; delivering the draft", saveErr);
        else finalData = parsed;
      } else {
        console.error("[upgrade-report] no usable final report; delivering the draft", ai.status, ai.stopReason);
      }
    } catch (err) {
      console.error("[upgrade-report] unexpected; delivering the draft", err);
    } finally {
      await triggerGenerateReport({ ...reportPayload, ai_data: finalData });
    }
  })());

  return respond({ status: "started" });
});
