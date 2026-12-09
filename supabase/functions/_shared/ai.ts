// One place for every AI decision in MapeIA:
//   - which model does which task (the right model for each task)
//   - what each call cost (monthly AI cost tracking)
//   - which prompt version produced an output
//
// Principle: rules, workflows and the database handle everything they can.
// A model is called only where judgment is needed, and the expensive model is
// reserved for the one decision a customer pays for (the final report).
//
// Nothing here touches Deno at import time, so the pure parts can be
// unit-tested with plain Node.

export type AiTask =
  | "diagnostic_draft" // free analysis shown after the quiz — execution
  | "report_final" // the paid R$99 report — decision
  | "site_extract" // structured extraction from the company website — execution
  | "copilot_chat"; // implementation chat — execution

interface ModelChoice {
  model: string;
  /** Used automatically if the first model id is rejected (retired / unknown). */
  fallback: string;
}

// Override any of these without a deploy by setting a function secret, e.g.
//   AI_MODEL_REPORT_FINAL=claude-sonnet-5-5
const DEFAULT_MODELS: Record<AiTask, ModelChoice> = {
  diagnostic_draft: { model: "claude-haiku-5-5", fallback: "claude-haiku-4-5-20251001" },
  site_extract: { model: "claude-haiku-5-5", fallback: "claude-haiku-4-5-20251001" },
  copilot_chat: { model: "claude-haiku-5-5", fallback: "claude-haiku-4-5-20251001" },
  report_final: { model: "claude-opus-5-5", fallback: "claude-sonnet-5-5" },
};

// Bump a version whenever the corresponding prompt changes. It is stored with
// every call so outputs can be traced back to the prompt that produced them.
export const PROMPT_VERSIONS: Record<AiTask, string> = {
  diagnostic_draft: "diagnostic-draft@2026-12-09",
  report_final: "report-final@2026-12-09",
  site_extract: "site-extract@2026-06",
  copilot_chat: "copilot@2026-12-09",
};

// USD per million tokens (input, output). Source: Anthropic pricing page,
// read on 2026-12-09. Unknown models are logged with a null cost, never a guess.
const PRICES_USD_PER_MTOK: Record<string, [number, number]> = {
  "claude-haiku-5-5": [0.1, 0.5], // prompts up to 100k tokens
  "claude-haiku-4-5-20251001": [1, 5],
  "claude-sonnet-5-5": [2, 10],
  "claude-opus-5-5": [4, 20],
};

function env(name: string): string {
  // deno-lint-ignore no-explicit-any
  const d = (globalThis as any).Deno;
  try {
    return d?.env?.get(name) ?? "";
  } catch {
    return "";
  }
}

export function pickModel(task: AiTask, getEnv: (n: string) => string = env): ModelChoice {
  const override = getEnv(`AI_MODEL_${task.toUpperCase()}`).trim();
  const base = DEFAULT_MODELS[task];
  return override ? { model: override, fallback: base.model } : base;
}

export function costUsd(model: string, inputTokens: number, outputTokens: number): number | null {
  const p = PRICES_USD_PER_MTOK[model];
  if (!p) return null;
  const cost = (inputTokens * p[0] + outputTokens * p[1]) / 1_000_000;
  return Math.round(cost * 1_000_000) / 1_000_000;
}

/** True when the API rejected the model id itself (retired, misspelt, no access). */
export function isModelRejected(status: number, body: string): boolean {
  if (status === 404) return true;
  if (status !== 400) return false;
  const b = body.toLowerCase();
  return b.includes("model") && (b.includes("not_found") || b.includes("not found") || b.includes("invalid model") || b.includes("does not exist"));
}

/** Pulls the first JSON object out of a model reply (tolerates code fences and stray text). */
export function extractJson(text: string): Record<string, unknown> | null {
  const cleaned = (text || "").replace(/```(?:json)?/g, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export interface ClaudeMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ClaudeResult {
  ok: boolean;
  text: string;
  model: string;
  status: number;
  inputTokens: number;
  outputTokens: number;
  stopReason: string | null;
  /** Raw provider error. For server logs only — never send it to the browser. */
  error?: string;
}

export interface ClaudeCall {
  task: AiTask;
  messages: ClaudeMessage[];
  system?: string;
  maxTokens: number;
  timeoutMs?: number;
  /** Optional reference stored with the usage row (e.g. the diagnostic id). */
  ref?: string | null;
}

async function requestOnce(apiKey: string, model: string, call: ClaudeCall): Promise<ClaudeResult> {
  const base = env("ANTHROPIC_BASE_URL") || "https://api.anthropic.com";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), call.timeoutMs ?? 60_000);
  try {
    const res = await fetch(`${base}/v1/messages`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model,
        max_tokens: call.maxTokens,
        ...(call.system ? { system: call.system } : {}),
        messages: call.messages,
      }),
    });
    const raw = await res.text();
    if (!res.ok) {
      return { ok: false, text: "", model, status: res.status, inputTokens: 0, outputTokens: 0, stopReason: null, error: raw.slice(0, 500) };
    }
    const data = JSON.parse(raw);
    const text = Array.isArray(data?.content)
      ? data.content.filter((c: { type?: string }) => c?.type === "text").map((c: { text?: string }) => c.text ?? "").join("")
      : "";
    return {
      ok: true,
      text,
      model,
      status: res.status,
      inputTokens: Number(data?.usage?.input_tokens ?? 0),
      outputTokens: Number(data?.usage?.output_tokens ?? 0),
      stopReason: data?.stop_reason ?? null,
    };
  } catch (err) {
    return { ok: false, text: "", model, status: 0, inputTokens: 0, outputTokens: 0, stopReason: null, error: String(err).slice(0, 300) };
  } finally {
    clearTimeout(timer);
  }
}

/** Writes one row to ai_usage_log. Best effort: never throws, never blocks the answer. */
async function logUsage(call: ClaudeCall, r: ClaudeResult): Promise<void> {
  const url = env("SUPABASE_URL");
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return;
  try {
    await fetch(`${url}/rest/v1/ai_usage_log`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({
        task: call.task,
        model: r.model,
        prompt_version: PROMPT_VERSIONS[call.task],
        input_tokens: r.inputTokens,
        output_tokens: r.outputTokens,
        cost_usd: r.ok ? costUsd(r.model, r.inputTokens, r.outputTokens) : 0,
        ok: r.ok,
        http_status: r.status,
        ref: call.ref ?? null,
      }),
    });
  } catch (err) {
    console.error("[ai] usage log failed", String(err).slice(0, 200));
  }
}

function inBackground(p: Promise<unknown>): void {
  // deno-lint-ignore no-explicit-any
  const rt = (globalThis as any).EdgeRuntime;
  if (rt?.waitUntil) rt.waitUntil(p);
  else p.catch(() => {});
}

/**
 * Calls the model assigned to `task`. If that model id is rejected, retries
 * once with the task's fallback model. Every attempt is logged with its cost.
 */
export async function callClaude(call: ClaudeCall): Promise<ClaudeResult> {
  const apiKey = env("ANTHROPIC_API_KEY");
  if (!apiKey) {
    return { ok: false, text: "", model: "", status: 0, inputTokens: 0, outputTokens: 0, stopReason: null, error: "ANTHROPIC_API_KEY not set" };
  }
  const choice = pickModel(call.task);
  let result = await requestOnce(apiKey, choice.model, call);
  inBackground(logUsage(call, result));
  if (!result.ok && choice.fallback !== choice.model && isModelRejected(result.status, result.error ?? "")) {
    console.error(`[ai] model ${choice.model} rejected for ${call.task}; using ${choice.fallback}`);
    result = await requestOnce(apiKey, choice.fallback, call);
    inBackground(logUsage(call, result));
  }
  if (!result.ok) console.error(`[ai] ${call.task} failed`, result.status, result.error);
  return result;
}
