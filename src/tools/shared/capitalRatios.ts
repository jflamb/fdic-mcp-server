import { asNumber } from "./queryUtils.js";

// BankFind capital fields, verified against live data:
//   RBC1AAJ   leverage ratio (PCA)
//   IDT1CER   common equity tier 1 ratio (not leverage)
//   IDT1RWAJR tier 1 risk-based ratio
//   RBCRWAJ   total risk-based ratio
//   RBCT1J    tier 1 capital in $ thousands (not a ratio)
export const CAPITAL_RATIO_FIELDS = [
  "RBC1AAJ",
  "IDT1CER",
  "RBCT1CER",
  "IDT1RWAJR",
  "RBCRWAJ",
  "RBCT1J",
  "RWAJ",
  "CBLRIND",
] as const;

/**
 * BankFind returns exactly 0 for a capital ratio the bank did not report.
 * Banks that have exhausted their capital show small or negative values.
 */
export function reportedRatio(value: unknown): number | null {
  const n = asNumber(value);
  return n === null || n === 0 || !Number.isFinite(n) ? null : n;
}

export interface CapitalRatioValue {
  value: number | null;
  fdicField?: string;
  formula?: string;
}

export interface CapitalRatios {
  leverage: CapitalRatioValue;
  cet1: CapitalRatioValue;
  tier1RiskBased: CapitalRatioValue;
  totalRiskBased: CapitalRatioValue;
  equityToAssets: CapitalRatioValue;
  /** Bank elected the community bank leverage ratio (CBLR) framework. */
  usesCblr: boolean;
}

function firstReported(
  raw: Record<string, unknown>,
  ...fields: string[]
): CapitalRatioValue {
  for (const fdicField of fields) {
    const value = reportedRatio(raw[fdicField]);
    if (value !== null) return { value, fdicField };
  }
  return { value: null };
}

export function extractCapitalRatios(
  raw: Record<string, unknown>,
): CapitalRatios {
  let tier1RiskBased = firstReported(raw, "IDT1RWAJR");
  if (tier1RiskBased.value === null) {
    // Some trust banks have the amounts but a 0 in the ratio field.
    const tier1 = asNumber(raw.RBCT1J);
    const riskWeightedAssets = asNumber(raw.RWAJ);
    if (tier1 !== null && riskWeightedAssets !== null && riskWeightedAssets > 0) {
      tier1RiskBased = {
        value: (tier1 / riskWeightedAssets) * 100,
        formula: "RBCT1J / RWAJ * 100",
      };
    }
  }

  let equityToAssets = firstReported(raw, "EQV");
  if (equityToAssets.value === null) {
    // Insured branches of foreign banks have no equity of their own (0 in EQTOT).
    const equity = reportedRatio(raw.EQTOT);
    const assets = asNumber(raw.ASSET);
    if (equity !== null && assets !== null && assets > 0) {
      equityToAssets = {
        value: (equity / assets) * 100,
        formula: "EQTOT / ASSET * 100",
      };
    }
  }

  return {
    leverage: firstReported(raw, "RBC1AAJ"),
    cet1: firstReported(raw, "IDT1CER", "RBCT1CER"),
    tier1RiskBased,
    totalRiskBased: firstReported(raw, "RBCRWAJ"),
    equityToAssets,
    usesCblr: asNumber(raw.CBLRIND) === 1,
  };
}
