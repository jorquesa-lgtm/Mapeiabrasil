// Rule-based first line of the Copilot.
//
// Each kit ships a list of known problems and their fixes. When a customer's
// message clearly describes one of them, the documented fix is returned
// directly — instant, free and always the same answer. Anything else goes to
// the model as before.
//
// The matcher is deliberately strict: it answers only when one known problem
// stands out. When in doubt it returns null and the model handles it.

import { KIT_KNOWLEDGE } from "./kit-knowledge.ts";

export interface FaqEntry {
  kit: string;
  kitName: string;
  problem: string;
  fix: string;
  tokens: string[];
}

const STOPWORDS = new Set([
  "a", "o", "as", "os", "um", "uma", "de", "da", "do", "das", "dos", "e", "ou", "em", "no", "na", "nos", "nas",
  "que", "para", "pra", "por", "com", "sem", "se", "ao", "aos", "mas", "mais", "nao", "sim", "ja", "so", "esta",
  "estao", "ta", "to", "meu", "minha", "seu", "sua", "eu", "ele", "ela", "isso", "esse", "essa", "como", "quando",
  "porque", "pq", "qual", "tem", "ter", "foi", "ser", "sao", "me", "the", "is", "kit", "ola", "oi", "bom", "dia",
  "ajuda", "problema", "erro", "aqui", "fica", "ficou", "vez", "vezes", "muito", "ainda", "tudo", "nada", "mesmo",
]);

function plain(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Crude Portuguese stemming: enough to match "enviado/enviada/enviando/enviar". */
function stem(w: string): string {
  const singular = w.replace(/ens$/, "em").replace(/oes$/, "ao");
  return singular.replace(/(ando|endo|indo|adas|ados|idas|idos|ada|ado|ida|ido|ar|er|ir|am|em|ou|a|o|s)$/, "") || singular;
}

export function tokenize(text: string): string[] {
  const words = plain(text).replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w.length > 1 && !STOPWORDS.has(w));
  return [...new Set(words.map(stem).filter((w) => w.length > 1))];
}

function parseEntries(): FaqEntry[] {
  const out: FaqEntry[] = [];
  for (const [kit, k] of Object.entries(KIT_KNOWLEDGE)) {
    for (const line of k.faqs.split("\n")) {
      const m = line.match(/^-\s*(.+?)\s*→\s*(.+)$/);
      if (!m) continue;
      out.push({ kit, kitName: k.name, problem: m[1].trim(), fix: m[2].trim(), tokens: tokenize(m[1]) });
    }
  }
  return out;
}

export const FAQ_ENTRIES: FaqEntry[] = parseEntries();

export interface FaqMatch {
  entry: FaqEntry;
  score: number;
  reply: string;
}

/**
 * Returns the documented fix when the message clearly matches ONE known
 * problem of a kit the customer owns. Otherwise null.
 */
export function matchFaq(message: string, kitPlans: string[]): FaqMatch | null {
  if (!message || message.length > 400) return null; // long messages carry context a rule would ignore
  const owned = kitPlans.includes("kit_bundle") ? null : new Set(kitPlans);
  if (owned && owned.size === 0) return null;
  const candidates = FAQ_ENTRIES.filter((e) => !owned || owned.has(e.kit));
  const msg = new Set(tokenize(message));
  if (msg.size < 2) return null;

  const scored = candidates
    .map((entry) => {
      const hits = entry.tokens.filter((t) => msg.has(t)).length;
      return { entry, hits, score: entry.tokens.length ? hits / entry.tokens.length : 0 };
    })
    .filter((s) => s.hits >= 2)
    .sort((a, b) => b.score - a.score || b.hits - a.hits);

  const best = scored[0];
  if (!best || best.score < 0.6) return null;
  const second = scored[1];
  if (second && best.score - second.score < 0.2) return null; // ambiguous: let the model ask

  const fix = best.entry.fix.charAt(0).toUpperCase() + best.entry.fix.slice(1);
  const reply =
    `Esse é um problema conhecido do ${best.entry.kitName}: ${best.entry.problem.toLowerCase()}.\n\n` +
    `Como resolver: ${fix}.\n\n` +
    `Se depois disso continuar igual, me conte o que aparece na tela e eu sigo com você passo a passo.`;
  return { entry: best.entry, score: best.score, reply };
}
