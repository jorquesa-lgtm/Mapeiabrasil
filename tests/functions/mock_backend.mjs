// Stand-in for Anthropic + Supabase (REST and functions) used by integration.test.mjs.
// Nothing here talks to the internet.
import http from "node:http";

export function startMock(port) {
  const state = {
    anthropic: [],          // every model call received
    usage: [],              // rows written to ai_usage_log
    reports: [],            // payloads sent to generate-report
    conversations: [],
    rows: new Map(),        // diagnostic_responses by id
    ai: { mode: "ok", rejectModels: new Set(), missingTierColumns: false },
  };
  const DRAFT = () => ({
    level_title: "Em Transição", level_description: "Descrição.",
    benchmark: { sector_avg_score: 44, company_score: 34, position: "abaixo" },
    quick_wins: [
      { title: "QW 1", description: "d", tool: "Typebot", tool_cost: "R$ 9.999/mês", impact: "x", area: "Service" },
      { title: "QW 2", description: "d", tool: "HubSpot + Make", impact: "x", area: "sales" },
      { title: "QW 3", description: "d", tool: "Ferramenta Desconhecida", impact: "x", area: "data" },
    ],
    roadmap: Object.fromEntries(["d30", "d60", "d90"].map((k) => [k, { title: k, subtitle: "s", actions: [{ title: "A", description: "d", tool: "Make", area: "Vendas?" }, { title: "B", description: "d", tool: "Make", area: "sales" }, { title: "C", description: "d", tool: "Make", area: "process" }] }])),
    process_audit: { process_name: "Atendimento", current_state: "Manual.", automation_potential: "70%", hours_saved_week: "999", money_saved_month: "R$ 1 milhão", steps: [{ label: "Triagem", status: "Manual", fix: "Bot" }] },
    gaps: [{ area: "service", title: "Gap", severity: "Crítico", metric: "40%" }],
  });
  const json = (res, status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(body === undefined ? "" : JSON.stringify(body)); };

  const server = http.createServer(async (req, res) => {
    let raw = ""; for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : null;
    const url = new URL(req.url, "http://x");
    const path = url.pathname;

    if (path === "/v1/messages") {
      state.anthropic.push({ model: body.model, system: body.system ?? "", messages: body.messages, max_tokens: body.max_tokens });
      if (state.ai.mode === "no_credit") return json(res, 400, { type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low" } });
      if (state.ai.rejectModels.has(body.model)) return json(res, 404, { type: "error", error: { type: "not_found_error", message: `model: ${body.model}` } });
      let text;
      if (state.ai.mode === "garbage") text = "Desculpe, não consigo.";
      else if (body.max_tokens >= 6000) {
        const d = DRAFT();
        if (body.model.includes("opus") || body.model.includes("sonnet")) { d.level_title = "FINAL"; d.benchmark = { sector_avg_score: 1, tampered: true }; }
        text = "```json\n" + JSON.stringify(d) + "\n```";
      } else if (body.max_tokens === 1200) text = JSON.stringify({ industry: "Saúde", summary: "Clínica." });
      else text = "Resposta do copiloto.";
      return json(res, 200, { content: [{ type: "text", text }], stop_reason: "end_turn", usage: { input_tokens: 1000, output_tokens: 500 } });
    }

    if (path === "/rest/v1/ai_usage_log") { state.usage.push(body); return json(res, 201); }
    if (path === "/rest/v1/copilot_conversations") { state.conversations.push(body); return json(res, 201); }
    if (path === "/rest/v1/rpc/increment_copilot_usage") return json(res, 200, 1);
    if (path === "/rest/v1/rpc/get_kit_subscriptions") return json(res, 200, []);
    if (path === "/functions/v1/generate-report") { state.reports.push(body); return json(res, 200, { ok: true }); }

    if (path === "/rest/v1/diagnostic_responses") {
      const id = (url.searchParams.get("id") || "").replace("eq.", "");
      const row = state.rows.get(id);
      if (req.method === "GET") {
        if (!row) return json(res, 406, { code: "PGRST116", message: "0 rows" });
        return json(res, 200, (req.headers.accept || "").includes("vnd.pgrst.object") ? row : [row]);
      }
      if (req.method === "PATCH") {
        if (!row) return json(res, 200, []);
        const touchesTier = "report_tier" in body || "report_upgrade_started_at" in body || url.searchParams.has("report_tier");
        if (state.ai.missingTierColumns && touchesTier) return json(res, 400, { code: "42703", message: "column report_tier does not exist" });
        if (url.searchParams.has("or")) { // the claim
          const stale = /report_upgrade_started_at\.lt\.([^,)]+)/.exec(url.searchParams.get("or"))[1];
          const free = !row.report_upgrade_started_at || row.report_upgrade_started_at < stale;
          if (!(row.unlocked && row.report_tier !== "premium" && free)) return json(res, 200, []);
        }
        Object.assign(row, body);
        return json(res, 200, [{ id }]);
      }
    }
    json(res, 404, { error: "mock: unhandled " + req.method + " " + path });
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve({ state, close: () => server.close() })));
}
