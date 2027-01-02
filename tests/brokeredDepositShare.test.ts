import { describe, expect, it } from "vitest";
import { formatFundingSummaryText } from "../src/tools/fundingProfile.js";
import { computeCamelsMetrics } from "../src/tools/shared/camelsScoring.js";
import { brokeredDepositShare } from "../src/tools/shared/financialMetrics.js";
import { computeFundingMetrics, FUNDING_FIELDS, scoreFundingRisks } from "../src/tools/shared/fundingProfile.js";
import { CANONICAL_FIELDS } from "../src/tools/shared/metricNormalization.js";
import { assembleProxyAssessment } from "../src/tools/shared/publicCamelsProxy.js";
import { computeUbprRatios, UBPR_FIELDS } from "../src/tools/shared/ubprRatios.js";

// Shaped like a real bank: 19.6% of deposits, but only 14.5% of assets (BROR).
const BANK = { ASSET: 293900, DEP: 217254, BRO: 42616, BROR: 14.5 };

describe("brokered deposit share", () => {
  it("is measured against deposits in every tool, not assets", () => {
    expect(brokeredDepositShare(BANK)).toBe(19.62);
    expect(computeCamelsMetrics(BANK).brokered_deposit_ratio).toBe(19.62);
    expect(computeFundingMetrics(BANK).brokered_deposit_ratio).toBe(19.62);
    expect(computeUbprRatios(BANK).liquidity.brokered_ratio).toBe(19.62);
    const proxy = assembleProxyAssessment({ rawFinancials: BANK, repdte: "20260930" });
    expect(proxy.key_metrics.brokeredDepositsSharePct).toBe(19.62);
    expect(proxy.risk_signals.map((s) => s.code)).toContain("funding_stress");
    expect(scoreFundingRisks(computeFundingMetrics(BANK)).map((s) => s.message).join()).toContain("19.62% of total deposits");
  });

  it("shows the same figure in the funding summary and its warning", () => {
    const metrics = computeFundingMetrics({ ASSET: 1000000, DEP: 900000, BRO: 135090 });
    const text = formatFundingSummaryText({
      institution: { cert: 1, name: "Test", city: "A", state: "B", total_assets: 1000000, report_date: "20260930" },
      metrics,
      signals: scoreFundingRisks(metrics),
    } as Parameters<typeof formatFundingSummaryText>[0]);
    expect(text).toContain("Brokered Deposit Ratio:   15.01%");
    expect(text).toContain("15.01% of total deposits");
  });

  it("requests the amount it needs", () => {
    for (const fields of [CANONICAL_FIELDS, FUNDING_FIELDS, UBPR_FIELDS]) {
      expect(fields.split(",")).toEqual(expect.arrayContaining(["BRO", "DEP"]));
    }
  });

  it("keeps none and unknown apart", () => {
    expect(brokeredDepositShare({ BRO: 0, DEP: 100 })).toBe(0);
    expect(brokeredDepositShare({ BRO: null, DEP: 100 })).toBeNull();
    expect(brokeredDepositShare({ BRO: 5, DEP: 0 })).toBeNull();
  });
});
