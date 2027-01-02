import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { McpServer } from "@modelcontextprotocol/server";

const { queryEndpointMock, fetchFredSeriesMock } = vi.hoisted(() => ({
  queryEndpointMock: vi.fn(),
  fetchFredSeriesMock: vi.fn(),
}));

vi.mock("../src/services/fdicClient.js", async () => {
  const actual = await vi.importActual<
    typeof import("../src/services/fdicClient.js")
  >("../src/services/fdicClient.js");
  return {
    ...actual,
    queryEndpoint: queryEndpointMock,
  };
});

vi.mock("../src/services/fredClient.js", async () => {
  const actual = await vi.importActual<
    typeof import("../src/services/fredClient.js")
  >("../src/services/fredClient.js");
  return {
    ...actual,
    fetchFredSeries: fetchFredSeriesMock,
  };
});

import { registerBankHealthTools } from "../src/tools/bankHealth.js";
import { registerQbpLiteTools } from "../src/tools/qbpLite.js";
import { registerRegionalContextTools } from "../src/tools/regionalContext.js";
import { ANALYSIS_TIMEOUT_MS } from "../src/tools/shared/queryUtils.js";

type ProgressNotification = {
  method: "notifications/progress";
  params: {
    progressToken: string | number;
    progress: number;
    total: number;
    message: string;
  };
};

type ToolResult = {
  content: Array<{ type: string; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

type ToolHandler = (
  params: Record<string, unknown>,
  ctx: {
    mcpReq: {
      signal: AbortSignal;
      _meta?: { progressToken?: string | number };
      notify: (notification: ProgressNotification) => Promise<void>;
    };
  },
) => Promise<ToolResult>;

function captureHandlers(): Map<string, ToolHandler> {
  const handlers = new Map<string, ToolHandler>();
  const server = {
    registerTool(name: string, _config: unknown, handler: ToolHandler) {
      handlers.set(name, handler);
    },
  } as unknown as McpServer;

  registerRegionalContextTools(server);
  registerQbpLiteTools(server);
  registerBankHealthTools(server);

  return handlers;
}

function abortableNeverResolves(
  signal: AbortSignal | undefined,
  message: string,
): Promise<never> {
  return new Promise<never>((_resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error(message));
      return;
    }
    signal?.addEventListener(
      "abort",
      () => reject(new Error(message)),
      { once: true },
    );
  });
}

describe("analysis tool timeout vs client cancellation handling", () => {
  const handlers = captureHandlers();

  beforeEach(() => {
    queryEndpointMock.mockReset();
    fetchFredSeriesMock.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("fdic_regional_context", () => {
    it("returns a timeout error (not cancellation) when the internal timeout fires during FRED fetches", async () => {
      vi.useFakeTimers();
      fetchFredSeriesMock.mockImplementation(
        (
          _seriesId: string,
          _start: string,
          _end: string,
          options?: { signal?: AbortSignal },
        ) => abortableNeverResolves(options?.signal, "FRED API request was canceled."),
      );

      const handler = handlers.get("fdic_regional_context")!;
      const requestController = new AbortController();

      const resultPromise = handler(
        { state: "TX", repdte: "20250630" },
        {
          mcpReq: {
            signal: requestController.signal,
            notify: vi.fn(async () => {}),
          },
        },
      );

      await vi.advanceTimersByTimeAsync(ANALYSIS_TIMEOUT_MS);
      const result = await resultPromise;

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain(
        "Regional context analysis timed out after 90 seconds.",
      );
      expect(result.content[0].text).not.toMatch(/canceled/i);
      expect(result.structuredContent).toMatchObject({
        code: "FDIC_TIMEOUT",
        retryable: true,
      });
    });

    it("returns FDIC_CANCELED when the client aborts the request during FRED fetches", async () => {
      fetchFredSeriesMock.mockImplementation(
        (
          _seriesId: string,
          _start: string,
          _end: string,
          options?: { signal?: AbortSignal },
        ) => abortableNeverResolves(options?.signal, "FRED API request was canceled."),
      );

      const handler = handlers.get("fdic_regional_context")!;
      const requestController = new AbortController();

      const resultPromise = handler(
        { state: "TX", repdte: "20250630" },
        {
          mcpReq: {
            signal: requestController.signal,
            notify: vi.fn(async () => {}),
          },
        },
      );

      requestController.abort("client disconnected");
      const result = await resultPromise;

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain(
        "Regional context request was canceled.",
      );
      expect(result.structuredContent).toMatchObject({
        code: "FDIC_CANCELED",
        retryable: true,
      });
    });
  });

  describe("fdic_qbp_lite_data", () => {
    it("emits progress notifications across multi-quarter fetches", async () => {
      queryEndpointMock.mockResolvedValue({
        data: [
          {
            data: {
              CERT: 3511,
              NAME: "Example Bank",
              REPDTE: "20250630",
              CB: 0,
              ASSET: 1_000_000,
              DEP: 800_000,
              DEPDOM: 780_000,
              NETINC: 10_000,
              ROA: 1.0,
              ROE: 10.0,
              NIMY: 3.2,
              ERNAST: 900_000,
              LNLSNET: 600_000,
              EQTOT: 100_000,
              NCLNLSR: 0.5,
              NTLNLSR: 0.1,
              RBC1AAJ: 9.0,
            },
          },
        ],
        meta: { total: 1 },
      });

      const handler = handlers.get("fdic_qbp_lite_data")!;
      const requestController = new AbortController();
      const notifications: ProgressNotification[] = [];

      const result = await handler(
        { repdte: "20250630", trend_quarters: 8, include_community_banks: true },
        {
          mcpReq: {
            signal: requestController.signal,
            _meta: { progressToken: "qbp-token" },
            notify: async (notification) => {
              notifications.push(notification);
            },
          },
        },
      );

      expect(result.isError).toBeUndefined();
      expect(result.structuredContent).toBeDefined();
      expect(notifications.length).toBeGreaterThanOrEqual(4);
      expect(notifications[0].params.progressToken).toBe("qbp-token");
      expect(notifications[0].params.progress).toBe(0.1);
      expect(notifications[notifications.length - 1].params.progress).toBe(1);
      expect(notifications[notifications.length - 1].params.total).toBe(1);
    });

    it("returns FDIC_TIMEOUT (retryable) when the internal timeout fires", async () => {
      vi.useFakeTimers();
      queryEndpointMock.mockImplementation(
        (_endpoint: string, _params: unknown, options?: { signal?: AbortSignal }) =>
          abortableNeverResolves(options?.signal, "FDIC API request was canceled."),
      );

      const handler = handlers.get("fdic_qbp_lite_data")!;
      const requestController = new AbortController();

      const resultPromise = handler(
        { repdte: "20250630", trend_quarters: 8, include_community_banks: true },
        {
          mcpReq: {
            signal: requestController.signal,
            notify: vi.fn(async () => {}),
          },
        },
      );

      await vi.advanceTimersByTimeAsync(ANALYSIS_TIMEOUT_MS);
      const result = await resultPromise;

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain(
        "QBP Lite analysis timed out after 90 seconds.",
      );
      expect(result.content[0].text).not.toMatch(/canceled/i);
      expect(result.structuredContent).toMatchObject({
        code: "FDIC_TIMEOUT",
        retryable: true,
      });
    });

    it("returns FDIC_CANCELED when the client aborts the request", async () => {
      queryEndpointMock.mockImplementation(
        (_endpoint: string, _params: unknown, options?: { signal?: AbortSignal }) =>
          abortableNeverResolves(options?.signal, "FDIC API request was canceled."),
      );

      const handler = handlers.get("fdic_qbp_lite_data")!;
      const requestController = new AbortController();

      const resultPromise = handler(
        { repdte: "20250630", trend_quarters: 8, include_community_banks: true },
        {
          mcpReq: {
            signal: requestController.signal,
            notify: vi.fn(async () => {}),
          },
        },
      );

      requestController.abort("client disconnected");
      const result = await resultPromise;

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain("FDIC API request was canceled.");
      expect(result.structuredContent).toMatchObject({
        code: "FDIC_CANCELED",
        retryable: true,
      });
    });
  });

  describe("fdic_analyze_bank_health", () => {
    const sampleProfile = {
      CERT: 3511,
      NAME: "Example Bank",
      CITY: "Austin",
      STALP: "TX",
      ACTIVE: 1,
      BKCLASS: "SM",
      ASSET: 1_000_000,
    };

    const sampleFinancials = {
      CERT: 3511,
      REPDTE: "20250630",
      ASSET: 1_000_000,
      DEP: 800_000,
      EQTOT: 100_000,
      NETINC: 10_000,
      ROA: 1.0,
      ROE: 10.0,
      NIMY: 3.2,
      RBC1AAJ: 10.0,
      IDT1CER: 12.0,
      RBCRWAJ: 14.0,
      NCLNLSR: 0.5,
      NTLNLSR: 0.1,
    };

    it("differentiates internal timeout from client cancellation", async () => {
      vi.useFakeTimers();
      queryEndpointMock.mockImplementation(
        (_endpoint: string, _params: unknown, options?: { signal?: AbortSignal }) =>
          abortableNeverResolves(options?.signal, "FDIC API request was canceled."),
      );

      const handler = handlers.get("fdic_analyze_bank_health")!;

      const timeoutController = new AbortController();
      const timeoutPromise = handler(
        { cert: 3511, repdte: "20250630" },
        {
          mcpReq: {
            signal: timeoutController.signal,
            notify: vi.fn(async () => {}),
          },
        },
      );
      await vi.advanceTimersByTimeAsync(ANALYSIS_TIMEOUT_MS);
      const timeoutResult = await timeoutPromise;

      expect(timeoutResult.isError).toBe(true);
      expect(timeoutResult.content[0].text).toContain(
        "Bank health analysis timed out after 90 seconds.",
      );
      expect(timeoutResult.structuredContent).toMatchObject({
        code: "FDIC_TIMEOUT",
        retryable: true,
      });

      vi.useRealTimers();

      const cancelController = new AbortController();
      const cancelPromise = handler(
        { cert: 3511, repdte: "20250630" },
        {
          mcpReq: {
            signal: cancelController.signal,
            notify: vi.fn(async () => {}),
          },
        },
      );
      cancelController.abort("client disconnected");
      const cancelResult = await cancelPromise;

      expect(cancelResult.isError).toBe(true);
      expect(cancelResult.content[0].text).toContain("FDIC API request was canceled.");
      expect(cancelResult.structuredContent).toMatchObject({
        code: "FDIC_CANCELED",
        retryable: true,
      });
    });

    it("propagates timeouts and client cancellations during history enrichment instead of silently degrading", async () => {
      vi.useFakeTimers();
      queryEndpointMock.mockImplementation(
        (endpoint: string, _params: unknown, options?: { signal?: AbortSignal }) => {
          if (endpoint === "institutions") {
            return Promise.resolve({ data: [{ data: sampleProfile }], meta: { total: 1 } });
          }
          if (endpoint === "financials") {
            return Promise.resolve({ data: [{ data: sampleFinancials }], meta: { total: 1 } });
          }
          if (endpoint === "history") {
            return abortableNeverResolves(options?.signal, "FDIC API request was canceled.");
          }
          return Promise.resolve({ data: [], meta: { total: 0 } });
        },
      );

      const handler = handlers.get("fdic_analyze_bank_health")!;

      const timeoutController = new AbortController();
      const timeoutPromise = handler(
        { cert: 3511, repdte: "20250630", quarters: 1 },
        {
          mcpReq: {
            signal: timeoutController.signal,
            notify: vi.fn(async () => {}),
          },
        },
      );
      await vi.advanceTimersByTimeAsync(ANALYSIS_TIMEOUT_MS);
      const timeoutResult = await timeoutPromise;

      expect(timeoutResult.isError).toBe(true);
      expect(timeoutResult.content[0].text).toContain(
        "Bank health analysis timed out after 90 seconds.",
      );
      expect(timeoutResult.structuredContent).toMatchObject({
        code: "FDIC_TIMEOUT",
        retryable: true,
      });

      vi.useRealTimers();

      const cancelController = new AbortController();
      let historyStarted!: () => void;
      const historyReady = new Promise<void>((resolve) => {
        historyStarted = resolve;
      });
      queryEndpointMock.mockImplementation(
        (endpoint: string, _params: unknown, options?: { signal?: AbortSignal }) => {
          if (endpoint === "institutions") {
            return Promise.resolve({ data: [{ data: sampleProfile }], meta: { total: 1 } });
          }
          if (endpoint === "financials") {
            return Promise.resolve({ data: [{ data: sampleFinancials }], meta: { total: 1 } });
          }
          if (endpoint === "history") {
            historyStarted();
            return abortableNeverResolves(options?.signal, "FDIC API request was canceled.");
          }
          return Promise.resolve({ data: [], meta: { total: 0 } });
        },
      );

      const cancelPromise = handler(
        { cert: 3511, repdte: "20250630", quarters: 1 },
        {
          mcpReq: {
            signal: cancelController.signal,
            notify: vi.fn(async () => {}),
          },
        },
      );
      await historyReady;
      cancelController.abort("client disconnected");
      const cancelResult = await cancelPromise;

      expect(cancelResult.isError).toBe(true);
      expect(cancelResult.content[0].text).toContain("FDIC API request was canceled.");
      expect(cancelResult.structuredContent).toMatchObject({
        code: "FDIC_CANCELED",
        retryable: true,
      });
    });

    it("degrades gracefully on non-abort history errors", async () => {
      queryEndpointMock.mockImplementation((endpoint: string) => {
        if (endpoint === "institutions") {
          return Promise.resolve({ data: [{ data: sampleProfile }], meta: { total: 1 } });
        }
        if (endpoint === "financials") {
          return Promise.resolve({ data: [{ data: sampleFinancials }], meta: { total: 1 } });
        }
        if (endpoint === "history") {
          return Promise.reject(new Error("FDIC API server error."));
        }
        return Promise.resolve({ data: [], meta: { total: 0 } });
      });

      const handler = handlers.get("fdic_analyze_bank_health")!;
      const controller = new AbortController();
      const result = await handler(
        { cert: 3511, repdte: "20250630", quarters: 1 },
        {
          mcpReq: {
            signal: controller.signal,
            notify: vi.fn(async () => {}),
          },
        },
      );

      expect(result.isError).toBeUndefined();
      expect(result.structuredContent).toBeDefined();
    });
  });
});
