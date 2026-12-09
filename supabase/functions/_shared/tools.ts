// Tool catalog: the facts about each tool live here, not in the model's memory.
//
// The model chooses WHICH tool fits the customer (judgment). The cost shown in
// the report always comes from this table (fact). A paid tool carries no price
// figure on purpose: prices change, so the report sends the customer to the
// vendor's page instead of quoting a number that may be wrong.
//
// To add or correct a tool, edit this list — no prompt change needed.

export interface Tool {
  name: string;
  /** Lower-case, accent-free fragments that identify the tool in free text. */
  match: string[];
  free: boolean;
  cost: string;
  url: string;
  use: string;
}

export const TOOL_CATALOG: Tool[] = [
  { name: "Google Sheets", match: ["google sheets", "planilhas google", "google planilhas"], free: true, cost: "Gratuito", url: "sheets.google.com", use: "planilhas e controles" },
  { name: "Google Forms", match: ["google forms", "formularios google"], free: true, cost: "Gratuito", url: "forms.google.com", use: "formulários e pesquisas" },
  { name: "Google Agenda", match: ["google agenda", "google calendar"], free: true, cost: "Gratuito", url: "calendar.google.com", use: "agendamentos" },
  { name: "Looker Studio", match: ["looker studio", "data studio"], free: true, cost: "Gratuito", url: "lookerstudio.google.com", use: "dashboards de indicadores" },
  { name: "WhatsApp Business", match: ["whatsapp business"], free: true, cost: "Gratuito (aplicativo)", url: "business.whatsapp.com", use: "atendimento, catálogo e respostas rápidas" },
  { name: "Make", match: ["make.com", "make"], free: true, cost: "Gratuito (plano inicial)", url: "make.com", use: "automações entre ferramentas" },
  { name: "Zapier", match: ["zapier"], free: true, cost: "Gratuito (plano inicial)", url: "zapier.com", use: "automações entre ferramentas" },
  { name: "n8n", match: ["n8n"], free: false, cost: "Pago na nuvem — veja n8n.io", url: "n8n.io", use: "automações avançadas" },
  { name: "Typebot", match: ["typebot"], free: true, cost: "Gratuito (plano inicial)", url: "typebot.io", use: "chatbot e fluxos de conversa" },
  { name: "ManyChat", match: ["manychat"], free: true, cost: "Gratuito (plano inicial)", url: "manychat.com", use: "chatbot para Instagram e WhatsApp" },
  { name: "Z-API", match: ["z-api", "zapi"], free: false, cost: "Pago (teste grátis) — veja z-api.io", url: "z-api.io", use: "conexão do WhatsApp com automações" },
  { name: "HubSpot CRM", match: ["hubspot"], free: true, cost: "Gratuito (CRM básico)", url: "hubspot.com", use: "CRM e funil de vendas" },
  { name: "Bitrix24", match: ["bitrix"], free: true, cost: "Gratuito (plano inicial)", url: "bitrix24.com.br", use: "CRM e tarefas" },
  { name: "Pipedrive", match: ["pipedrive"], free: false, cost: "Pago — veja pipedrive.com", url: "pipedrive.com", use: "CRM de vendas" },
  { name: "RD Station", match: ["rd station", "rdstation"], free: false, cost: "Pago — veja rdstation.com", url: "rdstation.com", use: "marketing e CRM" },
  { name: "Trello", match: ["trello"], free: true, cost: "Gratuito (plano inicial)", url: "trello.com", use: "gestão de tarefas" },
  { name: "Notion", match: ["notion"], free: true, cost: "Gratuito (plano inicial)", url: "notion.so", use: "documentação e processos" },
  { name: "Calendly", match: ["calendly"], free: true, cost: "Gratuito (plano inicial)", url: "calendly.com", use: "agendamento online" },
  { name: "Canva", match: ["canva"], free: true, cost: "Gratuito (plano inicial)", url: "canva.com", use: "artes e conteúdo" },
  { name: "Buffer", match: ["buffer"], free: true, cost: "Gratuito (plano inicial)", url: "buffer.com", use: "agendamento de posts" },
  { name: "Mailchimp", match: ["mailchimp"], free: true, cost: "Gratuito (plano inicial)", url: "mailchimp.com", use: "e-mail marketing" },
  { name: "Claude API", match: ["claude api", "api do claude", "api claude", "anthropic"], free: false, cost: "Pago por uso — veja console.anthropic.com", url: "console.anthropic.com", use: "IA dentro das suas automações" },
  { name: "ChatGPT", match: ["chatgpt", "chat gpt"], free: true, cost: "Gratuito (plano inicial)", url: "chatgpt.com", use: "IA para textos e análises" },
  { name: "Claude", match: ["claude"], free: true, cost: "Gratuito (plano inicial)", url: "claude.ai", use: "IA para textos e análises" },
  { name: "Asaas", match: ["asaas"], free: false, cost: "Sem mensalidade; tarifa por cobrança — veja asaas.com", url: "asaas.com", use: "cobranças, Pix e boletos" },
  { name: "Conta Azul", match: ["conta azul", "contaazul"], free: false, cost: "Pago — veja contaazul.com", url: "contaazul.com", use: "gestão financeira" },
  { name: "Omie", match: ["omie"], free: false, cost: "Pago — veja omie.com.br", url: "omie.com.br", use: "ERP e financeiro" },
];

export const UNKNOWN_TOOL_COST = "Confira o preço atual no site da ferramenta";

function plain(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Every catalog tool mentioned in a free-text tool field such as "HubSpot Free + Make". */
export function findTools(text: unknown): Tool[] {
  if (typeof text !== "string" || !text.trim()) return [];
  let t = " " + plain(text).replace(/[^a-z0-9.\-]+/g, " ") + " ";
  const found: Tool[] = [];
  // Catalog order matters: a longer name ("Claude API") is listed before the
  // shorter one it contains ("Claude"), and matched text is consumed.
  for (const tool of TOOL_CATALOG) {
    const hit = tool.match.find((m) => t.includes(" " + m + " "));
    if (!hit) continue;
    found.push(tool);
    t = t.split(" " + hit + " ").join("  ");
  }
  return found;
}

/** The cost label to print for a tool field. Never a number the model made up. */
export function toolCostLabel(text: unknown): string {
  const tools = findTools(text);
  if (tools.length === 0) return UNKNOWN_TOOL_COST;
  if (tools.length === 1) return tools[0].cost;
  if (tools.every((x) => x.free)) return "Gratuito (planos iniciais)";
  return tools.map((x) => `${x.name}: ${x.cost}`).join(" · ");
}

/** Catalog rendered for the prompt, so the model picks from known tools. */
export function catalogForPrompt(): string {
  return TOOL_CATALOG.map((t) => `- ${t.name} — ${t.use} — ${t.free ? "tem plano gratuito" : "pago"}`).join("\n");
}

/**
 * Replaces model-written cost fields with catalog facts, in place.
 * Applies to quick_wins[].tool_cost.
 */
export function applyToolCosts(report: Record<string, unknown>): void {
  const qws = report?.quick_wins;
  if (!Array.isArray(qws)) return;
  for (const q of qws) {
    if (q && typeof q === "object") (q as Record<string, unknown>).tool_cost = toolCostLabel((q as Record<string, unknown>).tool);
  }
}
