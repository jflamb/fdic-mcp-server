import { describe, expect, it } from "vitest";
import { computeCamelsMetrics, scoreComponent } from "../src/tools/shared/camelsScoring.js";
import { extractCanonicalMetrics } from "../src/tools/shared/metricNormalization.js";
import { assembleProxyAssessment } from "../src/tools/shared/publicCamelsProxy.js";

const codes = (raw: Record<string, unknown>) =>
  assembleProxyAssessment({ rawFinancials: raw, repdte: "20260930" }).risk_signals.map((s) => s.code);

describe("reserve coverage", () => {
  it("is not applicable when a bank has no noncurrent loans", () => {
    const raw = { LNRESNCR: 0, NCLNLSR: 0, NTLNLSR: 0, NPERFV: 0 };
    expect(codes(raw)).not.toContain("reserve_coverage_low");
    expect(computeCamelsMetrics(raw).reserve_coverage).toBeNull();
    const assetQuality = scoreComponent("A", computeCamelsMetrics(raw));
    expect(assetQuality.rating).toBe(1);
    expect(assetQuality.flags).toEqual([]);
    expect(extractCanonicalMetrics(raw).dataGaps).toContainEqual({
      metric: "reserveCoveragePct",
      reason: "Not applicable: no noncurrent loans to cover",
    });
  });

  it("still flags a bank with noncurrent loans and no reserves", () => {
    const raw = { LNRESNCR: 0, NCLNLSR: 1.04 };
    expect(codes(raw)).toContain("reserve_coverage_low");
    expect(computeCamelsMetrics(raw).reserve_coverage).toBe(0);
  });

  it("still flags low coverage", () => {
    expect(codes({ LNRESNCR: 44.2, NCLNLSR: 2 })).toContain("reserve_coverage_low");
  });
});
