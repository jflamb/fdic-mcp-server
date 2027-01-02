// ---------------------------------------------------------------------------
// Unified Risk Signal Engine (V2)
// ---------------------------------------------------------------------------

import type { CanonicalMetrics } from "./metricNormalization.js";
import { ratiosBelowWellCapitalized, type CapitalClassification } from "./capitalClassification.js";
import { isStale } from "./camelsScoring.js";

export interface RiskSignalV2 {
  code: string; // e.g., "capital_buffer_erosion"
  severity: "critical" | "warning" | "info";
  category:
    | "capital"
    | "asset_quality"
    | "earnings"
    | "liquidity"
    | "sensitivity"
    | "data_quality";
  message: string; // neutral, supervisory-safe phrasing
  metric_name?: string;
  metric_value?: number;
}

/** Brokered deposits above this share of total deposits draw a warning. */
export const BROKERED_DEPOSIT_WARNING_PCT = 15;

/** Prior quarters that warnings look back over, whatever history a tool shows. */
export const WARNING_LOOKBACK_QUARTERS = 4;

/** The small margin is for floating-point error: 3.9 - 4.2 is -0.3000000000000003, not past a limit of 0.3. */
function fellMoreThan(change: number | null, limit: number): change is number {
  return change !== null && -change > limit + 1e-9;
}

/** The current figures that the rules below check, each with a value bad enough for any rule. */
const CHECKED_METRICS = {
  tier1LeveragePct: { label: "Tier 1 leverage", worst: -1000 },
  cet1RatioPct: { label: "CET1 ratio", worst: -1000 },
  tier1RiskBasedPct: { label: "Tier 1 risk-based capital", worst: -1000 },
  totalRiskBasedPct: { label: "total risk-based capital", worst: -1000 },
  equityCapitalRatioPct: { label: "equity to assets", worst: -1000 },
  roaPct: { label: "return on assets", worst: -1000 },
  netInterestMarginPct: { label: "net interest margin", worst: -1000 },
  noncurrentLoansPct: { label: "noncurrent loans", worst: 1000 },
  netChargeOffsPct: { label: "net charge-offs", worst: 1000 },
  reserveCoveragePct: { label: "reserve coverage", worst: -1000 },
  loanToDepositPct: { label: "loan-to-deposit", worst: 1000 },
  brokeredDepositsSharePct: { label: "brokered deposits", worst: 1000 },
  borrowedFundsToAssetsPct: { label: "borrowed funds", worst: 1000 },
  longTermAssetsPct: { label: "long-term assets", worst: 1000 },
  volatileLiabilitiesToAssetsPct: { label: "volatile liabilities", worst: 1000 },
};
type CheckedMetric = keyof typeof CHECKED_METRICS;

/**
 * The trends that the rules below check, with the prior quarters each one needs:
 * 4 is the year-ago quarter, and 1 and 2 are the last two quarters.
 */
const TREND_CHECKS: { trend: string; metric: CheckedMetric; priorQuarters: number[] }[] = [
  { trend: "tier1_leverage", metric: "tier1LeveragePct", priorQuarters: [4] },
  { trend: "equity_ratio", metric: "equityCapitalRatioPct", priorQuarters: [4] },
  { trend: "noncurrent_loans", metric: "noncurrentLoansPct", priorQuarters: [1, 2] },
  { trend: "roa", metric: "roaPct", priorQuarters: [1, 2] },
  { trend: "nim", metric: "netInterestMarginPct", priorQuarters: [4] },
];

/** Whether any warning looks at this trend. */
export function isWarningTrend(trend: string): boolean {
  return TREND_CHECKS.some((check) => check.trend === trend);
}

export const NO_HISTORY_NOTE = "Trends were not checked, because this tool does not load earlier quarters.";

/** A missing figure. `quarter` counts back from the report date, which is 0. */
interface Gap {
  metric: CheckedMetric;
  quarter: number;
  /**
   * The value to assume, if not the worst possible one. "best" draws no warning at all.
   * "worsening" is only just worse than earlier quarters, so that its level draws none if possible.
   */
  assume?: "best" | "worsening";
}

/**
 * Notes on the warnings that could not be checked, because a figure they need is missing.
 * To decide whether a figure matters, this runs the rules with the worst possible value in
 * its place. It is noted only if that adds a warning, alone or with other missing figures,
 * or if the best possible value would remove one.
 *
 * `quarters` lists quarter-ends from the report date back, or is null if the tool did not
 * load earlier quarters. `trendFigure` looks up a trend's figure for a quarter, and
 * `warningCodes` runs the rules.
 */
export function uncheckedSignalNotes(params: {
  metrics: CanonicalMetrics;
  missingMetrics: Set<string>;
  /** Reserve coverage was reported as 0, which only counts if there are noncurrent loans. */
  zeroCoverage?: boolean;
  quarters: string[] | null;
  trendFigure: (trend: string, date: string) => number | null;
  warningCodes: (metrics: CanonicalMetrics, trends: TrendInput[]) => string[];
}): string[] {
  const { metrics, missingMetrics, quarters, trendFigure, warningCodes } = params;
  const checks = quarters
    ? TREND_CHECKS.map((check) => ({
        ...check,
        figures: [0, ...check.priorQuarters].map((quarter) => ({
          quarter,
          value: trendFigure(check.trend, quarters[quarter]),
        })),
      }))
    : [];

  const codesWith = (filled: Gap[]): Set<string> => {
    const filledMetrics = { ...metrics };
    for (const { metric, quarter, assume } of filled) {
      const { worst } = CHECKED_METRICS[metric];
      if (quarter !== 0) continue;
      filledMetrics[metric] = assume ? -worst : worst;
      if (assume === "worsening" && worst < 0) {
        const earlier = checks.find((check) => check.metric === metric)?.figures ?? [];
        filledMetrics[metric] = Math.min(-worst, ...earlier.flatMap(({ value }) => (value === null ? [] : [value > 0 ? value / 2 : value - 1])));
      }
    }
    // CET1 is part of Tier 1, which is part of total capital, so a missing ratio is at least the one before it.
    const nested = ["cet1RatioPct", "tier1RiskBasedPct", "totalRiskBasedPct"] as const;
    nested.forEach((metric, i) => {
      const value = filledMetrics[metric];
      if (metrics[metric] !== null || value === null) return;
      filledMetrics[metric] = Math.max(value, ...nested.slice(0, i).map((smaller) => metrics[smaller] ?? value));
    });
    const trends = checks.map(({ trend, metric, figures }): TrendInput => {
      const isFilled = (quarter: number) => filled.some((g) => g.metric === metric && g.quarter === quarter);
      const known = figures.flatMap(({ value }) => (value === null ? [] : [value]));
      const complete = figures.every(({ quarter, value }) => value !== null || isFilled(quarter)) &&
        !filled.some((g) => g.metric === metric && g.assume === "best");
      const assumed = complete && known.length < figures.length;
      const isStreak = figures.length > 2;
      // Every known figure must be worse than the one before it for a streak to be possible.
      const lowIsWorse = CHECKED_METRICS[metric].worst < 0;
      // Noncurrent loans are 0% to 100% of loans, so they cannot have risen to 0% or from 100%.
      const impossible = !lowIsWorse && (
        figures.slice(0, -1).some(({ value }) => value === 0) ||
        figures.slice(1).some(({ value }) => value !== null && value >= 100));
      const worsens = !impossible &&
        known.every((v, i) => i === 0 || (lowIsWorse ? known[i - 1] < v : known[i - 1] > v));
      return {
        metric: trend,
        direction: "stable",
        magnitude: "minimal",
        consecutive_worsening: isStreak && complete && worsens ? 2 : 0,
        yoy_change: isStreak || !complete ? null : assumed ? -1000 : known[0] - known[1],
      };
    });
    return new Set(warningCodes(filledMetrics, trends));
  };

  // Every missing figure, grouped by metric.
  const missing = (Object.keys(CHECKED_METRICS) as CheckedMetric[])
    .map((metric): Gap[] => {
      const figures = checks.find((check) => check.metric === metric)?.figures ?? [];
      return [
        ...(missingMetrics.has(metric) ? [{ metric, quarter: 0 }] : []),
        ...figures.filter(({ quarter, value }) => quarter > 0 && value === null).map(({ quarter }) => ({ metric, quarter })),
      ];
    })
    .filter((figures) => figures.length > 0);
  const reported = codesWith([]);
  // One warning can need several quarters of a metric, and depend on another metric.
  const couldAdd = (gap: Gap) => {
    const own = missing.flat().filter((g) => g.metric === gap.metric && g.quarter !== gap.quarter);
    const others = missing.filter(([first]) => first.metric !== gap.metric);
    const assume = (figures: Gap[], value: Gap["assume"]) => figures.map((g) => ({ ...g, assume: value }));
    return [[], ...others, ...others.map((other) => assume(other, "best"))]
      .flatMap((other) => [other, [...own, ...other], [...assume(own, "worsening"), ...other]])
      .some((filled) => {
        const without = codesWith(filled);
        return [...codesWith([...filled, gap])].some((code) => !without.has(code) && !reported.has(code));
      });
  };
  // A high enough leverage ratio can stand in for a bank's other capital ratios.
  const couldClear = (gap: Gap) => {
    const best = codesWith([{ ...gap, assume: "best" }]);
    return [...reported].some((code) => !best.has(code));
  };
  const matters = missing.flat().filter((gap) => couldAdd(gap) || couldClear(gap));
  // Whether reserve coverage applies depends on noncurrent loans.
  const needsLoans = matters.some(({ metric }) => metric === "reserveCoveragePct");
  const noted = missing.flat().filter((gap) =>
    gap.metric === "reserveCoveragePct"
      ? matters.includes(gap) && !(params.zeroCoverage && missingMetrics.has("noncurrentLoansPct"))
      : matters.includes(gap) || (needsLoans && gap.metric === "noncurrentLoansPct" && gap.quarter === 0));

  const notes: string[] = [];
  const current = noted.filter(({ quarter }) => quarter === 0).map(({ metric }) => CHECKED_METRICS[metric].label);
  if (current.length > 0) {
    notes.push(`Not checked for risk signals, because a figure is missing: ${current.join(", ")}.`);
  }
  if (!quarters) return [...notes, NO_HISTORY_NOTE];
  const trends = TREND_CHECKS.flatMap(({ metric }) => {
    const dates = noted.filter((g) => g.metric === metric && g.quarter > 0).map((g) => quarters[g.quarter]);
    return dates.length > 0 ? [`${CHECKED_METRICS[metric].label} (${dates.join(", ")})`] : [];
  });
  if (trends.length > 0) {
    notes.push(`Trends not checked, because an earlier figure is missing: ${trends.join("; ")}.`);
  }
  return notes;
}

/** A streak is only measured over the look-back period, so at the limit it may be longer. */
function streakText(quarters: number): string {
  return `${quarters}${quarters >= WARNING_LOOKBACK_QUARTERS ? " or more" : ""} consecutive quarters`;
}

/** The signals that report a problem, leaving out notes about the data itself. */
export function warningSignals(signals: RiskSignalV2[]): RiskSignalV2[] {
  return signals.filter((s) => s.severity !== "info");
}

interface TrendInput {
  metric: string;
  direction: string;
  magnitude: string;
  consecutive_worsening: number;
  yoy_change: number | null;
}

interface HistoryEvent {
  repdte: string;
  event_type: string;
}

export function classifyRiskSignalsV2(params: {
  metrics: CanonicalMetrics;
  capitalClassification: CapitalClassification;
  trends: TrendInput[];
  repdte: string;
  historyEvents?: HistoryEvent[];
  trendWindow?: { earliest: string; latest: string };
}): RiskSignalV2[] {
  const signals: RiskSignalV2[] = [];
  const { metrics, capitalClassification, trends, repdte, historyEvents } =
    params;

  // -------------------------------------------------------------------------
  // Capital signals
  // -------------------------------------------------------------------------

  // capital_undercapitalized: critical when PCA category is undercapitalized or worse
  const undercapitalizedCategories = [
    "undercapitalized",
    "significantly_undercapitalized",
    "critically_undercapitalized",
  ];
  if (undercapitalizedCategories.includes(capitalClassification.category)) {
    signals.push({
      code: "capital_undercapitalized",
      severity: "critical",
      category: "capital",
      message: `Reported capital ratios indicate a ${capitalClassification.label} classification under Prompt Corrective Action thresholds.`,
    });
  }

  // capital_below_well_capitalized: warning when a reported ratio is under the
  // well-capitalized minimum and the bank is adequately capitalized or cannot be classified
  const belowMinimum = ratiosBelowWellCapitalized(capitalClassification.ratios_used, repdte);
  if (belowMinimum.length > 0 && ["adequately_capitalized", "indeterminate"].includes(capitalClassification.category)) {
    signals.push({
      code: "capital_below_well_capitalized",
      severity: "warning",
      category: "capital",
      message: `Reported capital is below the well-capitalized level: ${belowMinimum.join(", ")}.`,
    });
  }

  // capital_buffer_erosion: warning when capital above PCA minimums but
  // tier1LeveragePct fell by >1pp over 4Q OR equityCapitalRatioPct fell by >1.5pp
  if (!undercapitalizedCategories.includes(capitalClassification.category)) {
    const leverageTrend = trends.find((t) => t.metric === "tier1_leverage");
    const equityTrend = trends.find(
      (t) =>
        t.metric === "equity_ratio" || t.metric === "equityCapitalRatioPct",
    );

    const leverageEroded =
      leverageTrend && fellMoreThan(leverageTrend.yoy_change, 1);
    const equityEroded =
      equityTrend && fellMoreThan(equityTrend.yoy_change, 1.5);

    if (leverageEroded || equityEroded) {
      const detail = leverageEroded
        ? `Tier 1 leverage ratio declined ${Math.abs(leverageTrend!.yoy_change!).toFixed(2)}pp over the trailing four quarters`
        : `Equity capital ratio declined ${Math.abs(equityTrend!.yoy_change!).toFixed(2)}pp over the trailing four quarters`;
      signals.push({
        code: "capital_buffer_erosion",
        severity: "warning",
        category: "capital",
        message:
          capitalClassification.category === "indeterminate"
            ? `${detail}.`
            : `Reported capital remains above PCA minimums, but ${detail}.`,
        metric_name: leverageEroded ? "tier1LeveragePct" : "equityCapitalRatioPct",
        metric_value: leverageEroded
          ? (metrics.tier1LeveragePct ?? undefined)
          : (metrics.equityCapitalRatioPct ?? undefined),
      });
    }
  }

  // -------------------------------------------------------------------------
  // Asset quality signals
  // -------------------------------------------------------------------------

  // credit_deterioration: noncurrentLoansPct > 3% OR netChargeOffsPct > 1%
  if (
    (metrics.noncurrentLoansPct !== null && metrics.noncurrentLoansPct > 3) ||
    (metrics.netChargeOffsPct !== null && metrics.netChargeOffsPct > 1)
  ) {
    const parts: string[] = [];
    if (metrics.noncurrentLoansPct !== null && metrics.noncurrentLoansPct > 3) {
      parts.push(
        `noncurrent loans at ${metrics.noncurrentLoansPct.toFixed(2)}%`,
      );
    }
    if (metrics.netChargeOffsPct !== null && metrics.netChargeOffsPct > 1) {
      parts.push(
        `net charge-offs at ${metrics.netChargeOffsPct.toFixed(2)}%`,
      );
    }
    signals.push({
      code: "credit_deterioration",
      severity: "warning",
      category: "asset_quality",
      message: `Reported ${parts.join(" and ")} suggest elevated credit risk.`,
      metric_name: "noncurrentLoansPct",
      metric_value: metrics.noncurrentLoansPct ?? undefined,
    });
  }

  // credit_deterioration_trending: noncurrentLoansPct trend consecutive_worsening >= 2
  const nclTrend = trends.find(
    (t) =>
      t.metric === "noncurrent_loans_ratio" ||
      t.metric === "noncurrentLoansPct" ||
      t.metric === "noncurrent_loans",
  );
  if (nclTrend && nclTrend.consecutive_worsening >= 2) {
    signals.push({
      code: "credit_deterioration_trending",
      severity: "warning",
      category: "asset_quality",
      message: `Reported noncurrent loan levels have worsened for ${streakText(nclTrend.consecutive_worsening)}.`,
      metric_name: "noncurrentLoansPct",
      metric_value: metrics.noncurrentLoansPct ?? undefined,
    });
  }

  // reserve_coverage_low: critical when reserveCoveragePct < 50%
  if (
    metrics.reserveCoveragePct !== null &&
    metrics.reserveCoveragePct < 50
  ) {
    signals.push({
      code: "reserve_coverage_low",
      severity: "critical",
      category: "asset_quality",
      message: `Reported loan loss reserve coverage of ${metrics.reserveCoveragePct.toFixed(1)}% is below the 50% threshold, indicating limited loss absorption capacity.`,
      metric_name: "reserveCoveragePct",
      metric_value: metrics.reserveCoveragePct,
    });
  }

  // -------------------------------------------------------------------------
  // Earnings signals
  // -------------------------------------------------------------------------

  // earnings_loss: critical when ROA < 0
  if (metrics.roaPct !== null && metrics.roaPct < 0) {
    signals.push({
      code: "earnings_loss",
      severity: "critical",
      category: "earnings",
      message: `Reported return on assets of ${metrics.roaPct.toFixed(2)}% indicates an operating loss for the period.`,
      metric_name: "roaPct",
      metric_value: metrics.roaPct,
    });
  }

  // earnings_pressure: warning when ROA declining for 2+ quarters
  const roaTrend = trends.find(
    (t) => t.metric === "roa" || t.metric === "roaPct",
  );
  if (
    roaTrend &&
    roaTrend.consecutive_worsening >= 2 &&
    (metrics.roaPct === null || metrics.roaPct >= 0)
  ) {
    signals.push({
      code: "earnings_pressure",
      severity: "warning",
      category: "earnings",
      message: `Reported return on assets has declined for ${streakText(roaTrend.consecutive_worsening)}, suggesting emerging earnings pressure.`,
      metric_name: "roaPct",
      metric_value: metrics.roaPct ?? undefined,
    });
  }

  // -------------------------------------------------------------------------
  // Sensitivity signals
  // -------------------------------------------------------------------------

  // rate_risk_proxy_elevated: warning when long-term assets > 40% of assets
  // AND volatile liabilities > 25% of assets — proxy for interest-rate mismatch.
  if (
    metrics.longTermAssetsPct !== null &&
    metrics.longTermAssetsPct > 40 &&
    metrics.volatileLiabilitiesToAssetsPct !== null &&
    metrics.volatileLiabilitiesToAssetsPct > 25
  ) {
    signals.push({
      code: "rate_risk_proxy_elevated",
      severity: "warning",
      category: "sensitivity",
      message: `Reported long-term assets at ${metrics.longTermAssetsPct.toFixed(1)}% of assets combined with volatile liabilities at ${metrics.volatileLiabilitiesToAssetsPct.toFixed(1)}% of assets suggest elevated interest rate risk exposure.`,
      metric_name: "longTermAssetsPct",
      metric_value: metrics.longTermAssetsPct,
    });
  }

  // wholesale_funding_elevated: warning when borrowedFundsToAssetsPct > 20%
  if (
    metrics.borrowedFundsToAssetsPct !== null &&
    metrics.borrowedFundsToAssetsPct > 20
  ) {
    signals.push({
      code: "wholesale_funding_elevated",
      severity: "warning",
      category: "liquidity",
      message: `Reported borrowed funds at ${metrics.borrowedFundsToAssetsPct.toFixed(1)}% of assets indicate significant reliance on wholesale funding.`,
      metric_name: "borrowedFundsToAssetsPct",
      metric_value: metrics.borrowedFundsToAssetsPct,
    });
  }

  // margin_compression: warning when NIM yoy_change < -0.30
  const nimTrend = trends.find(
    (t) => t.metric === "nim" || t.metric === "netInterestMarginPct",
  );
  if (nimTrend && fellMoreThan(nimTrend.yoy_change, 0.3)) {
    signals.push({
      code: "margin_compression",
      severity: "warning",
      category: "sensitivity",
      message: `Reported net interest margin declined ${Math.abs(nimTrend.yoy_change).toFixed(2)}pp year-over-year, indicating potential interest rate sensitivity.`,
      metric_name: "netInterestMarginPct",
      metric_value: metrics.netInterestMarginPct ?? undefined,
    });
  }

  // -------------------------------------------------------------------------
  // Liquidity signals
  // -------------------------------------------------------------------------

  // funding_stress: warning when brokeredDepositsSharePct is above the threshold
  if (
    metrics.brokeredDepositsSharePct !== null &&
    metrics.brokeredDepositsSharePct > BROKERED_DEPOSIT_WARNING_PCT
  ) {
    signals.push({
      code: "funding_stress",
      severity: "warning",
      category: "liquidity",
      message: `Reported brokered deposits represent ${metrics.brokeredDepositsSharePct.toFixed(2)}% of total deposits, suggesting elevated funding concentration.`,
      metric_name: "brokeredDepositsSharePct",
      metric_value: metrics.brokeredDepositsSharePct,
    });
  }

  // funding_ltd_stretched: warning when loanToDepositPct > 100%
  if (
    metrics.loanToDepositPct !== null &&
    metrics.loanToDepositPct > 100
  ) {
    signals.push({
      code: "funding_ltd_stretched",
      severity: "warning",
      category: "liquidity",
      message: `Reported loan-to-deposit ratio of ${metrics.loanToDepositPct.toFixed(1)}% exceeds 100%, indicating loans exceed deposit funding.`,
      metric_name: "loanToDepositPct",
      metric_value: metrics.loanToDepositPct,
    });
  }

  // -------------------------------------------------------------------------
  // Data quality signals
  // -------------------------------------------------------------------------

  // merger_distorted_trend: info when historyEvents has event inside the trend window.
  // Only emit when a trend window exists — if no trends were analyzed, there is nothing to distort.
  if (historyEvents && historyEvents.length > 0 && params.trendWindow) {
    const window = params.trendWindow;
    const overlapping = historyEvents.filter((e) =>
      e.repdte >= window.earliest && e.repdte <= window.latest,
    );

    if (overlapping.length > 0) {
      signals.push({
        code: "merger_distorted_trend",
        severity: "info",
        category: "data_quality",
        message: `Public data suggest trend analysis may be distorted by a ${overlapping[0].event_type} event reported on ${overlapping[0].repdte}.`,
      });
    }
  }

  // stale_reporting_period: info when repdte is stale
  if (isStale(repdte)) {
    signals.push({
      code: "stale_reporting_period",
      severity: "info",
      category: "data_quality",
      message: `Reported data as of ${repdte} may be stale; more than 120 days have elapsed since the reporting period.`,
    });
  }

  return signals;
}
