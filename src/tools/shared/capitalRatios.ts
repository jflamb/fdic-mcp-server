import { asNumber } from "./queryUtils.js";

// BankFind capital fields, verified against live data:
//   RBC1AAJ   leverage ratio (PCA)
//   IDT1CER   common equity tier 1 ratio (not leverage; 0 for some trust banks)
//   RBCT1CER  common equity tier 1 ratio, which those trust banks do have
//   RBCT1C    common equity tier 1 capital in $ thousands
//   IDT1RWAJR tier 1 risk-based ratio (0 for some trust banks)
//   RBC1RWAJ  tier 1 risk-based ratio (PCA), which those trust banks do have
//   RBCRWAJ   total risk-based ratio
//   RWAJ      risk-weighted assets in $ thousands (0 for CBLR banks)
// RBCT1J, despite appearances, is a dollar amount and not a ratio.
export const CAPITAL_RATIO_FIELDS = [
  "RBC1AAJ",
  "IDT1CER",
  "RBCT1CER",
  "RBCT1C",
  "IDT1RWAJR",
  "RBC1RWAJ",
  "RBCRWAJ",
  "RWAJ",
  "CBLRIND",
] as const;

/**
 * BankFind returns exactly 0 for a capital ratio the bank did not report. A 0
 * is real only when the bank also reports risk-weighted assets (RWAJ), which
 * means it has exhausted its capital.
 */
export function reportedRatio(
  value: unknown,
  riskWeightedAssets?: unknown,
): number | null {
  const n = asNumber(value);
  if (n === null || !Number.isFinite(n)) return null;
  return n !== 0 || (asNumber(riskWeightedAssets) ?? 0) > 0 ? n : null;
}

/**
 * CET1 became a PCA measure, with today's thresholds, on January 1, 2015.
 * A few dozen large banks already reported it in 2014.
 */
export function cet1MeasureExists(repdte: unknown): boolean {
  return repdte === undefined || repdte === null || String(repdte) >= "20150101";
}

/**
 * 12 CFR 324.12: a bank that elected the community bank leverage ratio (CBLR)
 * counts as well capitalized while its leverage ratio is above the grace-period
 * floor. Public data does not show how long a bank has been in its grace period,
 * so the time limit is not applied.
 */
export function qualifiesUnderCblr(
  leveragePct: number | null,
  repdte?: string,
): boolean {
  if (leveragePct === null) return false;
  if (repdte === undefined || repdte >= "20260701") return leveragePct > 7;
  if (repdte >= "20220101") return leveragePct > 8;
  if (repdte >= "20210101") return leveragePct > 7.5;
  if (repdte >= "20200401") return leveragePct >= 7; // the temporary 2020 rule included 7%
  return leveragePct > 8;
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

/** First nonzero field, else a 0 if it is real for this bank. */
function firstReported(
  raw: Record<string, unknown>,
  fields: string[],
  riskWeightedAssets?: unknown,
): CapitalRatioValue {
  for (const rwa of [undefined, riskWeightedAssets]) {
    for (const fdicField of fields) {
      const value = reportedRatio(raw[fdicField], rwa);
      if (value !== null) return { value, fdicField };
    }
  }
  return { value: null };
}

export function extractCapitalRatios(
  raw: Record<string, unknown>,
): CapitalRatios {
  let cet1 = firstReported(raw, ["IDT1CER", "RBCT1CER"]);
  const cet1Amount = asNumber(raw.RBCT1C);
  const riskWeightedAssets = asNumber(raw.RWAJ);
  if (
    cet1.value === null &&
    cet1MeasureExists(raw.REPDTE) &&
    cet1Amount !== null &&
    riskWeightedAssets !== null &&
    riskWeightedAssets > 0
  ) {
    // With risk-weighted assets reported, an amount of 0 is a real 0. Before
    // 2015 it only means the bank did not report CET1 yet.
    cet1 = {
      value: (cet1Amount / riskWeightedAssets) * 100,
      formula: "RBCT1C / RWAJ * 100",
    };
  }

  let equityToAssets = firstReported(raw, ["EQV"]);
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
    leverage: firstReported(raw, ["RBC1AAJ"], raw.RWAJ),
    cet1,
    tier1RiskBased: firstReported(raw, ["IDT1RWAJR", "RBC1RWAJ"], raw.RWAJ),
    totalRiskBased: firstReported(raw, ["RBCRWAJ"], raw.RWAJ),
    equityToAssets,
    usesCblr: asNumber(raw.CBLRIND) === 1,
  };
}
