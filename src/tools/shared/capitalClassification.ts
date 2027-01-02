import { cet1MeasureExists } from "./capitalRatios.js";

export type CapitalCategory =
  | "well_capitalized"
  | "adequately_capitalized"
  | "undercapitalized"
  | "significantly_undercapitalized"
  | "critically_undercapitalized"
  | "indeterminate";

export interface CapitalClassification {
  category: CapitalCategory;
  label: string;
  ratios_used: {
    totalRiskBased: number | null;
    tier1RiskBased: number | null;
    cet1: number | null;
    leverage: number | null;
  };
  binding_constraint?: string;
  dataGaps: string[];
}

export const PCA_THRESHOLDS = {
  well_capitalized: { totalRiskBased: 10.0, tier1RiskBased: 8.0, cet1: 6.5, leverage: 5.0 },
  adequately_capitalized: { totalRiskBased: 8.0, tier1RiskBased: 6.0, cet1: 4.5, leverage: 4.0 },
  significantly_undercapitalized: { totalRiskBased: 6.0, tier1RiskBased: 4.0, cet1: 3.0, leverage: 3.0 },
  critically_undercapitalized_tangible_equity_pct: 2.0,
} as const;

/** Former 12 CFR 325.103, for report dates before 2015. CET1 did not exist. */
export const PCA_THRESHOLDS_PRE_2015 = {
  well_capitalized: { totalRiskBased: 10.0, tier1RiskBased: 6.0, cet1: 0, leverage: 5.0 },
  adequately_capitalized: { totalRiskBased: 8.0, tier1RiskBased: 4.0, cet1: 0, leverage: 4.0 },
  significantly_undercapitalized: { totalRiskBased: 6.0, tier1RiskBased: 3.0, cet1: 0, leverage: 3.0 },
} as const;

/**
 * 12 CFR 324.12: a bank that elected the community bank leverage ratio (CBLR)
 * counts as well capitalized while its leverage ratio is above the grace-period
 * floor. Public data does not show how long a bank has been in its grace period,
 * so the time limit is not applied.
 */
export function cblrFloorPct(repdte?: string): number {
  if (repdte === undefined || repdte >= "20260701") return 7.0;
  if (repdte >= "20220101") return 8.0;
  if (repdte >= "20210101") return 7.5;
  if (repdte >= "20200401") return 7.0;
  return 8.0;
}

const CATEGORY_LABELS: Record<CapitalCategory, string> = {
  well_capitalized: "Well Capitalized",
  adequately_capitalized: "Adequately Capitalized",
  undercapitalized: "Undercapitalized",
  significantly_undercapitalized: "Significantly Undercapitalized",
  critically_undercapitalized: "Critically Undercapitalized",
  indeterminate: "Indeterminate",
};

interface RatioInput {
  totalRiskBasedPct: number | null;
  tier1RiskBasedPct: number | null;
  cet1RatioPct: number | null;
  tier1LeveragePct: number | null;
  tangibleEquityToAssetsPct?: number | null;
  /** Bank elected the community bank leverage ratio framework. */
  usesCblr?: boolean;
  /** Report date (YYYYMMDD); selects the rules in force. Defaults to current rules. */
  repdte?: string;
}

interface RatioEntry {
  name: string;
  value: number | null;
  key: "totalRiskBased" | "tier1RiskBased" | "cet1" | "leverage";
}

export function classifyCapital(ratios: RatioInput): CapitalClassification {
  const hasCet1Measure = cet1MeasureExists(ratios.repdte);
  const thresholds = hasCet1Measure ? PCA_THRESHOLDS : PCA_THRESHOLDS_PRE_2015;
  const entries: RatioEntry[] = [
    { name: "totalRiskBased", value: ratios.totalRiskBasedPct, key: "totalRiskBased" },
    { name: "tier1RiskBased", value: ratios.tier1RiskBasedPct, key: "tier1RiskBased" },
    { name: "cet1", value: ratios.cet1RatioPct, key: "cet1" },
    { name: "leverage", value: ratios.tier1LeveragePct, key: "leverage" },
  ];

  const ratios_used: CapitalClassification["ratios_used"] = {
    totalRiskBased: ratios.totalRiskBasedPct,
    tier1RiskBased: ratios.tier1RiskBasedPct,
    cet1: ratios.cet1RatioPct,
    leverage: ratios.tier1LeveragePct,
  };

  const dataGaps: string[] = [];
  for (const entry of entries) {
    if (entry.value === null) {
      dataGaps.push(
        ratios.usesCblr
          ? `${entry.name}: not reported — bank uses the community bank leverage ratio framework`
          : `${entry.name}: not available`,
      );
    }
  }

  const applicable = entries.filter((e) => e.key !== "cet1" || hasCet1Measure);
  const available = applicable.filter((e) => e.value !== null);

  // Need at least 1 ratio to classify
  if (available.length < 1) {
    return { category: "indeterminate", label: CATEGORY_LABELS.indeterminate, ratios_used, dataGaps };
  }

  // 1. Critically undercapitalized: tangible equity <= 2.0%
  const tangibleEquity = ratios.tangibleEquityToAssetsPct;
  if (tangibleEquity !== null && tangibleEquity !== undefined && tangibleEquity <= PCA_THRESHOLDS.critically_undercapitalized_tangible_equity_pct) {
    return {
      category: "critically_undercapitalized",
      label: CATEGORY_LABELS.critically_undercapitalized,
      ratios_used,
      binding_constraint: "tangibleEquityToAssets",
      dataGaps,
    };
  }

  // CBLR banks report only the leverage ratio, which stands in for all four.
  if (
    ratios.usesCblr &&
    ratios.tier1LeveragePct !== null &&
    ratios.tier1LeveragePct > cblrFloorPct(ratios.repdte)
  ) {
    return {
      category: "well_capitalized",
      label: CATEGORY_LABELS.well_capitalized,
      ratios_used,
      dataGaps,
    };
  }

  // 2. Significantly undercapitalized: any ratio below sig-undercap thresholds
  const sigThresholds = thresholds.significantly_undercapitalized;
  for (const entry of available) {
    if (entry.value! < sigThresholds[entry.key]) {
      return {
        category: "significantly_undercapitalized",
        label: CATEGORY_LABELS.significantly_undercapitalized,
        ratios_used,
        binding_constraint: entry.name,
        dataGaps,
      };
    }
  }

  // 3. Undercapitalized: any ratio below adequately-capitalized thresholds
  const adqThresholds = thresholds.adequately_capitalized;
  for (const entry of available) {
    if (entry.value! < adqThresholds[entry.key]) {
      return {
        category: "undercapitalized",
        label: CATEGORY_LABELS.undercapitalized,
        ratios_used,
        binding_constraint: entry.name,
        dataGaps,
      };
    }
  }

  // 4. Well capitalized: every required ratio must be present and meet well-cap thresholds
  const wellThresholds = thresholds.well_capitalized;
  const allRequiredPresent = available.length === applicable.length;
  const allMeetWellCap = available.every((e) => e.value! >= wellThresholds[e.key]);

  if (allRequiredPresent && allMeetWellCap) {
    return {
      category: "well_capitalized",
      label: CATEGORY_LABELS.well_capitalized,
      ratios_used,
      dataGaps,
    };
  }

  // A CBLR bank at or below the floor owes the risk-based ratios. One ratio is
  // enough to fail (steps 2 and 3), but leverage alone cannot show that the bank
  // is adequately capitalized.
  if (ratios.usesCblr && !allRequiredPresent) {
    return { category: "indeterminate", label: CATEGORY_LABELS.indeterminate, ratios_used, dataGaps };
  }

  // 5. Adequately capitalized: all above adequate but not all meeting well-cap
  // Find the binding constraint — the ratio furthest below well-cap threshold
  let bindingConstraint: string | undefined;
  let worstGap = Infinity;
  for (const entry of available) {
    const gap = entry.value! - wellThresholds[entry.key];
    if (gap < worstGap) {
      worstGap = gap;
      bindingConstraint = entry.name;
    }
  }

  return {
    category: "adequately_capitalized",
    label: CATEGORY_LABELS.adequately_capitalized,
    ratios_used,
    binding_constraint: bindingConstraint,
    dataGaps,
  };
}
