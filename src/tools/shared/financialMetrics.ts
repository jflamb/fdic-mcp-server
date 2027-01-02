import { reportedRatio } from "./capitalRatios.js";
import { asNumber } from "./queryUtils.js";

type RawFinancials = Record<string, unknown>;

export interface DerivedMetrics {
  asset: number | null;
  dep: number | null;
  roa: number | null;
  roe: number | null;
  netnim: number | null;
  equity_ratio: number | null;
  efficiency_ratio: number | null;
  loan_to_deposit: number | null;
  deposits_to_assets: number | null;
  noninterest_income_share: number | null;
}

function safeRatio(
  numerator: number | null,
  denominator: number | null,
): number | null {
  if (numerator === null || denominator === null || denominator === 0) {
    return null;
  }
  return numerator / denominator;
}

function safeRatioPositiveDenom(
  numerator: number | null,
  denominator: number | null,
): number | null {
  if (numerator === null || denominator === null || denominator <= 0) {
    return null;
  }
  return numerator / denominator;
}

const PLACEHOLDER_RATIOS = [
  "ROA", "ROAPTX", "NIMY", "EEFFR", "NTLNLSR", "NPERFV", "LNATRESR", "LNRESNCR",
  "NTRER", "NTCIR", "NTCONR", "NTCRCDR", "NTAGR",
  "P3RER", "P3CIR", "P3CONR", "P3CRCDR", "P3AGR",
];

/**
 * U.S. branches of foreign banks do not report income, loan loss reserves, or past-due loans by type.
 * BankFind leaves their amounts empty but returns 0 for the ratios built on them.
 * It also returns 0 for loans to deposits when one of them has no deposits.
 * This removes those zeros so that they are not read as results.
 */
export function withoutPlaceholderRatios(raw: RawFinancials): RawFinancials {
  if (raw.NETINC !== null) return raw;
  return {
    ...raw,
    ...Object.fromEntries(PLACEHOLDER_RATIOS.map((field) => [field, null])),
    ...(asNumber(raw.DEP) === 0 && { LNLSDEPR: null }),
  };
}

/**
 * Brokered deposits as a percentage of total deposits. BankFind's BROR field is
 * not this: it is brokered deposits divided by assets.
 * Rounded to two decimals so a threshold message never contradicts its figure.
 */
export function brokeredDepositShare(raw: RawFinancials): number | null {
  const ratio = safeRatioPositiveDenom(asNumber(raw.BRO), asNumber(raw.DEP));
  return ratio === null ? null : Math.round(ratio * 10_000) / 100;
}

export function deriveMetrics(rawFinancials: RawFinancials): DerivedMetrics {
  const raw = withoutPlaceholderRatios(rawFinancials);
  const asset = asNumber(raw.ASSET);
  const dep = asNumber(raw.DEP);
  const eqtot = asNumber(raw.EQTOT);
  const lnlsnet = asNumber(raw.LNLSNET);
  const intinc = asNumber(raw.INTINC);
  const eintexp = asNumber(raw.EINTEXP);
  const nonii = asNumber(raw.NONII);
  const nonix = asNumber(raw.NONIX);

  const netInterestIncome =
    intinc !== null && eintexp !== null ? intinc - eintexp : null;
  const revenueDenominator =
    netInterestIncome !== null && nonii !== null
      ? netInterestIncome + nonii
      : null;

  const equityRatioRaw = reportedRatio(safeRatio(eqtot, asset));
  const efficiencyRatioRaw = safeRatioPositiveDenom(nonix, revenueDenominator);

  return {
    asset,
    dep,
    roa: asNumber(raw.ROA),
    roe: asNumber(raw.ROE),
    netnim: asNumber(raw.NETNIM),
    equity_ratio: equityRatioRaw !== null ? equityRatioRaw * 100 : null,
    efficiency_ratio:
      efficiencyRatioRaw !== null ? efficiencyRatioRaw * 100 : null,
    loan_to_deposit: safeRatio(lnlsnet, dep),
    deposits_to_assets: safeRatio(dep, asset),
    noninterest_income_share: safeRatioPositiveDenom(nonii, revenueDenominator),
  };
}

export function computeMedian(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}
