import { describe, expect, it } from "vitest";
import { computeCamelsMetrics, scoreComponent } from "../src/tools/shared/camelsScoring.js";
import { extractCapitalRatios } from "../src/tools/shared/capitalRatios.js";
import { extractCanonicalMetrics } from "../src/tools/shared/metricNormalization.js";
import { assembleProxyAssessment } from "../src/tools/shared/publicCamelsProxy.js";
import { aggregateFinancialRecords } from "../src/tools/qbpLite.js";
import { computeUbprRatios } from "../src/tools/shared/ubprRatios.js";

// Capital fields as BankFind returned them for the dates shown.
const JPMORGAN = {
  CERT: 628, REPDTE: "20260930", CBLRIND: 0, RBC1AAJ: 7.240808284226899,
  IDT1CER: 14.18537816629287, RBCT1C: 296411000, IDT1RWAJR: 14.185521737666734,
  RBCRWAJ: 15.367640572951528, RBCT1J: 296414000, RWAJ: 2089553035, EQV: 7.942809795644214,
};
const CBLR_BANK = {
  CERT: 58396, REPDTE: "20260930", CBLRIND: 1, RBC1AAJ: 10.2018486809853,
  IDT1CER: 0, RBCT1C: 57436, IDT1RWAJR: 0, RBC1RWAJ: null, RBCRWAJ: 0, RBCT1J: 57436, RWAJ: 0,
  EQV: 9.53916125285616,
};
const TRUST_BANK = {
  CERT: 90544, REPDTE: "20260930", CBLRIND: 0, RBC1AAJ: 13.836788142605316,
  IDT1CER: 0, RBCT1C: 811553, IDT1RWAJR: 0, RBC1RWAJ: 80.07709962824288, RBCRWAJ: 80.07709962824288,
  RBCT1J: 961553, RWAJ: 1200784, EQV: 17.982913539481302,
};
const WEAK_BANK = {
  CERT: 25054, REPDTE: "20260930", CBLRIND: 0, RBC1AAJ: 2.2635012399500862,
  IDT1CER: 4.307960557960558, IDT1RWAJR: 4.307960557960558,
  RBCRWAJ: 5.5645743145743145, RBCT1J: 1433, RWAJ: 33264, EQV: 1.9978199937714107,
};
const INSOLVENT_BANK = {
  CERT: 27573, REPDTE: "20100930", RBC1AAJ: -1.594415778438979, IDT1CER: 0,
  IDT1RWAJR: -2.3835888966047936, RBCRWAJ: -2.3835888966047936, RBCT1J: -1270,
  RWAJ: 53281, EQV: -1.7626687589621493,
};
const FOREIGN_BRANCH = {
  CERT: 33648, REPDTE: "20260930", RBC1AAJ: 0, IDT1CER: 0, IDT1RWAJR: 0, RBCRWAJ: 0,
  EQV: 0, EQTOT: 0, ASSET: 100000, RBCT1J: null, RWAJ: null,
};

const assess = (raw: Record<string, unknown>) =>
  assembleProxyAssessment({ rawFinancials: raw, repdte: String(raw.REPDTE) });

// Rock River Bank shortly before it failed: every ratio really was 0.
const ZERO_CAPITAL_BANK = {
  CERT: 15302, REPDTE: "20090630", ASSET: 74808, RBC1AAJ: 0, IDT1CER: 0, RBCT1CER: null,
  IDT1RWAJR: 0, RBC1RWAJ: 0, RBCRWAJ: 0, RWAJ: 78166,
};

describe("capital ratios", () => {
  it("keeps a real 0% apart from a ratio the bank did not report", () => {
    const result = assess(ZERO_CAPITAL_BANK);
    expect(result.capital_classification.ratios_used).toMatchObject({
      leverage: 0, tier1RiskBased: 0, totalRiskBased: 0, cet1: null,
    });
    expect(result.capital_classification.category).toMatch(/undercapitalized/);
    expect(result.risk_signals.some((s) => s.category === "capital" && s.severity === "critical")).toBe(true);
    expect(computeCamelsMetrics(ZERO_CAPITAL_BANK).tier1_leverage).toBe(0);
    expect(computeUbprRatios(ZERO_CAPITAL_BANK).capital.tier1_leverage).toBe(0);
    expect(assess(FOREIGN_BRANCH).capital_classification.ratios_used.leverage).toBeNull();
  });

  it("reads CET1 from RBCT1CER when IDT1CER is 0", () => {
    const trust = { REPDTE: "20141231", IDT1CER: 0, RBCT1CER: 441.98, RBC1AAJ: 98.9, RWAJ: 1000 };
    expect(assess(trust).capital_classification.ratios_used.cet1).toBe(441.98);
  });

  it("does not rate a metric that was not reported", () => {
    const capital = scoreComponent("C", computeCamelsMetrics(CBLR_BANK));
    const tier1 = capital.metrics.find((m) => m.name === "tier1_rbc");
    expect(tier1).toMatchObject({ value: null, rating_label: "Not rated" });
  });

  it("reads leverage and CET1 from their own fields", () => {
    const { capital_classification: c } = assess(JPMORGAN);
    expect(c.ratios_used.leverage).toBeCloseTo(7.24, 2);
    expect(c.ratios_used.cet1).toBeCloseTo(14.19, 2);
    expect(c.category).toBe("well_capitalized");
    expect(computeCamelsMetrics(JPMORGAN).tier1_leverage).toBeCloseTo(7.24, 2);
    expect(computeUbprRatios(JPMORGAN).capital.tier1_leverage).toBeCloseTo(7.24, 2);
  });

  it("treats a CBLR bank as well capitalized, not as having no capital", () => {
    const result = assess(CBLR_BANK);
    expect(result.capital_classification.category).toBe("well_capitalized");
    expect(result.capital_classification.ratios_used).toMatchObject({
      totalRiskBased: null, tier1RiskBased: null, cet1: null,
    });
    expect(result.capital_classification.dataGaps.join()).toContain("community bank leverage ratio");
    expect(result.risk_signals.filter((s) => s.category === "capital")).toEqual([]);
    expect(scoreComponent("C", computeCamelsMetrics(CBLR_BANK)).flags).toEqual([]);
  });

  it("does not presume a CBLR bank at or below 7% is well capitalized", () => {
    expect(assess({ ...CBLR_BANK, RBC1AAJ: 7.0 }).capital_classification.category)
      .toBe("indeterminate");
    expect(assess({ ...CBLR_BANK, RBC1AAJ: 2.5 }).capital_classification.category)
      .toBe("significantly_undercapitalized");
  });

  it("does not claim capital is above minimums when the category is indeterminate", () => {
    const quarter = (REPDTE: string, RBC1AAJ: number) => ({ ...CBLR_BANK, REPDTE, RBC1AAJ });
    const result = assembleProxyAssessment({
      rawFinancials: quarter("20260930", 7),
      priorQuarters: ["20260630", "20260331", "20251231", "20250930"].map((d) => quarter(d, 10)),
      repdte: "20260930",
    });
    expect(result.capital_classification.category).toBe("indeterminate");
    const erosion = result.risk_signals.find((s) => s.code === "capital_buffer_erosion");
    expect(erosion?.message).toMatch(/^Tier 1 leverage ratio declined 3\.00pp/);
  });

  it("counts risk-based ratios as data gaps only when the bank owes them", () => {
    const capitalGaps = (RBC1AAJ: number) =>
      extractCanonicalMetrics({ ...CBLR_BANK, RBC1AAJ }).dataGaps
        .map((g) => g.metric)
        .filter((m) => ["cet1RatioPct", "tier1RiskBasedPct", "totalRiskBasedPct"].includes(m));
    expect(capitalGaps(10)).toEqual([]);
    expect(assess({ ...CBLR_BANK, RBC1AAJ: 7 }).capital_classification.dataGaps)
      .toContain("totalRiskBased: not available");
    expect(capitalGaps(7)).toEqual(["cet1RatioPct", "tier1RiskBasedPct", "totalRiskBasedPct"]);

    // The caller's report date applies when the record has none.
    const { REPDTE: _omitted, ...undated } = { ...CBLR_BANK, RBC1AAJ: 7.8 };
    const gapsAt = (repdte: string) =>
      assembleProxyAssessment({ rawFinancials: undated, repdte }).data_quality.gaps_count;
    expect(gapsAt("20250630") - gapsAt("20260930")).toBe(3);
  });

  it("uses the CBLR floor in force at the report date", () => {
    const at = (repdte: string, leverage: number) =>
      assess({ ...CBLR_BANK, REPDTE: repdte, RBC1AAJ: leverage }).capital_classification.category;
    expect(at("20260930", 7.8)).toBe("well_capitalized");
    expect(at("20250630", 7.8)).toBe("indeterminate");
    expect(at("20211231", 7.8)).toBe("well_capitalized");
    expect(at("20211231", 7.12)).toBe("indeterminate");
    expect(at("20200630", 7)).toBe("well_capitalized");
    expect(at("20200630", 6.99)).toBe("indeterminate");
  });

  it("reads a CET1 amount of 0 against real risk-weighted assets as 0%", () => {
    const result = assess({
      REPDTE: "20260930", RBC1AAJ: 6, IDT1CER: 0, RBCT1C: 0, RWAJ: 1000,
      IDT1RWAJR: 9, RBCRWAJ: 11, EQV: 6,
    });
    expect(result.capital_classification.category).toBe("significantly_undercapitalized");
    expect(result.capital_classification.binding_constraint).toBe("cet1");
  });

  it("derives the ratios that trust banks leave at 0", () => {
    const ratios = extractCapitalRatios(TRUST_BANK);
    expect(ratios.cet1.value).toBeCloseTo(67.59, 2);
    expect(ratios.tier1RiskBased.value).toBeCloseTo(80.08, 2);
    expect(assess(TRUST_BANK).capital_classification.category).toBe("well_capitalized");
  });

  it("still flags weak and insolvent banks", () => {
    expect(assess(WEAK_BANK).capital_classification.category).toBe("significantly_undercapitalized");
    const insolvent = assess(INSOLVENT_BANK);
    expect(insolvent.capital_classification.category).toBe("significantly_undercapitalized");
    expect(insolvent.key_metrics.tier1LeveragePct).toBeCloseTo(-1.59, 2);
  });

  it("does not rate foreign-bank branches that report no capital", () => {
    const result = assess(FOREIGN_BRANCH);
    expect(result.capital_classification.category).toBe("indeterminate");
    expect(result.key_metrics.equityCapitalRatioPct).toBeNull();
    expect(result.component_assessment.capital.flags).toEqual([]);
  });

  it("applies the pre-2015 measures and thresholds to earlier dates", () => {
    const raw = { RBC1AAJ: 6, IDT1CER: 2.5, IDT1RWAJR: 7, RBCRWAJ: 11, EQV: 6 };
    const before = assess({ ...raw, REPDTE: "20141231" }).capital_classification;
    expect(before.category).toBe("well_capitalized");
    expect(before.ratios_used.cet1).toBe(2.5);
    const noCet1 = { ...raw, IDT1CER: 0, REPDTE: "20141231" };
    expect(assess(noCet1).capital_classification.dataGaps.join()).not.toContain("cet1");
    expect(extractCanonicalMetrics(noCet1).dataGaps.map((g) => g.metric)).not.toContain("cet1RatioPct");
    expect(extractCapitalRatios({ REPDTE: "20141231", IDT1CER: 0, RBCT1C: 0, RWAJ: 1000 }).cet1.value).toBeNull();
    expect(assess({ ...raw, REPDTE: "20150331" }).capital_classification.category)
      .toBe("significantly_undercapitalized");
  });

  it("leaves CBLR banks out of aggregate risk-based ratios", () => {
    const totals = aggregateFinancialRecords([
      { RBCT1: 100, RBCT1C: 90, RWAJ: 1000, ASSET: 2000, RBC1AAJ: 5 },
      { RBCT1: 500, RBCT1C: 500, RWAJ: 0, ASSET: 5000, RBC1AAJ: 10 },
    ]);
    expect(totals.tier1_risk_based_ratio_pct).toBeCloseTo(10, 5);
    expect(totals.common_equity_tier1_ratio_pct).toBeCloseTo(9, 5);
  });

  it("reports no aggregate CET1 ratio before 2015", () => {
    const totals = aggregateFinancialRecords([
      { REPDTE: "20141231", RBCT1: 100, RBCT1C: 0, RWAJ: 1000, ASSET: 2000, RBC1AAJ: 5 },
    ]);
    expect(totals.common_equity_tier1_ratio_pct).toBeNull();
    expect(totals.tier1_risk_based_ratio_pct).toBeCloseTo(10, 5);
  });

  it("leaves unreported values out of aggregate ratios", () => {
    const totals = aggregateFinancialRecords([
      { RBCT1: 100, RWAJ: 1000, ASSET: 2000, RBC1AAJ: 5 },
      { RBCT1: 100, RWAJ: 0, ASSET: 2000, RBC1AAJ: 5 }, // CBLR bank
      { RBCT1: null, RWAJ: null, ASSET: 2000, RBC1AAJ: 0 }, // foreign branch
    ]);
    expect(totals.tier1_risk_based_ratio_pct).toBeCloseTo(10, 5);
    expect(totals.leverage_ratio_pct).toBeCloseTo(5, 5);
  });
});
