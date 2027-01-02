import { describe, expect, it } from "vitest";
import { classifyCapital } from "../src/tools/shared/capitalClassification.js";
import { assembleProxyAssessment } from "../src/tools/shared/publicCamelsProxy.js";
import { classifyRiskSignalsV2, uncheckedSignalNotes } from "../src/tools/shared/riskSignalEngine.js";

const baseMetrics = {
  totalAssets: 500000, totalDeposits: 400000, domesticDeposits: 380000,
  equityCapital: 50000, netIncome: 5000,
  tier1LeveragePct: 9.5, cet1RatioPct: 8.0, tier1RiskBasedPct: 14.2,
  totalRiskBasedPct: 15.0, equityCapitalRatioPct: 10.0,
  roaPct: 1.0, roePct: 10.0, netInterestMarginPct: 3.5,
  efficiencyRatioPct: 60.0, pretaxRoaPct: 1.2,
  loanToDepositPct: 80.0, domesticDepositsToAssetsPct: 76.0,
  coreDepositsToAssetsPct: 70.0, coreDepositsToDepositsPct: 87.5,
  brokeredDepositsSharePct: 5.0, cashAndDueToAssetsPct: 8.0,
  noncurrentLoansPct: 1.0, netChargeOffsPct: 0.3,
  reserveCoveragePct: 120.0, noncurrentAssetsPct: 0.5, provisionToLoansPct: 0.4,
  securitiesToAssetsPct: 20.0, longTermAssetsPct: null,
  volatileLiabilitiesToAssetsPct: null, borrowedFundsToAssetsPct: null,
};

describe("classifyRiskSignalsV2", () => {
  const wellCapitalized = {
    category: "well_capitalized" as const, label: "Well Capitalized",
    ratios_used: { totalRiskBased: 15.0, tier1RiskBased: 14.2, cet1: 8.0, leverage: 9.5 },
    dataGaps: [],
  };

  it("returns no signals for healthy bank", () => {
    const signals = classifyRiskSignalsV2({
      metrics: baseMetrics,
      capitalClassification: wellCapitalized,
      trends: [],
      repdte: new Date().toISOString().replace(/-/g, "").slice(0, 8),
    });
    const nonInfo = signals.filter(s => s.severity !== "info");
    expect(nonInfo).toHaveLength(0);
  });

  it("accepts prior quarters with numeric report dates", () => {
    const { risk_signals } = assembleProxyAssessment({
      rawFinancials: { REPDTE: 20241231, NCLNLSR: 1.3 },
      priorQuarters: [{ REPDTE: 20240930, NCLNLSR: 1.2 }, { REPDTE: 20240630, NCLNLSR: 1.1 }],
      repdte: "20241231",
    });
    expect(risk_signals.map((s) => s.code)).toContain("credit_deterioration_trending");
  });

  it("names the ratios below the well-capitalized minimum", () => {
    const capitalSignals = (leverage: number, rest: number | null, repdte = "20241231", usesCblr = false) =>
      classifyRiskSignalsV2({
        metrics: baseMetrics,
        capitalClassification: classifyCapital({
          tier1LeveragePct: leverage, tier1RiskBasedPct: rest, cet1RatioPct: rest,
          totalRiskBasedPct: rest === null ? null : rest + 2, usesCblr, repdte,
        }),
        trends: [],
        repdte,
      }).filter((s) => s.category === "capital");
    const belowWell = (ratios: string) => [expect.objectContaining({
      code: "capital_below_well_capitalized",
      severity: "warning",
      message: `Reported capital is below the well-capitalized level: ${ratios}.`,
    })];

    expect(capitalSignals(4.5, 11)).toEqual(belowWell("tier 1 leverage 4.50% (minimum 5%)"));
    expect(capitalSignals(9, 7)).toEqual(
      belowWell("total risk-based 9.00% (minimum 10%), tier 1 risk-based 7.00% (minimum 8%)"),
    );
    expect(capitalSignals(4.999, 11)).toEqual(belowWell("tier 1 leverage 4.999% (minimum 5%)"));
    // Before 2015 the tier 1 risk-based minimum was 6%.
    expect(capitalSignals(9, 7, "20101231")).toEqual(
      belowWell("total risk-based 9.00% (minimum 10%)"),
    );
    // A missing ratio is not a low one, but a low ratio counts on its own.
    expect(capitalSignals(8.5, null)).toEqual([]);
    expect(capitalSignals(4.5, null, "20241231", true)).toEqual(
      belowWell("tier 1 leverage 4.50% (minimum 5%)"),
    );
    // The leverage ratio alone settles the category for this bank.
    expect(capitalSignals(9.5, 7, "20241231", true)).toEqual([]);
    expect(capitalSignals(3.5, 11).map((s) => s.code)).toEqual(["capital_undercapitalized"]);
  });

  it("flags critical earnings_loss for negative ROA", () => {
    const signals = classifyRiskSignalsV2({
      metrics: { ...baseMetrics, roaPct: -0.5 },
      capitalClassification: wellCapitalized,
      trends: [],
      repdte: "20241231",
    });
    expect(signals).toContainEqual(expect.objectContaining({
      code: "earnings_loss", severity: "critical", category: "earnings",
    }));
  });

  it("flags critical capital_undercapitalized", () => {
    const signals = classifyRiskSignalsV2({
      metrics: baseMetrics,
      capitalClassification: { ...wellCapitalized, category: "undercapitalized" as any, label: "Undercapitalized" },
      trends: [],
      repdte: "20241231",
    });
    expect(signals).toContainEqual(expect.objectContaining({
      code: "capital_undercapitalized", severity: "critical",
    }));
  });

  it("flags funding_stress for high brokered deposits", () => {
    const signals = classifyRiskSignalsV2({
      metrics: { ...baseMetrics, brokeredDepositsSharePct: 20.0 },
      capitalClassification: wellCapitalized,
      trends: [],
      repdte: "20241231",
    });
    expect(signals).toContainEqual(expect.objectContaining({
      code: "funding_stress", severity: "warning", category: "liquidity",
    }));
  });

  it("flags margin_compression for NIM decline", () => {
    const signals = classifyRiskSignalsV2({
      metrics: baseMetrics,
      capitalClassification: wellCapitalized,
      trends: [{ metric: "nim", direction: "deteriorating", magnitude: "significant", consecutive_worsening: 3, yoy_change: -0.50 }],
      repdte: "20241231",
    });
    expect(signals).toContainEqual(expect.objectContaining({
      code: "margin_compression", severity: "warning",
    }));
  });

  it("does not flag a fall of exactly the limit, despite floating-point error", () => {
    const fall = (metric: string, from: number, to: number) => classifyRiskSignalsV2({
      metrics: baseMetrics,
      capitalClassification: wellCapitalized,
      trends: [{ metric, direction: "deteriorating", magnitude: "moderate", consecutive_worsening: 1, yoy_change: to - from }],
      repdte: "20241231",
    }).map((signal) => signal.code).filter((code) => code !== "stale_reporting_period");
    expect(3.9 - 4.2).toBeLessThan(-0.3);
    expect(fall("nim", 4.2, 3.9)).toEqual([]);
    expect(fall("nim", 4.2000001, 3.9)).toEqual(["margin_compression"]);
    expect(fall("nim", 4.2, 3.89)).toContain("margin_compression");
    expect(fall("tier1_leverage", 9.2, 8.2)).toEqual([]);
    expect(fall("tier1_leverage", 9.2, 8.19)).not.toEqual([]);
  });

  it("flags merger_distorted_trend for history events within the trend window", () => {
    const signals = classifyRiskSignalsV2({
      metrics: baseMetrics,
      capitalClassification: wellCapitalized,
      trends: [],
      repdte: "20241231",
      historyEvents: [{ repdte: "20240630", event_type: "merger" }],
      trendWindow: { earliest: "20240101", latest: "20241231" },
    });
    expect(signals).toContainEqual(expect.objectContaining({
      code: "merger_distorted_trend", severity: "info", category: "data_quality",
    }));
  });

  it("flags stale_reporting_period", () => {
    const signals = classifyRiskSignalsV2({
      metrics: baseMetrics,
      capitalClassification: wellCapitalized,
      trends: [],
      repdte: "20230101", // very old
    });
    expect(signals).toContainEqual(expect.objectContaining({
      code: "stale_reporting_period", severity: "info",
    }));
  });

  it("flags reserve_coverage_low", () => {
    const signals = classifyRiskSignalsV2({
      metrics: { ...baseMetrics, reserveCoveragePct: 40.0 },
      capitalClassification: wellCapitalized,
      trends: [],
      repdte: "20241231",
    });
    expect(signals).toContainEqual(expect.objectContaining({
      code: "reserve_coverage_low", severity: "critical",
    }));
  });

  it("flags credit_deterioration for high noncurrent loans", () => {
    const signals = classifyRiskSignalsV2({
      metrics: { ...baseMetrics, noncurrentLoansPct: 4.0 },
      capitalClassification: wellCapitalized,
      trends: [],
      repdte: "20241231",
    });
    expect(signals).toContainEqual(expect.objectContaining({
      code: "credit_deterioration", severity: "warning",
    }));
  });

  it("flags credit_deterioration_trending using proxy trend key 'noncurrent_loans'", () => {
    const signals = classifyRiskSignalsV2({
      metrics: { ...baseMetrics, noncurrentLoansPct: 3.0 },
      capitalClassification: wellCapitalized,
      trends: [{ metric: "noncurrent_loans", direction: "deteriorating", magnitude: "moderate", consecutive_worsening: 3, yoy_change: 0.8 }],
      repdte: "20241231",
    });
    expect(signals).toContainEqual(expect.objectContaining({
      code: "credit_deterioration_trending", severity: "warning", category: "asset_quality",
    }));
  });

  it("does not emit merger_distorted_trend for events outside the trend window", () => {
    const signals = classifyRiskSignalsV2({
      metrics: baseMetrics,
      capitalClassification: wellCapitalized,
      trends: [{
        metric: "tier1_leverage",
        direction: "stable",
        magnitude: "minimal",
        consecutive_worsening: 0,
        yoy_change: null,
      }],
      repdte: "20241231",
      historyEvents: [{ repdte: "20200315", event_type: "merger" }],
      trendWindow: { earliest: "20240101", latest: "20241231" },
    });
    const distortion = signals.find(s => s.code === "merger_distorted_trend");
    expect(distortion).toBeUndefined();
  });

  it("emits merger_distorted_trend for events inside the trend window", () => {
    const signals = classifyRiskSignalsV2({
      metrics: baseMetrics,
      capitalClassification: wellCapitalized,
      trends: [{
        metric: "tier1_leverage",
        direction: "stable",
        magnitude: "minimal",
        consecutive_worsening: 0,
        yoy_change: null,
      }],
      repdte: "20241231",
      historyEvents: [{ repdte: "20240615", event_type: "merger" }],
      trendWindow: { earliest: "20240101", latest: "20241231" },
    });
    const distortion = signals.find(s => s.code === "merger_distorted_trend");
    expect(distortion).toBeDefined();
    expect(distortion!.severity).toBe("info");
  });

  it("does not emit merger_distorted_trend when no trendWindow provided (no trends to distort)", () => {
    const signals = classifyRiskSignalsV2({
      metrics: baseMetrics,
      capitalClassification: wellCapitalized,
      trends: [],
      repdte: "20241231",
      historyEvents: [{ repdte: "20240615", event_type: "merger" }],
    });
    const distortion = signals.find(s => s.code === "merger_distorted_trend");
    expect(distortion).toBeUndefined();
  });

  it("flags rate_risk_proxy_elevated for high long-term assets + volatile liabilities", () => {
    const signals = classifyRiskSignalsV2({
      metrics: { ...baseMetrics, longTermAssetsPct: 45.0, volatileLiabilitiesToAssetsPct: 30.0 },
      capitalClassification: wellCapitalized,
      trends: [],
      repdte: "20241231",
    });
    expect(signals).toContainEqual(expect.objectContaining({
      code: "rate_risk_proxy_elevated", severity: "warning", category: "sensitivity",
    }));
  });

  it("does not flag rate_risk_proxy_elevated when only one metric is elevated", () => {
    const signals = classifyRiskSignalsV2({
      metrics: { ...baseMetrics, longTermAssetsPct: 45.0, volatileLiabilitiesToAssetsPct: 10.0 },
      capitalClassification: wellCapitalized,
      trends: [],
      repdte: "20241231",
    });
    expect(signals.find(s => s.code === "rate_risk_proxy_elevated")).toBeUndefined();
  });

  it("flags wholesale_funding_elevated for high borrowed funds", () => {
    const signals = classifyRiskSignalsV2({
      metrics: { ...baseMetrics, borrowedFundsToAssetsPct: 25.0 },
      capitalClassification: wellCapitalized,
      trends: [],
      repdte: "20241231",
    });
    expect(signals).toContainEqual(expect.objectContaining({
      code: "wholesale_funding_elevated", severity: "warning", category: "liquidity",
    }));
  });

  it("uses neutral supervisory-safe language in messages", () => {
    const signals = classifyRiskSignalsV2({
      metrics: { ...baseMetrics, roaPct: -0.5 },
      capitalClassification: wellCapitalized,
      trends: [],
      repdte: "20241231",
    });
    const lossSignal = signals.find(s => s.code === "earnings_loss");
    expect(lossSignal?.message).not.toContain("CAMELS rating");
    expect(lossSignal?.message.toLowerCase()).toContain("reported");
  });
});

describe("uncheckedSignalNotes", () => {
  const quarters = ["20260930", "20260630", "20260331", "20251231", "20250930"];
  type Metrics = typeof baseMetrics;
  const metricOf = {
    tier1_leverage: "tier1LeveragePct", equity_ratio: "equityCapitalRatioPct",
    noncurrent_loans: "noncurrentLoansPct", roa: "roaPct", nim: "netInterestMarginPct",
  } as const;
  /** A healthy bank with every figure, apart from the values given. `priors` start one quarter back. */
  const notes = (
    changes: Partial<Record<keyof Metrics, number | null>> = {},
    priors: Partial<Record<keyof typeof metricOf, (number | null)[]>> = {},
    usesCblr = false,
  ) => {
    const metrics = {
      ...baseMetrics, longTermAssetsPct: 20, volatileLiabilitiesToAssetsPct: 10, borrowedFundsToAssetsPct: 5, ...changes,
    } as Metrics;
    return uncheckedSignalNotes({
      metrics,
      missingMetrics: new Set(Object.keys(metrics).filter((key) => metrics[key as keyof Metrics] === null)),
      quarters,
      trendFigure: (trend, date) => {
        const current = metrics[metricOf[trend as keyof typeof metricOf]];
        const i = quarters.indexOf(date);
        return i === 0 ? current : (priors[trend as keyof typeof metricOf] ?? Array(4).fill(current ?? 1))[i - 1];
      },
      warningCodes: (m, trends) => classifyRiskSignalsV2({
        metrics: m,
        capitalClassification: classifyCapital({ ...m, usesCblr, repdte: quarters[0] }),
        trends,
        repdte: quarters[0],
      }).filter((signal) => signal.severity !== "info").map((signal) => signal.code),
    });
  };
  const current = (labels: string) => [`Not checked for risk signals, because a figure is missing: ${labels}.`];
  const trend = (labels: string) => [`Trends not checked, because an earlier figure is missing: ${labels}.`];

  it("says nothing for a bank with every figure", () => {
    expect(notes()).toEqual([]);
  });

  it("names a figure that could have led to a warning", () => {
    expect(notes({ roaPct: 0.8 }, { roa: [0.9, null, 1, 1] })).toEqual(trend("return on assets (20260331)"));
    expect(notes({}, { roa: [null, null, 1, 1] })).toEqual(trend("return on assets (20260630, 20260331)"));
    expect(notes({}, { nim: [3.5, 3.5, 3.5, null] })).toEqual(trend("net interest margin (20250930)"));
    expect(notes({ reserveCoveragePct: null })).toEqual(current("reserve coverage"));
    expect(notes({ noncurrentLoansPct: 0.1 }, { noncurrent_loans: [null, 0, 0, 0] }))
      .toEqual(trend("noncurrent loans (20260630)"));
    // Both quarters are needed to compare them.
    expect(notes({ netInterestMarginPct: null }, { nim: [3, 3, 3, null] }))
      .toEqual([...current("net interest margin"), ...trend("net interest margin (20250930)")]);
    // Zero coverage is only real if there are noncurrent loans to cover.
    expect(notes({ reserveCoveragePct: null, noncurrentLoansPct: null, netChargeOffsPct: 2 }, { noncurrent_loans: [1, 1, 1, 1] }))
      .toEqual(current("noncurrent loans, reserve coverage"));
    // Charge-offs already give one credit warning, but the trend would be another.
    expect(notes({ noncurrentLoansPct: null, netChargeOffsPct: 1.5 }, { noncurrent_loans: [null, null, 1, 1] }))
      .toEqual([...current("noncurrent loans"), ...trend("noncurrent loans (20260630, 20260331)")]);
    expect(notes({ roaPct: null }, { roa: [null, 5e-7, 1, 1] }))
      .toEqual([...current("return on assets"), ...trend("return on assets (20260630)")]);
    // A fall below an earlier loss would be another loss, which has its own warning.
    expect(notes({ roaPct: null }, { roa: [null, -1, 1, 1] })).toEqual(current("return on assets"));
    // Each of these matters only together with the other.
    expect(notes({ longTermAssetsPct: null, volatileLiabilitiesToAssetsPct: null }))
      .toEqual(current("long-term assets, volatile liabilities"));
    expect(notes({ longTermAssetsPct: 50, volatileLiabilitiesToAssetsPct: null })).toEqual(current("volatile liabilities"));
  });

  it("names every figure when a warning depends on two ratios", () => {
    // Good leverage would clear the critical signal, and lower equity than a year ago would then be a warning.
    const bank = { tier1LeveragePct: null, totalRiskBasedPct: 7.9 };
    const equity = { equity_ratio: [10, 10, 10, null] };
    expect(notes(bank, equity, true)).toEqual([...current("Tier 1 leverage"), ...trend("equity to assets (20250930)")]);
    // Without the community bank leverage framework, leverage cannot clear it.
    expect(notes(bank, equity)).toEqual([]);
  });

  it("leaves out a figure that could not change the result", () => {
    // The known figures rule out two worse quarters in a row.
    expect(notes({ roaPct: 1.1 }, { roa: [null, 1.0, 1, 1] })).toEqual([]);
    expect(notes({}, { roa: [0.9, null, 1, 1], noncurrent_loans: [1, null, 1, 1] })).toEqual([]);
    // Noncurrent loans cannot have risen to zero.
    expect(notes({ noncurrentLoansPct: 0.1 }, { noncurrent_loans: [0, null, 0, 0] })).toEqual([]);
    expect(notes({ noncurrentLoansPct: 0 }, { noncurrent_loans: [null, null, 0, 0] })).toEqual([]);
    // Nor can they rise above 100%.
    expect(notes({ noncurrentLoansPct: null, netChargeOffsPct: 2 }, { noncurrent_loans: [100, 99, 1, 1] })).toEqual([]);
    // Tier 1 capital is at least CET1, which is high enough here. CET1 itself could be lower than both.
    expect(notes({ cet1RatioPct: 12, tier1RiskBasedPct: null, totalRiskBasedPct: null })).toEqual([]);
    expect(notes({ cet1RatioPct: null, tier1RiskBasedPct: 12, totalRiskBasedPct: 13 })).toEqual(current("CET1 ratio"));
    // Long-term assets are too low for the rate risk warning.
    expect(notes({ volatileLiabilitiesToAssetsPct: null })).toEqual([]);
    // A warning or a more serious signal already covers these.
    expect(notes({ tier1LeveragePct: 9, equityCapitalRatioPct: null }, { tier1_leverage: [9, 9, 9, 10.5] })).toEqual([]);
    expect(notes({ noncurrentLoansPct: 4, netChargeOffsPct: null })).toEqual([]);
    expect(notes({ roaPct: -1 }, { roa: [null, null, 1, 1] })).toEqual([]);
    expect(notes({ tier1LeveragePct: 3.5 }, { tier1_leverage: [4, 4, 4, null] })).toEqual([]);
  });
});
