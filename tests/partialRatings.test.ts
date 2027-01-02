import { describe, expect, it } from "vitest";
import { formatHealthSummaryText } from "../src/tools/bankHealth.js";
import {
  compositeScore,
  computeCamelsMetrics,
  scoreComponent,
} from "../src/tools/shared/camelsScoring.js";
import { assessManagementOverlay } from "../src/tools/shared/managementOverlay.js";
import { assembleProxyAssessment } from "../src/tools/shared/publicCamelsProxy.js";

const COMPONENTS = ["C", "A", "E", "L", "S"] as const;
const REPDTE = "20260930";

const STRONG_BANK = {
  REPDTE, ASSET: 500000, DEP: 400000, COREDEP: 350000, BRO: 0, SC: 80000, RWAJ: 300000,
  RBC1AAJ: 11, IDT1CER: 15, IDT1RWAJR: 15, RBCRWAJ: 16, EQV: 11,
  ROA: 1.5, ROE: 14, NIMY: 4, EEFFR: 50, LNLSDEPR: 70, CHBALR: 10,
  NCLNLSR: 0.2, NTLNLSR: 0.05, NPERFV: 0.1, LNRESNCR: 250,
};
// A foreign bank's U.S. branch files no capital data.
const FOREIGN_BRANCH = {
  ...STRONG_BANK, RWAJ: null, RBC1AAJ: 0, IDT1CER: 0, IDT1RWAJR: 0, RBCRWAJ: 0, EQV: null,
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
    const { overall, component_assessment: c, management_overlay } = proxy(FOREIGN_BRANCH);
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
    const { overall } = proxy(FOREIGN_BRANCH);
    expect(overall.score).toBeGreaterThanOrEqual(3.25);
    expect(overall.band).toBe("satisfactory");
    expect(composite(FOREIGN_BRANCH)).toMatchObject({
      rating: 2, label: "Satisfactory", unrated_components: ["C"],
    });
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
      ...FOREIGN_BRANCH, REPDTE: date, ROA: 1.7 + i * 0.3, NIMY: 4.2 + i * 0.3, EEFFR: 48 - i * 3,
    }));
    const { overall, management_overlay } = assembleProxyAssessment({
      rawFinancials: FOREIGN_BRANCH, priorQuarters: worsening, repdte: REPDTE,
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
      ...FOREIGN_BRANCH, ROA: -2, ROE: -15, NIMY: 1, EEFFR: 120,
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
    const metrics = computeCamelsMetrics(FOREIGN_BRANCH);
    const components = COMPONENTS.map((c) => scoreComponent(c, metrics));
    for (const m of components.flatMap((c) => c.metrics)) {
      expect(m.rating === null).toBe(m.value === null);
      expect(m.rating_label === "Not rated").toBe(m.value === null);
    }
    const { overall } = proxy(FOREIGN_BRANCH);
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
