import { asNumber } from "./queryUtils.js";
import {
  CAPITAL_RATIO_FIELDS,
  cet1MeasureExists,
  extractCapitalRatios,
  qualifiesUnderCblr,
  type CapitalRatioValue,
} from "./capitalRatios.js";
import { brokeredDepositShare, withoutPlaceholderRatios } from "./financialMetrics.js";
import { reserveCoverage, type CamelsMetrics } from "./camelsScoring.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface CanonicalMetrics {
  // Amounts
  totalAssets: number | null;
  totalDeposits: number | null;
  domesticDeposits: number | null;
  equityCapital: number | null;
  netIncome: number | null;
  // Capital
  tier1LeveragePct: number | null;
  cet1RatioPct: number | null;
  tier1RiskBasedPct: number | null;
  totalRiskBasedPct: number | null;
  equityCapitalRatioPct: number | null;
  // Earnings
  roaPct: number | null;
  roePct: number | null;
  netInterestMarginPct: number | null;
  efficiencyRatioPct: number | null;
  pretaxRoaPct: number | null;
  // Liquidity
  loanToDepositPct: number | null;
  domesticDepositsToAssetsPct: number | null;
  coreDepositsToAssetsPct: number | null;
  coreDepositsToDepositsPct: number | null;
  brokeredDepositsSharePct: number | null;
  cashAndDueToAssetsPct: number | null;
  // Asset Quality
  noncurrentLoansPct: number | null;
  netChargeOffsPct: number | null;
  reserveCoveragePct: number | null;
  noncurrentAssetsPct: number | null;
  provisionToLoansPct: number | null;
  // Sensitivity
  securitiesToAssetsPct: number | null;
  longTermAssetsPct: number | null;
  volatileLiabilitiesToAssetsPct: number | null;
  borrowedFundsToAssetsPct: number | null;
}

export interface MetricProvenanceEntry {
  source: "direct" | "derived";
  fdicField?: string;
  formula?: string;
}

export type MetricProvenance = Partial<
  Record<keyof CanonicalMetrics, MetricProvenanceEntry>
>;

export interface DataGap {
  metric: string;
  reason: string;
}

export interface MetricExtractionResult {
  metrics: CanonicalMetrics;
  provenance: MetricProvenance;
  dataGaps: DataGap[];
}

// ---------------------------------------------------------------------------
// Canonical FDIC fields
// ---------------------------------------------------------------------------

export const CANONICAL_FIELDS = [
  "CERT",
  "REPDTE",
  "ASSET",
  "DEP",
  "DEPDOM",
  "EQTOT",
  "EQV",
  "NETINC",
  ...CAPITAL_RATIO_FIELDS,
  "ROA",
  "ROAPTX",
  "ROE",
  "NIMY",
  "EEFFR",
  "INTINC",
  "EINTEXP",
  "NONII",
  "NONIX",
  "LNLSDEPR",
  "DEPDASTR",
  "COREDEP",
  "BRO",
  "CHBALR",
  "NCLNLSR",
  "NTLNLSR",
  "NPERFV",
  "LNRESNCR",
  "LNATRESR",
  "ELNATRY",
  "SC",
  "ASSTLT",
  "VOLIAB",
  "OTHBRF",
].join(",");

// ---------------------------------------------------------------------------
// Field alias table
// ---------------------------------------------------------------------------
// Maps primary FDIC field names to known alternates. When the primary field
// is missing from a record, the extractor tries aliases in order.

export const FIELD_ALIASES: Record<string, string[]> = {
  ROA: ["ROAQ"],              // Return on assets (quarterly variant)
  NIMY: ["NIM"],              // Net interest margin
  EEFFR: ["EFFICR"],          // Efficiency ratio
  NCLNLSR: ["P3ASSET"],       // Noncurrent loans ratio
  NTLNLSR: ["NTRATIO"],       // Net charge-off ratio
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function safeDivPct(
  num: number | null,
  den: number | null,
): number | null {
  if (num === null || den === null || den === 0) return null;
  return (num / den) * 100;
}

// ---------------------------------------------------------------------------
// Metric extraction
// ---------------------------------------------------------------------------

export function extractCanonicalMetrics(
  rawFinancials: Record<string, unknown>,
): MetricExtractionResult {
  const raw = withoutPlaceholderRatios(rawFinancials);
  const provenance: MetricProvenance = {};
  const dataGaps: DataGap[] = [];

  // Helper: read a direct FDIC field, trying aliases if primary is missing
  function direct(
    metric: keyof CanonicalMetrics,
    fdicField: string,
  ): number | null {
    const v = asNumber(raw[fdicField]);
    if (v !== null) {
      provenance[metric] = { source: "direct", fdicField };
      return v;
    }
    // Try aliases
    const aliases = FIELD_ALIASES[fdicField];
    if (aliases) {
      for (const alias of aliases) {
        const av = asNumber(raw[alias]);
        if (av !== null) {
          provenance[metric] = { source: "direct", fdicField: alias };
          return av;
        }
      }
    }
    return null;
  }

  // Helper: try direct first, fall back to derivation
  function directOrDerived(
    metric: keyof CanonicalMetrics,
    fdicField: string | null,
    deriveFn: () => number | null,
    formula: string,
  ): number | null {
    if (fdicField !== null) {
      const v = asNumber(raw[fdicField]);
      if (v !== null) {
        provenance[metric] = { source: "direct", fdicField };
        return v;
      }
    }
    const derived = deriveFn();
    if (derived !== null) {
      provenance[metric] = { source: "derived", formula };
      return derived;
    }
    return null;
  }

  function capitalRatio(
    metric: keyof CanonicalMetrics,
    ratio: CapitalRatioValue,
  ): number | null {
    if (ratio.value !== null) {
      provenance[metric] = ratio.formula
        ? { source: "derived", formula: ratio.formula }
        : { source: "direct", fdicField: ratio.fdicField };
    }
    return ratio.value;
  }

  // Helper: derived-only metric
  function derived(
    metric: keyof CanonicalMetrics,
    deriveFn: () => number | null,
    formula: string,
  ): number | null {
    const v = deriveFn();
    if (v !== null) {
      provenance[metric] = { source: "derived", formula };
    }
    return v;
  }

  // Read raw amount fields for use in derivations
  const asset = asNumber(raw.ASSET);
  const depdom = asNumber(raw.DEPDOM);
  const dep = asNumber(raw.DEP);
  const coredep = asNumber(raw.COREDEP);
  const sc = asNumber(raw.SC);
  const asstlt = asNumber(raw.ASSTLT);
  const voliab = asNumber(raw.VOLIAB);
  const othbrf = asNumber(raw.OTHBRF);

  const capital = extractCapitalRatios(raw);

  const metrics: CanonicalMetrics = {
    // Amounts
    totalAssets: direct("totalAssets", "ASSET"),
    totalDeposits: direct("totalDeposits", "DEP"),
    domesticDeposits: direct("domesticDeposits", "DEPDOM"),
    equityCapital: direct("equityCapital", "EQTOT"),
    netIncome: direct("netIncome", "NETINC"),

    // Capital
    tier1LeveragePct: capitalRatio("tier1LeveragePct", capital.leverage),
    cet1RatioPct: capitalRatio("cet1RatioPct", capital.cet1),
    tier1RiskBasedPct: capitalRatio("tier1RiskBasedPct", capital.tier1RiskBased),
    totalRiskBasedPct: capitalRatio("totalRiskBasedPct", capital.totalRiskBased),
    equityCapitalRatioPct: capitalRatio("equityCapitalRatioPct", capital.equityToAssets),

    // Earnings
    roaPct: direct("roaPct", "ROA"),
    roePct: direct("roePct", "ROE"),
    netInterestMarginPct: direct("netInterestMarginPct", "NIMY"),
    efficiencyRatioPct: direct("efficiencyRatioPct", "EEFFR"),
    pretaxRoaPct: direct("pretaxRoaPct", "ROAPTX"),

    // Liquidity
    loanToDepositPct: direct("loanToDepositPct", "LNLSDEPR"),
    domesticDepositsToAssetsPct: directOrDerived(
      "domesticDepositsToAssetsPct",
      "DEPDASTR",
      () => safeDivPct(depdom, asset),
      "DEPDOM / ASSET * 100",
    ),
    coreDepositsToAssetsPct: derived(
      "coreDepositsToAssetsPct",
      () => safeDivPct(coredep, asset),
      "COREDEP / ASSET * 100",
    ),
    coreDepositsToDepositsPct: derived(
      "coreDepositsToDepositsPct",
      () => safeDivPct(coredep, dep),
      "COREDEP / DEP * 100",
    ),
    brokeredDepositsSharePct: derived(
      "brokeredDepositsSharePct",
      () => brokeredDepositShare(raw),
      "BRO / DEP * 100",
    ),
    cashAndDueToAssetsPct: direct("cashAndDueToAssetsPct", "CHBALR"),

    // Asset Quality
    noncurrentLoansPct: direct("noncurrentLoansPct", "NCLNLSR"),
    netChargeOffsPct: direct("netChargeOffsPct", "NTLNLSR"),
    reserveCoveragePct:
      reserveCoverage(raw) === null ? null : direct("reserveCoveragePct", "LNRESNCR"),
    noncurrentAssetsPct: direct("noncurrentAssetsPct", "NPERFV"),
    provisionToLoansPct: direct("provisionToLoansPct", "ELNATRY"),

    // Sensitivity
    securitiesToAssetsPct: derived(
      "securitiesToAssetsPct",
      () => safeDivPct(sc, asset),
      "SC / ASSET * 100",
    ),
    longTermAssetsPct: derived(
      "longTermAssetsPct",
      () => safeDivPct(asstlt, asset),
      "ASSTLT / ASSET * 100",
    ),
    volatileLiabilitiesToAssetsPct: derived(
      "volatileLiabilitiesToAssetsPct",
      () => safeDivPct(voliab, asset),
      "VOLIAB / ASSET * 100",
    ),
    borrowedFundsToAssetsPct: derived(
      "borrowedFundsToAssetsPct",
      () => safeDivPct(othbrf, asset),
      "OTHBRF / ASSET * 100",
    ),
  };

  // Record data gaps for any metric that ended up null
  const repdte = raw.REPDTE === undefined || raw.REPDTE === null ? undefined : String(raw.REPDTE);
  const notApplicable = new Set<string>();
  // Qualifying CBLR banks are not required to report these, so they are not gaps.
  if (capital.usesCblr && qualifiesUnderCblr(capital.leverage.value, repdte)) {
    for (const key of ["cet1RatioPct", "tier1RiskBasedPct", "totalRiskBasedPct"]) {
      notApplicable.add(key);
    }
  }
  if (!cet1MeasureExists(repdte)) notApplicable.add("cet1RatioPct");
  // No noncurrent loans for reserves to cover.
  if (raw.NCLNLSR === 0) notApplicable.add("reserveCoveragePct");
  // No deposits for these to be a share of.
  if (dep === 0) notApplicable.add("brokeredDepositsSharePct").add("loanToDepositPct");
  // None of something is a 0% share, even if the total is missing.
  for (const [field, key] of [
    ["BRO", "brokeredDepositsSharePct"],
    ["ASSTLT", "longTermAssetsPct"],
    ["VOLIAB", "volatileLiabilitiesToAssetsPct"],
    ["OTHBRF", "borrowedFundsToAssetsPct"],
  ]) {
    if (raw[field] === 0) notApplicable.add(key);
  }
  for (const [key, value] of Object.entries(metrics)) {
    if (notApplicable.has(key)) continue;
    if (value === null && !provenance[key as keyof CanonicalMetrics]) {
      dataGaps.push({
        metric: key,
        reason: "Required FDIC field(s) missing or non-numeric in source data",
      });
    }
  }

  return { metrics, provenance, dataGaps };
}

// ---------------------------------------------------------------------------
// Legacy bridge
// ---------------------------------------------------------------------------

export function toLegacyCamelsMetrics(
  cm: CanonicalMetrics,
  nim4qChange: number | null,
  capitalIndeterminate: boolean,
): CamelsMetrics {
  return {
    capital_indeterminate: capitalIndeterminate,
    equity_ratio: cm.equityCapitalRatioPct,
    tier1_leverage: cm.tier1LeveragePct,
    tier1_rbc: cm.tier1RiskBasedPct,
    noncurrent_assets_ratio: cm.noncurrentAssetsPct,
    noncurrent_loans_ratio: cm.noncurrentLoansPct,
    net_chargeoff_ratio: cm.netChargeOffsPct,
    reserve_to_loans: null, // LNATRESR not in canonical — compat stub
    reserve_coverage: cm.reserveCoveragePct,
    provision_ratio: cm.provisionToLoansPct,
    roa: cm.roaPct,
    roe: cm.roePct,
    nim: cm.netInterestMarginPct,
    efficiency_ratio: cm.efficiencyRatioPct,
    pretax_roa: cm.pretaxRoaPct,
    noninterest_income_share: null, // derived in legacy, not canonical
    loan_to_deposit: cm.loanToDepositPct,
    deposits_to_assets: cm.domesticDepositsToAssetsPct,
    core_deposit_ratio: cm.coreDepositsToDepositsPct,
    brokered_deposit_ratio: cm.brokeredDepositsSharePct,
    cash_ratio: cm.cashAndDueToAssetsPct,
    securities_to_assets: cm.securitiesToAssetsPct,
    nim_4q_change: nim4qChange,
  };
}
