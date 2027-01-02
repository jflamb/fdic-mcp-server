// ---------------------------------------------------------------------------
// Public CAMELS Proxy Model Assembly (v1)
// ---------------------------------------------------------------------------
// Orchestrates all shared engine modules into a single proxy assessment.
// ---------------------------------------------------------------------------

import {
  extractCanonicalMetrics,
  toLegacyCamelsMetrics,
  type CanonicalMetrics,
  type MetricProvenance,
  type MetricExtractionResult,
} from "./metricNormalization.js";
import { extractCapitalRatios } from "./capitalRatios.js";
import { withoutPlaceholderRatios } from "./financialMetrics.js";
import { classifyCapital, type CapitalClassification } from "./capitalClassification.js";
import { analyzeTrendEnhanced, type EnhancedTrendResult } from "./trendEngine.js";
import { getPriorQuarterDates } from "./queryUtils.js";
import { assessManagementOverlay, type ManagementOverlay } from "./managementOverlay.js";
import {
  classifyRiskSignalsV2,
  isWarningTrend,
  uncheckedSignalNotes,
  warningSignals,
  WARNING_LOOKBACK_QUARTERS,
  type RiskSignalV2,
} from "./riskSignalEngine.js";
import {
  partialAverage,
  scoreComponent,
  isStale,
  NOT_RATED,
  type ComponentScore,
} from "./camelsScoring.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ComponentAssessment {
  score: number | null;    // 1-4 scale (mapped from legacy 1-5); null = not rated
  label: string;           // "Strong" | "Satisfactory" | "Weak" | "High Risk" | "Not rated"
  legacy_rating: number | null; // Original 1-5 rating for backward compat
  legacy_label: string;    // Original label
  key_metrics: Record<string, { value: number | null; unit: string }>;
  flags: string[];
}

export type OverallBand = "strong" | "satisfactory" | "weak" | "high_risk" | "not_rated";

export interface ProxyAssessment {
  model: "public_camels_proxy_v1";
  official_status: "public off-site proxy, not official CAMELS";

  overall: {
    score: number | null;   // 1.0 to 4.0; null when no component could be rated
    band: OverallBand;
    /** Components left out of the score for lack of data. Non-empty means the rating is partial. */
    unrated_components: string[];
  };

  component_assessment: {
    capital: ComponentAssessment;
    asset_quality: ComponentAssessment;
    earnings: ComponentAssessment;
    liquidity_funding: ComponentAssessment;
    sensitivity_proxy: ComponentAssessment;
  };

  management_overlay: ManagementOverlay;
  capital_classification: CapitalClassification;
  key_metrics: CanonicalMetrics;
  risk_signals: RiskSignalV2[];
  trend_insights: EnhancedTrendResult[];
  unchecked_signals: string[]; // notes on warnings that a missing figure left unchecked

  data_quality: {
    report_date: string;
    staleness: string;    // "current" | "stale (>120 days old)"
    gaps_count: number;
    gaps: string[];       // first 5 gap reasons
  };

  provenance: MetricProvenance;
}

// ---------------------------------------------------------------------------
// Mapping helpers
// ---------------------------------------------------------------------------

const LEGACY_TO_4: Record<number, number> = { 1: 4.0, 2: 3.0, 3: 2.5, 4: 1.5, 5: 1.0 };

function mapTo4Scale(legacyRating: number): number {
  return LEGACY_TO_4[Math.round(legacyRating)] ?? 2.5;
}

function scoreToLabel(score: number | null): string {
  if (score === null) return NOT_RATED;
  if (score >= 3.25) return "Strong";
  if (score >= 2.50) return "Satisfactory";
  if (score >= 1.75) return "Weak";
  return "High Risk";
}

function scoreToBand(score: number | null, capsBand: boolean, isPartial: boolean): OverallBand {
  if (score === null) return "not_rated";
  let band: OverallBand;
  if (score >= 3.25) band = "strong";
  else if (score >= 2.50) band = "satisfactory";
  else if (score >= 1.75) band = "weak";
  else band = "high_risk";

  // Management overlay caps band by one level
  if (capsBand) {
    if (band === "strong") band = "satisfactory";
    else if (band === "satisfactory") band = "weak";
    else if (band === "weak") band = "high_risk";
  }

  // A bank cannot be called strong on partial data.
  if (isPartial && band === "strong") band = "satisfactory";

  return band;
}

/** Note to follow a score, or "" when every component was rated. */
export function partialNote(unratedComponents: string[] = []): string {
  if (unratedComponents.length === 0) return "";
  const names = unratedComponents.map((c) => c.replace(/_/g, " ")).join(", ");
  return `, partial: not enough data to rate ${names}`;
}

const PROXY_WEIGHTS = {
  capital: 0.30,
  asset_quality: 0.25,
  earnings: 0.20,
  liquidity_funding: 0.15,
  sensitivity_proxy: 0.10,
} as const;

const PCA_TO_PROXY_SCORE: Record<string, number | null> = {
  well_capitalized: 4.0,
  adequately_capitalized: 3.0,
  undercapitalized: 2.0,
  significantly_undercapitalized: 1.0,
  critically_undercapitalized: 1.0,
  indeterminate: null,
};

// Map PCA category to the legacy 1-5 scale (higher = worse) for management overlay input.
// The overlay counts ratings >= 3 as "weak" and >= 4 as "severe".
const PCA_TO_LEGACY_EQUIVALENT: Record<string, number | null> = {
  well_capitalized: 1,
  adequately_capitalized: 2,
  undercapitalized: 3,
  significantly_undercapitalized: 4,
  critically_undercapitalized: 5,
  indeterminate: null,
};

const PROXY_TREND_METRICS = [
  { key: "tier1_leverage", fdicField: "RBC1AAJ", higherIsBetter: true },
  { key: "equity_ratio", fdicField: "EQV", higherIsBetter: true },
  { key: "noncurrent_loans", fdicField: "NCLNLSR", higherIsBetter: false },
  { key: "roa", fdicField: "ROA", higherIsBetter: true },
  { key: "nim", fdicField: "NIMY", higherIsBetter: true },
  { key: "efficiency_ratio", fdicField: "EEFFR", higherIsBetter: false },
  { key: "loan_to_deposit", fdicField: "LNLSDEPR", higherIsBetter: false },
] as const;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function safe(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function trendValue(record: Record<string, unknown>, field: string): number | null {
  if (field === "RBC1AAJ") return extractCapitalRatios(record).leverage.value;
  if (field === "EQV") return extractCapitalRatios(record).equityToAssets.value;
  return safe(withoutPlaceholderRatios(record)[field]);
}

function buildComponentAssessment(
  comp: ComponentScore,
): ComponentAssessment {
  const newScore = comp.rating === null ? null : mapTo4Scale(comp.rating);
  const keyMetrics: Record<string, { value: number | null; unit: string }> = {};
  for (const m of comp.metrics) {
    keyMetrics[m.name] = { value: m.value, unit: m.unit };
  }
  return {
    score: newScore,
    label: scoreToLabel(newScore),
    legacy_rating: comp.rating,
    legacy_label: comp.label,
    key_metrics: keyMetrics,
    flags: comp.flags,
  };
}

function buildCapitalAssessment(
  pcaCategory: string,
  legacyScore: ComponentScore,
): ComponentAssessment {
  const pcaProxyScore = PCA_TO_PROXY_SCORE[pcaCategory] ?? null;
  const keyMetrics: Record<string, { value: number | null; unit: string }> = {};
  for (const m of legacyScore.metrics) {
    keyMetrics[m.name] = { value: m.value, unit: m.unit };
  }
  return {
    score: pcaProxyScore,
    label: scoreToLabel(pcaProxyScore),
    legacy_rating: legacyScore.rating,
    legacy_label: legacyScore.label,
    key_metrics: keyMetrics,
    flags: legacyScore.flags,
  };
}

// ---------------------------------------------------------------------------
// Main assembly function
// ---------------------------------------------------------------------------

/**
 * The worsening streak up to the report date, in truly consecutive quarters.
 * The trend engine counts across quarters with no value, so this ends the streak there.
 */
function consecutiveStreak(trend: EnhancedTrendResult, repdte: string): number {
  const reported = new Set(trend.values.map((v) => v.repdte));
  const gap = [repdte, ...getPriorQuarterDates(repdte, reported.size)]
    .findIndex((date) => !reported.has(date));
  return Math.min(trend.consecutive_worsening, Math.max(0, gap - 1));
}

export function assembleProxyAssessment(params: {
  rawFinancials: Record<string, unknown>;
  /** The quarters asked for. Scores and displayed trends use only these. */
  priorQuarters?: Record<string, unknown>[];
  /** Every quarter loaded, when that is more than was asked for. Warnings use these. */
  loadedQuarters?: Record<string, unknown>[];
  repdte: string;
  historyEvents?: Array<{ repdte: string; event_type: string; description: string }>;
}): ProxyAssessment {
  const { rawFinancials, priorQuarters = [], repdte, historyEvents } = params;
  const loadedQuarters = params.loadedQuarters ?? priorQuarters;

  // 1. Extract canonical metrics
  const extractionResult: MetricExtractionResult = extractCanonicalMetrics({
    ...rawFinancials,
    REPDTE: rawFinancials.REPDTE ?? repdte,
  });
  const canonicalMetrics = extractionResult.metrics;

  // 2. NIM 4Q change for legacy bridge
  const nimNow = canonicalMetrics.netInterestMarginPct;
  const nim4qAgo = priorQuarters.length >= 4
    ? trendValue(priorQuarters[3], "NIMY")
    : null;
  const nim4qChange = nimNow !== null && nim4qAgo !== null ? nimNow - nim4qAgo : null;

  // 3. Classify capital using PCA thresholds
  // Note: tangible equity to assets is not available from BankFind public data,
  // so critically_undercapitalized cannot be determined from this path.
  const { usesCblr } = extractCapitalRatios(rawFinancials);
  const classify = (metrics: CanonicalMetrics) => classifyCapital({
    totalRiskBasedPct: metrics.totalRiskBasedPct,
    tier1RiskBasedPct: metrics.tier1RiskBasedPct,
    cet1RatioPct: metrics.cet1RatioPct,
    tier1LeveragePct: metrics.tier1LeveragePct,
    usesCblr,
    repdte,
  });
  const capitalClassification = classify(canonicalMetrics);
  if (!capitalClassification.dataGaps.some((g) => g.includes("tangibleEquity"))) {
    capitalClassification.dataGaps.push(
      "tangibleEquityToAssets: not available from public data — critically_undercapitalized classification is not possible",
    );
  }

  // 4. Build legacy CamelsMetrics for existing scoring
  const legacyMetrics = toLegacyCamelsMetrics(
    canonicalMetrics,
    nim4qChange,
    capitalClassification.category === "indeterminate",
  );

  // 5. Score components using legacy scoring
  const capitalScore = scoreComponent("C", legacyMetrics);
  const assetQualityScore = scoreComponent("A", legacyMetrics);
  const earningsScore = scoreComponent("E", legacyMetrics);
  const liquidityScore = scoreComponent("L", legacyMetrics);
  const sensitivityScore = scoreComponent("S", legacyMetrics);

  // 6. Compute trends using enhanced engine, oldest quarter first
  const computeTrends = (priors: Record<string, unknown>[]): EnhancedTrendResult[] =>
    priors.length === 0
      ? []
      : PROXY_TREND_METRICS.map((trendDef) =>
          analyzeTrendEnhanced(
            trendDef.key,
            [
              ...priors.map((q) => ({
                repdte: String(q.REPDTE ?? ""),
                value: trendValue(q, trendDef.fdicField),
              })).reverse(),
              { repdte, value: trendValue(rawFinancials, trendDef.fdicField) },
            ],
            trendDef.higherIsBetter,
            { historyEvents },
          ),
        ).filter((t) => t.quarters_analyzed > 0);
  const trendInsights = computeTrends(priorQuarters);

  // 7. Warnings look back one year, however much history a tool loads, so that
  // every tool gives the same warnings for a bank.
  const lastFourQuarters = getPriorQuarterDates(repdte, WARNING_LOOKBACK_QUARTERS);
  const signalQuarters = loadedQuarters.filter((q) =>
    lastFourQuarters.includes(String(q.REPDTE ?? "")),
  );
  const signalTrends = computeTrends(signalQuarters);
  // The note about mergers covers every quarter used for a trend or a warning.
  // An event only matters if it falls within the dates of a single trend.
  const comparedTrends = [...trendInsights, ...signalTrends.filter((t) => isWarningTrend(t.metric))]
    .filter((t) => t.quarters_analyzed > 1);
  const eventsInTrends = historyEvents?.filter((event) =>
    comparedTrends.some(({ values }) =>
      event.repdte >= values[0].repdte && event.repdte <= values[values.length - 1].repdte,
    ),
  );
  const trendDates = comparedTrends.flatMap((t) => t.values.map((v) => v.repdte)).sort();
  const trendWindow = trendDates.length > 0
    ? { earliest: trendDates[0], latest: trendDates[trendDates.length - 1] }
    : undefined;

  // 8. Classify risk signals
  const trendInputs = signalTrends.map((t) => ({
    metric: t.metric,
    direction: t.direction,
    magnitude: t.magnitude,
    consecutive_worsening: consecutiveStreak(t, repdte),
    yoy_change: t.yoy_change,
  }));

  const riskSignals = classifyRiskSignalsV2({
    metrics: canonicalMetrics,
    capitalClassification,
    trends: trendInputs,
    repdte,
    historyEvents: eventsInTrends,
    trendWindow,
  });

  const historyLoaded = params.loadedQuarters !== undefined || params.priorQuarters !== undefined;
  const uncheckedSignals = uncheckedSignalNotes({
    metrics: canonicalMetrics,
    missingMetrics: new Set(extractionResult.dataGaps.map((gap) => gap.metric)),
    zeroCoverage: withoutPlaceholderRatios(rawFinancials).LNRESNCR === 0,
    quarters: historyLoaded ? [repdte, ...lastFourQuarters] : null,
    trendFigure: (metric, date) => {
      const record = date === repdte
        ? rawFinancials
        : signalQuarters.find((q) => String(q.REPDTE) === date);
      const field = PROXY_TREND_METRICS.find((trend) => trend.key === metric)?.fdicField;
      return record && field ? trendValue(record, field) : null;
    },
    warningCodes: (metrics, trends) =>
      warningSignals(
        classifyRiskSignalsV2({ metrics, capitalClassification: classify(metrics), trends, repdte }),
      ).map((signal) => signal.code),
  });

  // 9. Assess management overlay
  // Use PCA-derived equivalent for capital so overlay is consistent with PCA-anchored score
  const componentRatings: Record<string, number | null> = {
    C: PCA_TO_LEGACY_EQUIVALENT[capitalClassification.category] ?? null,
    A: assetQualityScore.rating,
    E: earningsScore.rating,
    L: liquidityScore.rating,
    S: sensitivityScore.rating,
  };

  const managementOverlay = assessManagementOverlay({
    component_ratings: componentRatings,
    // Counted across missing quarters, so that not filing never lowers concern.
    trends: trendInsights.map((t) => ({
      direction: t.direction,
      magnitude: t.magnitude,
      consecutive_worsening: t.consecutive_worsening,
    })),
    capital_category: capitalClassification.category,
  });

  // 10. Build component assessments with new 1-4 scale
  const capitalAssessment = buildCapitalAssessment(capitalClassification.category, capitalScore);
  const assetQualityAssessment = buildComponentAssessment(assetQualityScore);
  const earningsAssessment = buildComponentAssessment(earningsScore);
  const liquidityAssessment = buildComponentAssessment(liquidityScore);
  const sensitivityAssessment = buildComponentAssessment(sensitivityScore);

  const componentAssessment = {
    capital: capitalAssessment,
    asset_quality: assetQualityAssessment,
    earnings: earningsAssessment,
    liquidity_funding: liquidityAssessment,
    sensitivity_proxy: sensitivityAssessment,
  };

  // 11. Compute overall score (weighted average of the rated components on 1-4 scale)
  let weightedSum = 0;
  let totalWeight = 0;
  const unratedComponents: string[] = [];
  for (const name of Object.keys(PROXY_WEIGHTS) as (keyof typeof PROXY_WEIGHTS)[]) {
    const { score } = componentAssessment[name];
    if (score === null) {
      unratedComponents.push(name);
      continue;
    }
    weightedSum += score * PROXY_WEIGHTS[name];
    totalWeight += PROXY_WEIGHTS[name];
  }
  const isPartial = unratedComponents.length > 0;
  const rawScore = isPartial ? partialAverage(weightedSum, totalWeight) : weightedSum;

  // Round to 2 decimal places
  const overallScore = totalWeight > 0 ? Math.round(rawScore * 100) / 100 : null;
  const band = scoreToBand(overallScore, managementOverlay.caps_band, isPartial);

  // 12. Data quality
  const dataQuality = {
    report_date: repdte,
    staleness: isStale(repdte) ? "stale (>120 days old)" : "current",
    gaps_count: extractionResult.dataGaps.length,
    gaps: extractionResult.dataGaps.slice(0, 5).map((g) => `${g.metric}: ${g.reason}`),
  };

  return {
    model: "public_camels_proxy_v1",
    official_status: "public off-site proxy, not official CAMELS",

    overall: {
      score: overallScore,
      band,
      unrated_components: unratedComponents,
    },

    component_assessment: componentAssessment,

    management_overlay: managementOverlay,
    capital_classification: capitalClassification,
    key_metrics: canonicalMetrics,
    risk_signals: riskSignals,
    trend_insights: trendInsights.map((t) => ({
      ...t,
      consecutive_worsening: consecutiveStreak(t, repdte),
    })),
    unchecked_signals: uncheckedSignals,

    data_quality: dataQuality,
    provenance: extractionResult.provenance,
  };
}
