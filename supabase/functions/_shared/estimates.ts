// Rule-based savings estimate for the process audit.
//
// The model used to invent "hours saved per week" and "R$ saved per month".
// Numbers are not a judgment call: they are now calculated here, the same way
// for every customer, from what the customer answered. The model only judges
// how much of the process can be automated (automation_potential).
//
//   manual hours/week  ×  automation potential  =  hours saved/week
//   hours saved/week   ×  4.33 weeks  ×  reference hourly cost  =  R$ saved/month
//
// ASSUMPTIONS TO REVIEW (business owner): the two tables below.

/** Reference cost of one hour of administrative work, in R$ (low, high). */
export const HOURLY_COST_BRL: [number, number] = [15, 30];

/**
 * Used only when the customer did not tell us their manual hours:
 * typical weekly hours of repetitive manual work across the team, by size.
 */
export const DEFAULT_MANUAL_HOURS_WEEK: Record<string, number> = {
  solo: 5,
  "2-5": 8,
  "6-20": 15,
  "21-50": 25,
  "51-200": 40,
  "200+": 60,
};

// Quiz answer value -> hours/week (midpoint of the option the customer chose).
const AP01_MANUAL_HOURS_WEEK: Record<number, number> = { 100: 1, 65: 3.5, 30: 7.5, 0: 12 };
// Quiz answer value -> hours/month compiling reports by hand.
const AP10_REPORT_HOURS_MONTH: Record<number, number> = { 0: 45, 25: 30, 50: 15, 75: 5, 100: 0 };

const WEEKS_PER_MONTH = 4.33;

export interface SavingsEstimate {
  automation_potential: number;
  hours_saved_week: string;
  money_saved_month: string;
  /** Plain-language explanation of how the numbers were obtained. */
  estimate_basis: string;
}

function toNumber(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const m = v.replace(",", ".").match(/-?\d+(\.\d+)?/);
    if (m) return Number(m[0]);
  }
  return null;
}

function brl(n: number): string {
  return "R$" + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

function roundTo(n: number, step: number): number {
  return Math.max(step, Math.round(n / step) * step);
}

export function estimateSavings(
  answers: Record<string, unknown> | null | undefined,
  companySize: string | null | undefined,
  aiAutomationPotential: unknown,
): SavingsEstimate {
  const a = answers ?? {};

  // 1. Manual hours per week: the customer's own answers first.
  let manual = 0;
  const parts: string[] = [];
  const ap01 = toNumber(a["ap01_manual_hours"]);
  if (ap01 !== null && AP01_MANUAL_HOURS_WEEK[ap01] !== undefined) {
    manual += AP01_MANUAL_HOURS_WEEK[ap01];
    parts.push("digitação manual de dados");
  }
  const ap10 = toNumber(a["ap10_report_hours"]);
  if (ap10 !== null && AP10_REPORT_HOURS_MONTH[ap10] !== undefined && AP10_REPORT_HOURS_MONTH[ap10] > 0) {
    manual += AP10_REPORT_HOURS_MONTH[ap10] / WEEKS_PER_MONTH;
    parts.push("relatórios manuais");
  }
  let source: string;
  if (manual > 0) {
    source = `horas que você informou em ${parts.join(" e ")}`;
  } else {
    const size = String(companySize ?? a["company_size"] ?? "").trim();
    manual = DEFAULT_MANUAL_HOURS_WEEK[size] ?? DEFAULT_MANUAL_HOURS_WEEK["2-5"];
    source = "referência para empresas do seu porte";
  }

  // 2. Share that can be automated: the model's judgment, kept within sane bounds.
  const raw = toNumber(aiAutomationPotential);
  const potential = Math.min(90, Math.max(10, Math.round(raw ?? 50)));

  // 3. Arithmetic.
  const hours = Math.max(1, Math.round(manual * (potential / 100)));
  const low = roundTo(hours * WEEKS_PER_MONTH * HOURLY_COST_BRL[0], 50);
  const high = roundTo(hours * WEEKS_PER_MONTH * HOURLY_COST_BRL[1], 50);
  const manualShown = Math.round(manual * 10) / 10;

  return {
    automation_potential: potential,
    hours_saved_week: String(hours),
    money_saved_month: `${brl(low)} a ${brl(high)}`,
    estimate_basis:
      `Estimativa: cerca de ${String(manualShown).replace(".", ",")} h/semana de trabalho manual (${source}) × ${potential}% de potencial de automação, ` +
      `a um custo-hora de referência de ${brl(HOURLY_COST_BRL[0])} a ${brl(HOURLY_COST_BRL[1])}.`,
  };
}
