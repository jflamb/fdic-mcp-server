import { describe, expect, it } from "vitest";
import { formatHealthSummaryText } from "../src/tools/bankHealth.js";
import {
  compositeScore,
  computeCamelsMetrics,
  scoreComponent,
} from "../src/tools/shared/camelsScoring.js";
import { aggregateFinancialRecords, buildPortfolioPerformance } from "../src/tools/qbpLite.js";
import { buildSubsidiaryRecord } from "../src/tools/shared/holdingCompany.js";
import { deriveMetrics, withoutPlaceholderRatios } from "../src/tools/shared/financialMetrics.js";
import { assessManagementOverlay } from "../src/tools/shared/managementOverlay.js";
import { assembleProxyAssessment } from "../src/tools/shared/publicCamelsProxy.js";
import { computeUbprRatios } from "../src/tools/shared/ubprRatios.js";

const COMPONENTS = ["C", "A", "E", "L", "S"] as const;
const REPDTE = "20260930";

const STRONG_BANK = {
  REPDTE, ASSET: 500000, DEP: 400000, COREDEP: 350000, BRO: 0, SC: 80000, RWAJ: 300000,
  RBC1AAJ: 11, IDT1CER: 15, IDT1RWAJR: 15, RBCRWAJ: 16, EQV: 11,
  ROA: 1.5, ROE: 14, NIMY: 4, EEFFR: 50, LNLSDEPR: 70, CHBALR: 10,
  NCLNLSR: 0.2, NTLNLSR: 0.05, NPERFV: 0.1, LNRESNCR: 250,
};
// Reports everything except capital.
const NO_CAPITAL = {
  ...STRONG_BANK, RWAJ: null, RBC1AAJ: 0, IDT1CER: 0, IDT1RWAJR: 0, RBCRWAJ: 0, EQV: null,
};
// A foreign bank's U.S. branch also files no income or reserves. BankFind shows 0 for those ratios.
const FOREIGN_BRANCH = {
  ...NO_CAPITAL, NETINC: null, INTINC: null, COREDEP: null, BRO: null,
  ROA: 0, ROAPTX: 0, ROE: null, NIMY: 0, EEFFR: 0, NTLNLSR: 0, NPERFV: 0, LNATRESR: 0, LNRESNCR: 0,
};

const proxy = (rawFinancials: Record<string, unknown>) =>
  assembleProxyAssessment({ rawFinancials, repdte: REPDTE });
const composite = (raw: Record<string, unknown>) => {
  const metrics = computeCamelsMetrics(raw);
  return compositeScore(COMPONENTS.map((c) => scoreComponent(c, metrics)));
};

describe("ratings with missing data", () => {
  it("leaves complete ratings unmarked", () => {
    expect(proxy(STRONG_BANK).overall).toMatchObject({ band: "strong", unrated_components: [] });
    expect(composite(STRONG_BANK)).toMatchObject({ rating: 1, unrated_components: [] });
  });

  it("does not rate capital for a bank that reports none", () => {
    const { overall, component_assessment: c, management_overlay } = proxy(NO_CAPITAL);
    expect(c.capital).toMatchObject({ score: null, label: "Not rated", legacy_rating: null });
    expect(overall.unrated_components).toEqual(["capital"]);
    expect(management_overlay.level).toBe("normal");
    // The score is the weighted average of the other four components.
    const expected =
      (c.asset_quality.score! * 0.25 + c.earnings.score! * 0.2 +
        c.liquidity_funding.score! * 0.15 + c.sensitivity_proxy.score! * 0.1) / 0.7;
    expect(overall.score).toBeCloseTo(expected, 2);
  });

  it("never calls a partially rated bank strong", () => {
    const { overall } = proxy(NO_CAPITAL);
    expect(overall.score).toBeGreaterThanOrEqual(3.25);
    expect(overall.band).toBe("satisfactory");
    expect(composite(NO_CAPITAL)).toMatchObject({
      rating: 2, label: "Satisfactory", unrated_components: ["C"],
    });
  });

  it("does not read a foreign branch's placeholder zeros as results", () => {
    const { overall, component_assessment: c, risk_signals } = proxy(FOREIGN_BRANCH);
    expect(overall.unrated_components).toEqual(["capital", "earnings"]);
    expect(c.earnings).toMatchObject({ score: null, label: "Not rated", flags: [] });
    expect(c.asset_quality.key_metrics.noncurrent_loans_ratio.value).toBe(0.2);
    expect(risk_signals).toEqual([]);
    expect(composite(FOREIGN_BRANCH).unrated_components).toEqual(["C", "E"]);
    // A bank that files income keeps a real 0.
    expect(proxy({ ...STRONG_BANK, NETINC: 0, INTINC: 9000, ROA: 0 }).component_assessment.earnings.score)
      .not.toBeNull();
  });

  it("leaves a foreign branch's placeholder zeros out of the UBPR and peer group ratios", () => {
    expect(computeUbprRatios(FOREIGN_BRANCH).summary).toEqual({
      roa: null, roe: null, nim: null, efficiency_ratio: null, pretax_roa: null,
    });
    expect(deriveMetrics({ ...FOREIGN_BRANCH, EQTOT: 0 })).toMatchObject({ roa: null, equity_ratio: null });
    expect(computeUbprRatios({ ...STRONG_BANK, NETINC: 0, ROA: 0 }).summary.roa).toBe(0);
  });

  it("does not rate a foreign branch's loan-to-deposit ratio when it has no deposits", () => {
    const loanToDeposit = (raw: Record<string, unknown>) => withoutPlaceholderRatios(raw).LNLSDEPR;
    expect(loanToDeposit({ ...FOREIGN_BRANCH, DEP: 0, LNLSDEPR: 0 })).toBeNull();
    expect(loanToDeposit({ ...FOREIGN_BRANCH, DEP: 100, LNLSDEPR: 0 })).toBe(0);
    // A trust company with no loans and no deposits keeps its 0.
    expect(loanToDeposit({ ...STRONG_BANK, DEP: 0, LNLSDEPR: 0 })).toBe(0);
  });

  it("lists no trend for a figure the bank never reported", () => {
    const trends = assembleProxyAssessment({
      rawFinancials: FOREIGN_BRANCH,
      priorQuarters: [{ ...FOREIGN_BRANCH, REPDTE: "20240930" }],
      repdte: "20241231",
    }).trend_insights.map((t) => t.metric);
    expect(trends).toContain("noncurrent_loans");
    expect(trends).not.toContain("roa");
  });

  it("leaves a foreign branch's placeholder zeros out of group averages", () => {
    const bank = { ASSET: 100, ERNAST: 100, NETINC: 2, ROA: 2, NIMY: 4 };
    const branch = { ASSET: 100, ERNAST: 100, NETINC: null, ROA: 0, NIMY: 0 };
    expect(aggregateFinancialRecords([bank, branch])).toMatchObject({
      total_assets: 200, roa_pct: 2, net_interest_margin_pct: 4,
    });
    const portfolio = (records: Record<string, unknown>[]) =>
      buildPortfolioPerformance(records).find((p) => p.id === "commercial_industrial" || p.label.startsWith("Commercial"));
    expect(portfolio([
      { ...bank, LNCI: 50, NTCIR: 2, P3CIR: 1 }, { ...branch, LNCI: 50, NTCIR: 0, P3CIR: 0 },
    ])).toMatchObject({ balance: 100, net_chargeoff_rate_pct: 2, noncurrent_rate_pct: 1 });
    expect(buildSubsidiaryRecord({}, branch).roa).toBeNull();
    expect(buildSubsidiaryRecord({}, bank).roa).toBe(2);
  });

  it("does not rate capital from leverage alone when the capital category is unknown", () => {
    const cblrBelowFloor = {
      ...STRONG_BANK, CBLRIND: 1, RWAJ: 0, RBC1AAJ: 7, IDT1CER: 0, IDT1RWAJR: 0, RBCRWAJ: 0,
    };
    const { overall, component_assessment: c } = proxy(cblrBelowFloor);
    expect(overall).toMatchObject({ band: "satisfactory", unrated_components: ["capital"] });
    expect(c.capital).toMatchObject({ score: null, legacy_rating: null, legacy_label: "Not rated" });
    expect(c.capital.key_metrics.tier1_leverage.value).toBe(7);
    expect(composite(cblrBelowFloor)).toMatchObject({ rating: 2, unrated_components: ["C"] });
  });

  it("lowers a partial rating only once when management concern is elevated", () => {
    const worsening = ["20260630", "20260331", "20251231", "20250930"].map((date, i) => ({
      ...NO_CAPITAL, REPDTE: date, ROA: 1.7 + i * 0.3, NIMY: 4.2 + i * 0.3, EEFFR: 48 - i * 3,
    }));
    const { overall, management_overlay } = assembleProxyAssessment({
      rawFinancials: NO_CAPITAL, priorQuarters: worsening, repdte: REPDTE,
    });
    expect(management_overlay.caps_band).toBe(true);
    expect(overall.score).toBeGreaterThanOrEqual(3.25);
    expect(overall.band).toBe("satisfactory");
  });

  it("rounds a partial average up at the midpoint", () => {
    const rated = (component: "C" | "L", rating: 1 | 5) => ({
      component, rating, label: "", metrics: [], flags: [],
    });
    const unrated = { component: "A" as const, rating: null, label: "", metrics: [], flags: [] };
    // (5 * 0.25 + 1 * 0.15) / 0.40 = 3.5
    expect(compositeScore([rated("C", 5), rated("L", 1), unrated]).rating).toBe(4);
  });

  it("still reports weakness in a partially rated bank", () => {
    const weak = {
      ...NO_CAPITAL, ROA: -2, ROE: -15, NIMY: 1, EEFFR: 120,
      NCLNLSR: 8, NTLNLSR: 3, NPERFV: 6, LNRESNCR: 20,
      LNLSDEPR: 120, CHBALR: 0.5, COREDEP: 100000, BRO: 200000,
    };
    expect(["weak", "high_risk"]).toContain(proxy(weak).overall.band);
    expect(composite(weak).rating).toBeGreaterThanOrEqual(4);
  });

  it("gives no rating when nothing was reported", () => {
    expect(proxy({ REPDTE }).overall).toMatchObject({ score: null, band: "not_rated" });
    expect(composite({ REPDTE })).toMatchObject({ rating: null, label: "Not rated" });
  });

  it("does not count an unrated component as weak", () => {
    const overlay = (C: number | null) =>
      assessManagementOverlay({ component_ratings: { C, A: 1, E: 3, L: 1, S: 1 }, trends: [] });
    expect(overlay(3).level).toBe("watch");
    expect(overlay(null).level).toBe("normal");
  });

  it("marks unreported metrics as unrated and says so in the text", () => {
    const metrics = computeCamelsMetrics(NO_CAPITAL);
    const components = COMPONENTS.map((c) => scoreComponent(c, metrics));
    for (const m of components.flatMap((c) => c.metrics)) {
      expect(m.rating === null).toBe(m.value === null);
      expect(m.rating_label === "Not rated").toBe(m.value === null);
    }
    const { overall } = proxy(NO_CAPITAL);
    const text = formatHealthSummaryText({
      institution: {
        cert: 1, name: "Branch", city: "New York", state: "NY", charter_class: "OI",
        total_assets: 1, report_date: REPDTE, data_staleness: "current",
      },
      composite: compositeScore(components), components, trends: [], outliers: [], risk_signals: [],
      proxy_band: overall.band, proxy_score: overall.score,
      proxy_unrated_components: overall.unrated_components,
    });
    expect(text).toContain("Composite Rating: 2 - Satisfactory (partial)");
    expect(text).toContain("/4.0, partial: not enough data to rate capital)");
    expect(text).toContain("Capital Adequacy (C): Not rated");
  });
});
