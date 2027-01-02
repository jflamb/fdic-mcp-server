import { classifyCapital } from "./capitalClassification.js";
import { extractCapitalRatios } from "./capitalRatios.js";
import { brokeredDepositShare, withoutPlaceholderRatios } from "./financialMetrics.js";

export type Rating = 1 | 2 | 3 | 4 | 5;

export interface CamelsMetrics {
  // Capital
  /** True when the reported ratios do not settle a capital category. */
  capital_indeterminate?: boolean;
  equity_ratio: number | null;
  tier1_leverage: number | null;
  tier1_rbc: number | null;
  // Asset Quality
  noncurrent_assets_ratio: number | null;
  noncurrent_loans_ratio: number | null;
  net_chargeoff_ratio: number | null;
  reserve_to_loans: number | null;
  reserve_coverage: number | null;
  provision_ratio: number | null;
  // Earnings
  roa: number | null;
  roe: number | null;
  nim: number | null;
  efficiency_ratio: number | null;
  pretax_roa: number | null;
  noninterest_income_share: number | null;
  // Liquidity
  loan_to_deposit: number | null;
  deposits_to_assets: number | null;
  core_deposit_ratio: number | null;
  brokered_deposit_ratio: number | null;
  cash_ratio: number | null;
  // Sensitivity proxies
  securities_to_assets: number | null;
  nim_4q_change: number | null;
}

export interface ScoringRule {
  thresholds: [number, number, number, number];
  higher_is_better: boolean;
  weight: number;
  label: string;
  unit: string;
}

export const SCORING_RULES: Record<string, ScoringRule> = {
  // Capital
  tier1_leverage:    { thresholds: [8, 6, 5, 4], higher_is_better: true, weight: 0.35, label: "Tier 1 Leverage Ratio", unit: "%" },
  tier1_rbc:         { thresholds: [10, 8, 6, 4], higher_is_better: true, weight: 0.35, label: "Tier 1 Risk-Based Capital", unit: "%" },
  equity_ratio:      { thresholds: [10, 8, 7, 5], higher_is_better: true, weight: 0.30, label: "Equity / Assets", unit: "%" },
  // Asset Quality
  noncurrent_loans_ratio: { thresholds: [1, 2, 3, 5], higher_is_better: false, weight: 0.30, label: "Noncurrent Loans / Loans", unit: "%" },
  net_chargeoff_ratio:    { thresholds: [0.25, 0.5, 1.0, 2.0], higher_is_better: false, weight: 0.25, label: "Net Charge-Off Ratio", unit: "%" },
  reserve_coverage:       { thresholds: [150, 100, 80, 50], higher_is_better: true, weight: 0.25, label: "Reserve Coverage", unit: "%" },
  noncurrent_assets_ratio:{ thresholds: [0.5, 1.0, 2.0, 4.0], higher_is_better: false, weight: 0.20, label: "Noncurrent Assets / Assets", unit: "%" },
  // Earnings
  roa:              { thresholds: [1.0, 0.75, 0.5, 0.0], higher_is_better: true, weight: 0.30, label: "Return on Assets", unit: "%" },
  nim:              { thresholds: [3.5, 3.0, 2.5, 2.0], higher_is_better: true, weight: 0.25, label: "Net Interest Margin", unit: "%" },
  efficiency_ratio: { thresholds: [55, 60, 70, 85], higher_is_better: false, weight: 0.25, label: "Efficiency Ratio", unit: "%" },
  roe:              { thresholds: [10, 8, 5, 0], higher_is_better: true, weight: 0.20, label: "Return on Equity", unit: "%" },
  // Liquidity
  core_deposit_ratio:    { thresholds: [80, 70, 60, 45], higher_is_better: true, weight: 0.30, label: "Core Deposits / Deposits", unit: "%" },
  loan_to_deposit:       { thresholds: [80, 85, 95, 105], higher_is_better: false, weight: 0.25, label: "Loan-to-Deposit Ratio", unit: "%" },
  brokered_deposit_ratio:{ thresholds: [5, 10, 15, 25], higher_is_better: false, weight: 0.25, label: "Brokered Deposits / Deposits", unit: "%" },
  cash_ratio:            { thresholds: [8, 5, 3, 1], higher_is_better: true, weight: 0.20, label: "Cash / Assets", unit: "%" },
  // Sensitivity
  nim_4q_change:         { thresholds: [0.1, 0, -0.15, -0.30], higher_is_better: true, weight: 0.50, label: "NIM 4Q Change", unit: "pp" },
  securities_to_assets:  { thresholds: [25, 30, 40, 50], higher_is_better: false, weight: 0.50, label: "Securities / Assets", unit: "%" },
};

export const COMPONENT_METRIC_MAP: Record<string, string[]> = {
  C: ["tier1_leverage", "tier1_rbc", "equity_ratio"],
  A: ["noncurrent_loans_ratio", "net_chargeoff_ratio", "reserve_coverage", "noncurrent_assets_ratio"],
  E: ["roa", "nim", "efficiency_ratio", "roe"],
  L: ["core_deposit_ratio", "loan_to_deposit", "brokered_deposit_ratio", "cash_ratio"],
  S: ["nim_4q_change", "securities_to_assets"],
};

const RATING_LABELS: Record<Rating, string> = {
  1: "Strong",
  2: "Satisfactory",
  3: "Fair",
  4: "Marginal",
  5: "Unsatisfactory",
};

export const NOT_RATED = "Not rated";

function ratingLabel(rating: Rating | null): string {
  return rating === null ? NOT_RATED : RATING_LABELS[rating];
}

export const CAMELS_FIELDS = [
  "CERT", "REPDTE", "ASSET",
  "EQTOT", "EQV", "RBC1AAJ", "IDT1RWAJR", "RBC1RWAJ", "RWAJ",
  "NPERFV", "NCLNLSR", "NTLNLSR", "LNATRESR", "LNRESNCR", "ELNATRY",
  "ROA", "ROAPTX", "ROE", "NIMY", "EEFFR", "NETINC",
  "INTINC", "EINTEXP", "NONII", "NONIX",
  "DEP", "COREDEP", "BRO", "LNLSDEPR", "DEPDASTR", "CHBALR",
  "SC",
].join(",");

function safe(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function safeDivide(num: number | null, den: number | null): number | null {
  if (num === null || den === null || den === 0) return null;
  return num / den;
}

/**
 * BankFind returns 0 for reserve coverage when there are no noncurrent loans to
 * cover. A 0 alongside noncurrent loans is real: the bank holds no reserves.
 */
export function reserveCoverage(raw: Record<string, unknown>): number | null {
  const coverage = safe(raw.LNRESNCR);
  const hasNoncurrentLoans = (safe(raw.NCLNLSR) ?? 0) > 0;
  return coverage === 0 && !hasNoncurrentLoans ? null : coverage;
}

export function computeCamelsMetrics(
  rawCurrent: Record<string, unknown>,
  prior?: Record<string, unknown>[],
): CamelsMetrics {
  const current = withoutPlaceholderRatios(rawCurrent);
  const capital = extractCapitalRatios(current);
  const dep = safe(current.DEP);
  const asset = safe(current.ASSET);
  const coredep = safe(current.COREDEP);
  const sc = safe(current.SC);
  const intinc = safe(current.INTINC);
  const eintexp = safe(current.EINTEXP);
  const nonii = safe(current.NONII);

  const nii = intinc !== null && eintexp !== null ? intinc - eintexp : null;
  const totalRevenue = nii !== null && nonii !== null ? nii + nonii : null;

  const nimNow = safe(current.NIMY);
  const nim4qAgo = prior && prior.length >= 4 ? safe(withoutPlaceholderRatios(prior[3]).NIMY) : null;
  const nim4qChange = nimNow !== null && nim4qAgo !== null ? nimNow - nim4qAgo : null;

  const coreDepRatio = safeDivide(coredep, dep);
  const secToAssets = safeDivide(sc, asset);
  const niiShare = totalRevenue !== null && totalRevenue > 0 && nonii !== null
    ? (nonii / totalRevenue) * 100
    : null;

  const { category } = classifyCapital({
    totalRiskBasedPct: capital.totalRiskBased.value,
    tier1RiskBasedPct: capital.tier1RiskBased.value,
    cet1RatioPct: capital.cet1.value,
    tier1LeveragePct: capital.leverage.value,
    usesCblr: capital.usesCblr,
    repdte: String(current.REPDTE ?? ""),
  });

  return {
    capital_indeterminate: category === "indeterminate",
    equity_ratio: capital.equityToAssets.value,
    tier1_leverage: capital.leverage.value,
    tier1_rbc: capital.tier1RiskBased.value,
    noncurrent_assets_ratio: safe(current.NPERFV),
    noncurrent_loans_ratio: safe(current.NCLNLSR),
    net_chargeoff_ratio: safe(current.NTLNLSR),
    reserve_to_loans: safe(current.LNATRESR),
    reserve_coverage: reserveCoverage(current),
    provision_ratio: safe(current.ELNATRY),
    roa: safe(current.ROA),
    roe: safe(current.ROE),
    nim: nimNow,
    efficiency_ratio: safe(current.EEFFR),
    pretax_roa: safe(current.ROAPTX),
    noninterest_income_share: niiShare,
    loan_to_deposit: safe(current.LNLSDEPR),
    deposits_to_assets: safe(current.DEPDASTR),
    core_deposit_ratio: coreDepRatio !== null ? coreDepRatio * 100 : null,
    brokered_deposit_ratio: brokeredDepositShare(current),
    cash_ratio: safe(current.CHBALR),
    securities_to_assets: secToAssets !== null ? secToAssets * 100 : null,
    nim_4q_change: nim4qChange,
  };
}

export function scoreMetric(value: number, rule: ScoringRule): Rating;
export function scoreMetric(value: number | null, rule: ScoringRule): Rating | null;
export function scoreMetric(value: number | null, rule: ScoringRule): Rating | null {
  if (value === null) return null;
  const [t1, t2, t3, t4] = rule.thresholds;
  if (rule.higher_is_better) {
    if (value >= t1) return 1;
    if (value >= t2) return 2;
    if (value >= t3) return 3;
    if (value >= t4) return 4;
    return 5;
  }
  if (value <= t1) return 1;
  if (value <= t2) return 2;
  if (value <= t3) return 3;
  if (value <= t4) return 4;
  return 5;
}

export interface MetricScore {
  name: string;
  label: string;
  value: number | null;
  /** Null when the bank did not report the value. */
  rating: Rating | null;
  rating_label: string;
  unit: string;
  peer_percentile?: number;
}

export interface ComponentScore {
  component: "C" | "A" | "E" | "L" | "S";
  /** Null when none of the component's metrics were reported. */
  rating: Rating | null;
  label: string;
  metrics: MetricScore[];
  flags: string[];
}

export function scoreComponent(
  component: "C" | "A" | "E" | "L" | "S",
  metrics: CamelsMetrics,
): ComponentScore {
  const metricNames = COMPONENT_METRIC_MAP[component];
  let weightedSum = 0;
  let totalWeight = 0;
  const scored: MetricScore[] = [];
  const flags: string[] = [];

  for (const metricName of metricNames) {
    const rule = SCORING_RULES[metricName];
    const value = metrics[metricName as keyof CamelsMetrics] as number | null;
    const rating = scoreMetric(value, rule);

    scored.push({
      name: metricName,
      label: rule.label,
      value,
      rating,
      rating_label: ratingLabel(rating),
      unit: rule.unit,
    });

    if (value === null || rating === null) continue;

    weightedSum += rating * rule.weight;
    totalWeight += rule.weight;

    if (rating >= 4) {
      flags.push(`${rule.label} at ${value.toFixed(2)}${rule.unit} rated ${RATING_LABELS[rating]}`);
    }
  }

  // Without a capital category, a leftover ratio is not enough to rate capital.
  const canRate = totalWeight > 0 && !(component === "C" && metrics.capital_indeterminate);
  const rating = canRate ? (Math.round(weightedSum / totalWeight) as Rating) : null;

  return { component, rating, label: ratingLabel(rating), metrics: scored, flags };
}

const COMPONENT_WEIGHTS: Record<string, number> = {
  C: 0.25, A: 0.25, E: 0.20, L: 0.15, S: 0.15,
};

export interface CompositeResult {
  /** Null when no component could be rated. */
  rating: Rating | null;
  label: string;
  /** Components left out of the rating for lack of data. Non-empty means the rating is partial. */
  unrated_components: string[];
  components: ComponentScore[];
  flags: string[];
}

/** Average over the rated weights, without the float error that turns 3.5 into 3.4999999. */
export function partialAverage(weightedSum: number, totalWeight: number): number {
  return Number((weightedSum / totalWeight).toFixed(6));
}

export function compositeScore(components: ComponentScore[]): CompositeResult {
  let sum = 0;
  let totalWeight = 0;
  const unrated: string[] = [];
  const allFlags: string[] = [];

  for (const c of components) {
    allFlags.push(...c.flags);
    if (c.rating === null) {
      unrated.push(c.component);
      continue;
    }
    const weight = COMPONENT_WEIGHTS[c.component] ?? 0;
    sum += c.rating * weight;
    totalWeight += weight;
  }

  let rating: Rating | null = null;
  if (unrated.length === 0) {
    rating = Math.round(sum) as Rating;
  } else if (totalWeight > 0) {
    // A bank cannot be called Strong on partial data.
    rating = Math.max(2, Math.round(partialAverage(sum, totalWeight))) as Rating;
  }
  return {
    rating,
    label: ratingLabel(rating),
    unrated_components: unrated,
    components,
    flags: allFlags,
  };
}

export interface TrendAnalysis {
  metric: string;
  label: string;
  values: { repdte: string; value: number }[];
  direction: "improving" | "stable" | "deteriorating";
  magnitude: "minimal" | "moderate" | "significant";
  quarters_analyzed: number;
}

export function analyzeTrend(
  metricName: string,
  timeseries: { repdte: string; value: number | null }[],
  higherIsBetter: boolean,
): TrendAnalysis {
  const label = SCORING_RULES[metricName]?.label ?? metricName;
  const valid = timeseries.filter(
    (t): t is { repdte: string; value: number } => t.value !== null,
  );

  if (valid.length < 2) {
    return {
      metric: metricName,
      label,
      values: valid,
      direction: "stable",
      magnitude: "minimal",
      quarters_analyzed: valid.length,
    };
  }

  const n = valid.length;
  const xMean = (n - 1) / 2;
  const yMean = valid.reduce((s, v) => s + v.value, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (i - xMean) * (valid[i].value - yMean);
    den += (i - xMean) ** 2;
  }
  const slope = den !== 0 ? num / den : 0;
  const relSlope = yMean !== 0 ? slope / Math.abs(yMean) : 0;

  const direction: TrendAnalysis["direction"] =
    (higherIsBetter && relSlope > 0.02) || (!higherIsBetter && relSlope < -0.02)
      ? "improving"
      : (higherIsBetter && relSlope < -0.02) || (!higherIsBetter && relSlope > 0.02)
        ? "deteriorating"
        : "stable";

  const absMag = Math.abs(relSlope);
  const magnitude: TrendAnalysis["magnitude"] =
    absMag > 0.10 ? "significant" : absMag > 0.03 ? "moderate" : "minimal";

  return {
    metric: metricName,
    label,
    values: valid,
    direction,
    magnitude,
    quarters_analyzed: n,
  };
}

export function isStale(repdte: string): boolean {
  const year = Number.parseInt(repdte.slice(0, 4), 10);
  const month = Number.parseInt(repdte.slice(4, 6), 10);
  const day = Number.parseInt(repdte.slice(6, 8), 10);
  const reportDate = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(reportDate.getTime())) return true;
  const daysSince = (Date.now() - reportDate.getTime()) / 86_400_000;
  return daysSince > 120;
}

export function formatRating(rating: Rating | null): string {
  return rating === null ? NOT_RATED : `${rating} - ${RATING_LABELS[rating]}`;
}
