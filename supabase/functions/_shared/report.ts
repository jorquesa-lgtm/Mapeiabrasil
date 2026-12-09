// Post-processing applied to every AI-written report, draft or final.
// Facts are put back in by code, so the model cannot change them:
//   - tool costs      -> tool catalog (_shared/tools.ts)
//   - savings numbers -> arithmetic on the customer's answers (_shared/estimates.ts)
//   - enum fields     -> normalised keys the UI relies on

import { applyToolCosts } from "./tools.ts";
import { estimateSavings } from "./estimates.ts";

function plainKey(v: unknown): unknown {
  return typeof v === "string"
    ? v.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase()
    : v;
}

const AREAS = new Set(["infra", "process", "ai", "data", "sales", "service"]);

export function normalizeEnums(d: Record<string, unknown>): void {
  const gaps = d?.gaps as Array<Record<string, unknown>> | undefined;
  if (Array.isArray(gaps)) gaps.forEach((g) => { g.severity = plainKey(g.severity); g.area = plainKey(g.area); });
  const qws = d?.quick_wins as Array<Record<string, unknown>> | undefined;
  if (Array.isArray(qws)) qws.forEach((q) => { q.area = plainKey(q.area); });
  const bench = d?.benchmark as Record<string, unknown> | undefined;
  if (bench && typeof bench === "object") bench.position = plainKey(bench.position);
  const steps = (d?.process_audit as Record<string, unknown> | undefined)?.steps as Array<Record<string, unknown>> | undefined;
  if (Array.isArray(steps)) steps.forEach((st) => { st.status = plainKey(st.status); });
  const roadmap = d?.roadmap as Record<string, { actions?: Array<Record<string, unknown>> }> | undefined;
  if (roadmap && typeof roadmap === "object") {
    for (const phase of Object.values(roadmap)) {
      if (!Array.isArray(phase?.actions)) continue;
      for (const a of phase.actions) {
        const area = plainKey(a.area);
        if (typeof area === "string" && AREAS.has(area)) a.area = area;
        else delete a.area;
      }
    }
  }
}

export interface ReportMeta {
  tier: "standard" | "premium";
  model: string;
  prompt_version: string;
}

/** A report is usable only if it has the sections the UI and the paid report need. */
export function isCompleteReport(d: Record<string, unknown> | null): d is Record<string, unknown> {
  if (!d) return false;
  const qw = d.quick_wins;
  const rm = d.roadmap as Record<string, unknown> | undefined;
  return Array.isArray(qw) && qw.length > 0 && !!rm && typeof rm === "object" && !!rm.d30 && !!d.process_audit && Array.isArray(d.gaps);
}

export function finalizeReport(
  report: Record<string, unknown>,
  answers: Record<string, unknown> | null | undefined,
  companySize: string | null | undefined,
  meta: ReportMeta,
): Record<string, unknown> {
  normalizeEnums(report);
  applyToolCosts(report);
  const audit = report.process_audit as Record<string, unknown> | undefined;
  if (audit && typeof audit === "object") {
    Object.assign(audit, estimateSavings(answers, companySize, audit.automation_potential));
  }
  report._meta = meta;
  return report;
}
