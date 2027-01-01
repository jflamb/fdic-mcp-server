import { describe, expect, it, vi, beforeEach } from "vitest";
import { fetchHistoryEvents } from "../src/tools/shared/historyFetch.js";

// Mock the fdicClient module
vi.mock("../src/services/fdicClient.js", () => ({
  queryEndpoint: vi.fn(),
  extractRecords: vi.fn(),
}));

import { queryEndpoint, extractRecords } from "../src/services/fdicClient.js";
const mockQueryEndpoint = vi.mocked(queryEndpoint);
const mockExtractRecords = vi.mocked(extractRecords);

describe("fetchHistoryEvents", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns mapped history events for a cert", async () => {
    mockQueryEndpoint.mockResolvedValue({ data: [], meta: { total: 2 } });
    mockExtractRecords.mockReturnValue([
      { CERT: 3511, PROCDATE: "2024-06-15", TYPE: "merger", CHANGECODE: "MA", CHANGECODE_DESC: "Merger/Acquisition" },
      { CERT: 3511, PROCDATE: "2023-01-10", TYPE: "insurance", CHANGECODE: "CO", CHANGECODE_DESC: "Name Change" },
    ]);

    const events = await fetchHistoryEvents(3511);

    expect(events).toHaveLength(2);
    expect(events[0]).toEqual({
      repdte: "20240615",
      event_type: "merger",
      description: "Merger/Acquisition",
    });
    expect(events[1]).toEqual({
      repdte: "20230110",
      event_type: "insurance",
      description: "Name Change",
    });

    // Verify the query used the correct endpoint and cert filter
    expect(mockQueryEndpoint).toHaveBeenCalledOnce();
    const callArgs = mockQueryEndpoint.mock.calls[0];
    expect(callArgs[1]?.filters).toContain("CERT:3511");
  });

  it("returns empty array on non-abort API error without a signal", async () => {
    mockQueryEndpoint.mockRejectedValue(new Error("Network error"));

    const events = await fetchHistoryEvents(9999);
    expect(events).toEqual([]);
  });

  it("returns empty array on non-abort upstream errors even when a signal is provided", async () => {
    const controller = new AbortController();
    mockQueryEndpoint.mockRejectedValueOnce(
      new Error("FDIC API server error. The service may be temporarily unavailable. Try again later."),
    );

    const serverErrEvents = await fetchHistoryEvents(9999, { signal: controller.signal });
    expect(serverErrEvents).toEqual([]);

    mockQueryEndpoint.mockRejectedValueOnce(
      new Error("FDIC API rate limit exceeded. Please wait a moment and try again."),
    );
    const rateLimitEvents = await fetchHistoryEvents(9999, { signal: controller.signal });
    expect(rateLimitEvents).toEqual([]);
  });

  it("rethrows when the signal is aborted in flight", async () => {
    const controller = new AbortController();
    mockQueryEndpoint.mockImplementationOnce(async () => {
      controller.abort("client disconnected");
      throw new Error("FDIC API request was canceled.");
    });

    await expect(
      fetchHistoryEvents(3511, { signal: controller.signal }),
    ).rejects.toThrow("FDIC API request was canceled.");
  });

  it("rethrows when the signal is already aborted before the request starts", async () => {
    const controller = new AbortController();
    controller.abort();
    mockQueryEndpoint.mockRejectedValueOnce(
      new Error("FDIC API request was canceled before it started."),
    );

    await expect(
      fetchHistoryEvents(3511, { signal: controller.signal }),
    ).rejects.toThrow("FDIC API request was canceled before it started.");
  });

  it("returns empty array when no history exists", async () => {
    mockQueryEndpoint.mockResolvedValue({ data: [], meta: { total: 0 } });
    mockExtractRecords.mockReturnValue([]);

    const events = await fetchHistoryEvents(3511);
    expect(events).toEqual([]);
  });

  it("anchors lookback to repdte, not current date", async () => {
    mockQueryEndpoint.mockResolvedValue({ data: [], meta: { total: 0 } });
    mockExtractRecords.mockReturnValue([]);

    await fetchHistoryEvents(3511, { repdte: "20221231" });

    const callArgs = mockQueryEndpoint.mock.calls[0];
    const filters = callArgs[1]?.filters as string;
    expect(filters).toContain("CERT:3511");
    const dateMatch = filters.match(/PROCDATE:\[(\d{4}-\d{2}-\d{2})/);
    expect(dateMatch).not.toBeNull();
    const cutoffYear = Number.parseInt(dateMatch![1].slice(0, 4), 10);
    expect(cutoffYear).toBeLessThanOrEqual(2020);
    expect(cutoffYear).toBeGreaterThanOrEqual(2019);
  });

  it("defaults to current date when repdte not provided", async () => {
    mockQueryEndpoint.mockResolvedValue({ data: [], meta: { total: 0 } });
    mockExtractRecords.mockReturnValue([]);

    await fetchHistoryEvents(3511);

    const callArgs = mockQueryEndpoint.mock.calls[0];
    const filters = callArgs[1]?.filters as string;
    const dateMatch = filters.match(/PROCDATE:\[(\d{4}-\d{2}-\d{2})/);
    expect(dateMatch).not.toBeNull();
    const cutoffYear = Number.parseInt(dateMatch![1].slice(0, 4), 10);
    const currentYear = new Date().getFullYear();
    expect(cutoffYear).toBeGreaterThanOrEqual(currentYear - 4);
  });
});
