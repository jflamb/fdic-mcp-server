import https from "node:https";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { getMock, createMock } = vi.hoisted(() => ({
  getMock: vi.fn(),
  createMock: vi.fn(),
}));

vi.mock("axios", () => {
  class MockAxiosError extends Error {
    response?: { status?: number; data?: { message?: string } };
    code?: string;

    constructor(
      message: string,
      codeOrResponse?: string | { status?: number; data?: { message?: string } },
    ) {
      super(message);
      if (typeof codeOrResponse === "string") this.code = codeOrResponse;
      else this.response = codeOrResponse;
    }
  }

  createMock.mockReturnValue({ get: getMock });

  return {
    default: { create: createMock },
    AxiosError: MockAxiosError,
  };
});

import { AxiosError } from "axios";
import {
  buildPaginationInfo,
  capStructuredContent,
  clearQueryCache,
  extractRecords,
  formatToolError,
  getQueryCacheSize,
  queryEndpoint,
  resolveFdicCacheMaxEntries,
  resolveFdicCacheTtlMs,
  resolveFdicMaxResponseBytes,
  truncateIfNeeded,
  validateFdicResponseShape,
} from "../src/services/fdicClient.js";
import packageJson from "../package.json";

const expectedVersion = packageJson.version;

describe("fdicClient", () => {
  beforeEach(() => {
    getMock.mockReset();
    clearQueryCache();
  });

  it("configures the axios client with the expected base settings", () => {
    expect(createMock).toHaveBeenCalledWith(
      expect.objectContaining({
        baseURL: "https://banks.data.fdic.gov/api",
        timeout: 30_000,
        headers: expect.objectContaining({
          Accept: "application/json",
          "User-Agent": `fdic-mcp-server/${expectedVersion}`,
        }),
      }),
    );
  });

  it("uses the default FDIC response-size limit when no env override is set", () => {
    expect(resolveFdicMaxResponseBytes(undefined)).toBe(5 * 1024 * 1024);
  });

  it("rejects invalid FDIC_MAX_RESPONSE_BYTES values", () => {
    expect(() => resolveFdicMaxResponseBytes("0")).toThrow(
      "Invalid FDIC_MAX_RESPONSE_BYTES value: 0. Expected a positive integer.",
    );
  });

  it("passes default query parameters through to the FDIC API", async () => {
    getMock.mockResolvedValueOnce({
      data: { data: [{ data: { CERT: 3511 } }], meta: { total: 1 } },
    });

    const response = await queryEndpoint("institutions", {});

    expect(getMock).toHaveBeenCalledWith(
      "/institutions",
      expect.objectContaining({
        params: {
          limit: 20,
          offset: 0,
          output: "json",
        },
      }),
    );
    expect(response.meta.total).toBe(1);
  });

  it("rejects malformed top-level FDIC response payloads", async () => {
    getMock.mockResolvedValueOnce({
      data: { records: [], meta: { total: 0 } },
    });

    await expect(queryEndpoint("institutions", {})).rejects.toThrow(
      "Unexpected FDIC API response shape for endpoint institutions: expected 'data' to be an array.",
    );
  });

  it("rejects malformed FDIC record wrappers", async () => {
    getMock.mockResolvedValueOnce({
      data: { data: [{ CERT: 3511 }], meta: { total: 1 } },
    });

    await expect(queryEndpoint("institutions", {})).rejects.toThrow(
      "Unexpected FDIC API response shape for endpoint institutions: expected data[0] to contain an object 'data' property.",
    );
  });

  it("includes optional query parameters when provided", async () => {
    getMock.mockResolvedValueOnce({
      data: { data: [], meta: { total: 0 } },
    });

    await queryEndpoint("financials", {
      filters: "CERT:3511",
      fields: "CERT,REPDTE",
      limit: 5,
      offset: 10,
      sort_by: "REPDTE",
      sort_order: "DESC",
    });

    expect(getMock).toHaveBeenCalledWith(
      "/financials",
      expect.objectContaining({
        params: {
          filters: "CERT:3511",
          fields: "CERT,REPDTE",
          limit: 5,
          offset: 10,
          output: "json",
          sort_by: "REPDTE",
          sort_order: "DESC",
        },
      }),
    );
  });

  it("rejects invalid fields locally before calling the FDIC API", async () => {
    await expect(
      queryEndpoint("institutions", {
        fields: "CERT,FAILDATE",
      }),
    ).rejects.toThrow(
      "Invalid field 'FAILDATE' for endpoint institutions. Use the endpoint-specific field catalog for institutions.",
    );
    expect(getMock).not.toHaveBeenCalled();
  });

  it("rejects invalid sort_by values locally before calling the FDIC API", async () => {
    await expect(
      queryEndpoint("financials", {
        sort_by: "FAILDATE",
      }),
    ).rejects.toThrow(
      "Invalid sort_by field 'FAILDATE' for endpoint financials. Use a sortable field defined for financials.",
    );
    expect(getMock).not.toHaveBeenCalled();
  });

  it("allows a field on the endpoint where it is defined and rejects it elsewhere", async () => {
    getMock.mockResolvedValueOnce({
      data: { data: [], meta: { total: 0 } },
    });

    await queryEndpoint("failures", {
      fields: "CERT,FAILDATE",
      sort_by: "FAILDATE",
    });

    expect(getMock).toHaveBeenCalledTimes(1);

    await expect(
      queryEndpoint("institutions", {
        fields: "CERT,FAILDATE",
      }),
    ).rejects.toThrow(
      "Invalid field 'FAILDATE' for endpoint institutions. Use the endpoint-specific field catalog for institutions.",
    );
  });

  it("reuses cached results for identical queries within the cache window", async () => {
    getMock.mockResolvedValue({
      data: { data: [{ data: { CERT: 3511 } }], meta: { total: 1 } },
    });

    const first = await queryEndpoint("institutions", { filters: "CERT:3511" });
    const second = await queryEndpoint("institutions", { filters: "CERT:3511" });

    expect(first.meta.total).toBe(1);
    expect(second.meta.total).toBe(1);
    expect(getMock).toHaveBeenCalledTimes(1);
  });

  it("caches resolved results and reuses cache hits when an AbortSignal is provided", async () => {
    getMock.mockResolvedValue({
      data: { data: [{ data: { CERT: 3511 } }], meta: { total: 1 } },
    });

    const firstController = new AbortController();
    const secondController = new AbortController();

    const first = await queryEndpoint(
      "institutions",
      { filters: "CERT:3511" },
      { signal: firstController.signal },
    );
    const second = await queryEndpoint(
      "institutions",
      { filters: "CERT:3511" },
      { signal: secondController.signal },
    );

    expect(first.meta.total).toBe(1);
    expect(second.meta.total).toBe(1);
    expect(getMock).toHaveBeenCalledTimes(1);
  });

  it("cancels an in-flight signaled query without poisoning the cache", async () => {
    let abortableReject!: (err: unknown) => void;
    getMock
      .mockImplementationOnce(
        (_url: string, config?: { signal?: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            abortableReject = reject;
            config?.signal?.addEventListener(
              "abort",
              () =>
                reject(Object.assign(new Error("canceled"), { code: "ERR_CANCELED" })),
              { once: true },
            );
          }),
      )
      .mockResolvedValueOnce({
        data: { data: [{ data: { CERT: 3511 } }], meta: { total: 1 } },
      });

    const controller = new AbortController();
    const pending = queryEndpoint(
      "institutions",
      { filters: "CERT:3511" },
      { signal: controller.signal },
    );
    controller.abort();
    void abortableReject;

    await expect(pending).rejects.toThrow("FDIC API request was canceled.");
    expect(getQueryCacheSize()).toBe(0);

    const retry = await queryEndpoint("institutions", { filters: "CERT:3511" });
    expect(retry.meta.total).toBe(1);
    expect(getMock).toHaveBeenCalledTimes(2);
  });

  it("aborts a signaled caller awaiting a shared in-flight cached query without aborting the upstream request", async () => {
    let resolveShared!: (value: unknown) => void;
    getMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveShared = resolve;
        }),
    );

    const sharedPromise = queryEndpoint("institutions", { filters: "CERT:3511" });
    const waiterController = new AbortController();
    const signaledWaiter = queryEndpoint(
      "institutions",
      { filters: "CERT:3511" },
      { signal: waiterController.signal },
    );

    waiterController.abort();
    await expect(signaledWaiter).rejects.toThrow("FDIC API request was canceled.");

    resolveShared({
      data: { data: [{ data: { CERT: 3511 } }], meta: { total: 1 } },
    });
    const sharedResult = await sharedPromise;
    expect(sharedResult.meta.total).toBe(1);
    expect(getMock).toHaveBeenCalledTimes(1);
  });

  it("evicts expired cache entries before issuing a fresh request", async () => {
    const nowSpy = vi.spyOn(Date, "now");
    getMock.mockResolvedValue({
      data: { data: [{ data: { CERT: 3511 } }], meta: { total: 1 } },
    });

    nowSpy.mockReturnValue(1_000);
    await queryEndpoint("institutions", { filters: "CERT:3511" });

    nowSpy.mockReturnValue(62_000);
    await queryEndpoint("institutions", { filters: "CERT:9999" });
    await queryEndpoint("institutions", { filters: "CERT:3511" });

    expect(getMock).toHaveBeenCalledTimes(3);
    nowSpy.mockRestore();
  });

  it("prunes expired cache entries without relying on insertion order", async () => {
    const nowSpy = vi.spyOn(Date, "now");
    getMock.mockResolvedValue({
      data: { data: [{ data: { CERT: 3511 } }], meta: { total: 1 } },
    });

    nowSpy.mockReturnValue(1_000);
    await queryEndpoint("institutions", { filters: "CERT:1" });

    nowSpy.mockReturnValue(1_500);
    await queryEndpoint("institutions", { filters: "CERT:2" });

    nowSpy.mockReturnValue(61_250);
    await queryEndpoint("institutions", { filters: "CERT:1" });

    nowSpy.mockReturnValue(62_000);
    await queryEndpoint("institutions", { filters: "CERT:3" });

    expect(getQueryCacheSize()).toBe(2);
    nowSpy.mockRestore();
  });

  it("evicts the oldest live cache entry when the cache exceeds its size cap", async () => {
    getMock.mockResolvedValue({
      data: { data: [{ data: { CERT: 3511 } }], meta: { total: 1 } },
    });

    for (let cert = 1; cert <= 501; cert += 1) {
      await queryEndpoint("institutions", { filters: `CERT:${cert}` });
    }

    expect(getQueryCacheSize()).toBe(500);
    await queryEndpoint("institutions", { filters: "CERT:1" });

    expect(getMock).toHaveBeenCalledTimes(502);
  });

  const createMockAxiosError = (
    message: string,
    response?: { status?: number; data?: { message?: string } },
  ): Error => {
    const MockCtor = AxiosError as unknown as new (
      msg: string,
      resp?: { status?: number; data?: { message?: string } },
    ) => Error;
    return new MockCtor(message, response);
  };

  /** Runs retry waits instantly and checks the final error. */
  async function expectRejection(message: string): Promise<void> {
    vi.useFakeTimers();
    try {
      const assertion = expect(queryEndpoint("institutions", {})).rejects.toThrow(message);
      await vi.runAllTimersAsync();
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  }

  const ok = { data: { data: [{ data: { CERT: 1 } }], meta: { total: 1 } } };
  const failure = (fields: { code?: string; status?: number; retryAfter?: string }) =>
    Object.assign(
      createMockAxiosError(
        "upstream failure",
        fields.status
          ? { status: fields.status, headers: { "retry-after": fields.retryAfter } } as { status: number }
          : undefined,
      ),
      { code: fields.code },
    );

  it.each([
    { status: 429 },
    { status: 500 },
    { status: 503 },
    { code: "ECONNRESET" },
    { code: "ECONNABORTED" },
  ])("retries a temporary failure and returns the result: %o", async (fields) => {
    vi.useFakeTimers();
    try {
      getMock.mockRejectedValueOnce(failure(fields)).mockResolvedValueOnce(ok);
      const pending = queryEndpoint("institutions", {});
      await vi.runAllTimersAsync();
      await expect(pending).resolves.toMatchObject({ meta: { total: 1 } });
      expect(getMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    { fields: { status: 503 }, calls: 3, message: "FDIC API server error" },
    { fields: { code: "ECONNRESET" }, calls: 3, message: "FDIC API could not be reached" },
    { fields: { code: "ECONNABORTED" }, calls: 3, message: "FDIC API request timed out" },
    { fields: { code: "CERT_HAS_EXPIRED" }, calls: 1, message: "FDIC API request failed" },
    { fields: { status: 429, retryAfter: "60" }, calls: 1, message: "FDIC API rate limit exceeded" },
    { fields: { status: 501 }, calls: 1, message: "FDIC API error (HTTP 501)" },
    { fields: { status: 404 }, calls: 1, message: "FDIC API error (HTTP 404)" },
  ])("stops after $calls attempt(s) for $fields", async ({ fields, calls, message }) => {
    getMock.mockRejectedValue(failure(fields));
    await expectRejection(message);
    expect(getMock).toHaveBeenCalledTimes(calls);
  });

  it("waits as long as a short Retry-After asks", async () => {
    vi.useFakeTimers();
    try {
      getMock.mockRejectedValueOnce(failure({ status: 429, retryAfter: "3" })).mockResolvedValueOnce(ok);
      const pending = queryEndpoint("institutions", {});
      await vi.advanceTimersByTimeAsync(2_900);
      expect(getMock).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(200);
      await pending;
      expect(getMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not retry when a Retry-After date is too far off", async () => {
    const retryAfter = new Date(Date.now() + 60_000).toUTCString();
    getMock.mockRejectedValue(failure({ status: 429, retryAfter }));
    await expectRejection("FDIC API rate limit exceeded");
    expect(getMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    { message: "stream has been aborted", code: "ERR_BAD_RESPONSE" },
    { message: "aborted", code: "ECONNRESET" }, // compressed responses
  ])("retries when the connection drops partway through a response: $message", async ({ message, code }) => {
    vi.useFakeTimers();
    try {
      const aborted = Object.assign(createMockAxiosError(message, { status: 200 }), { code });
      getMock.mockRejectedValueOnce(aborted).mockResolvedValueOnce(ok);
      const pending = queryEndpoint("institutions", {});
      await vi.runAllTimersAsync();
      await expect(pending).resolves.toMatchObject({ meta: { total: 1 } });
    } finally {
      vi.useRealTimers();
    }
  });

  it("cuts off a retry 15 seconds after the first attempt began, even if its response has started", async () => {
    vi.useFakeTimers();
    try {
      const startedAt = Date.now();
      getMock
        .mockImplementationOnce(async () => {
          await new Promise((resolve) => setTimeout(resolve, 10_000));
          throw failure({ status: 503 });
        })
        // A response that trickles in forever, so Axios's own timeout never fires.
        .mockImplementationOnce((_url: string, { signal }: { signal: AbortSignal }) =>
          new Promise((_, reject) => {
            signal.addEventListener("abort", () => reject(new Error("canceled")));
          }),
        );
      const assertion = expect(queryEndpoint("institutions", {})).rejects.toThrow("timed out");
      await vi.runAllTimersAsync();
      await assertion;
      expect(getMock).toHaveBeenCalledTimes(2);
      expect(Date.now() - startedAt).toBe(15_000);
      // The agent gets the same signal, which closes a connection a proxy never answered.
      const { httpsAgent, signal } = getMock.mock.calls[1][1];
      expect(httpsAgent.options.signal).toBe(signal);
      expect(signal.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not retry a first attempt that took 15 seconds or more", async () => {
    vi.useFakeTimers();
    try {
      getMock.mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 15_000));
        throw failure({ code: "ECONNABORTED" });
      });
      const assertion = expect(queryEndpoint("institutions", {})).rejects.toThrow("timed out");
      await vi.runAllTimersAsync();
      await assertion;
      expect(getMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not retry when Node's built-in proxy support is on", async () => {
    const options = https.globalAgent.options as { proxyEnv?: object };
    const original = options.proxyEnv;
    options.proxyEnv = {};
    try {
      getMock.mockRejectedValue(failure({ status: 503 }));
      await expectRejection("FDIC API server error");
      expect(getMock).toHaveBeenCalledTimes(1);
    } finally {
      options.proxyEnv = original;
    }
  });

  it.each([
    { text: "HTTP/1.1 500 Internal Server Error", statusCode: 500, code: "FDIC_UPSTREAM_ERROR" },
    { text: "HTTP/1.1 429 Rate Limit Exceeded", statusCode: 429, code: "FDIC_UPSTREAM_ERROR" },
    { text: "Connection to establish proxy tunnel ended unexpectedly", code: "FDIC_UPSTREAM_ERROR" },
    { text: "HTTP/1.1 407 Proxy Authentication Required (timed out)", statusCode: 407, code: "FDIC_UNKNOWN" },
    { text: "HTTP/1.1 407 Session ended unexpectedly", statusCode: 407, code: "FDIC_UNKNOWN" },
    { text: "HTTP/1.1 500 maxContentLength size of 1", statusCode: 500, code: "FDIC_UPSTREAM_ERROR" },
    { text: "Proxy response headers exceeded 16384 bytes", code: "FDIC_UNKNOWN" },
  ])("labels a proxy refusal by its status: $text", async ({ text, statusCode, code }) => {
    getMock.mockRejectedValue(
      Object.assign(createMockAxiosError(text), { code: "ERR_PROXY_TUNNEL", cause: { statusCode } }),
    );
    const error = await queryEndpoint("institutions", {}, { retry: false }).catch((err: unknown) => err);
    expect(formatToolError(error).structuredContent).toMatchObject({
      code,
      retryable: code === "FDIC_UPSTREAM_ERROR",
    });
  });

  it("reports a cancellation during a retry as canceled, not timed out", async () => {
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      getMock
        .mockRejectedValueOnce(failure({ status: 503 }))
        .mockImplementationOnce((_url: string, { signal }: { signal: AbortSignal }) =>
          new Promise((_, reject) => {
            signal.addEventListener("abort", () => reject(new Error("canceled")));
          }),
        );
      const assertion = expect(
        queryEndpoint("institutions", {}, { signal: controller.signal }),
      ).rejects.toThrow("FDIC API request was canceled.");
      await vi.advanceTimersByTimeAsync(1_000);
      controller.abort();
      await assertion;
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops waiting to retry when the caller cancels", async () => {
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      getMock.mockRejectedValue(failure({ status: 503 }));
      const assertion = expect(
        queryEndpoint("institutions", {}, { signal: controller.signal }),
      ).rejects.toThrow("FDIC API request was canceled.");
      await vi.advanceTimersByTimeAsync(20);
      expect(vi.getTimerCount()).toBe(1);
      controller.abort();
      await assertion;
      expect(vi.getTimerCount()).toBe(0);
      expect(getMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a newer cached result when an older request fails late", async () => {
    vi.useFakeTimers();
    try {
      let failOld!: (err: Error) => void;
      getMock
        .mockReturnValueOnce(new Promise((_, reject) => { failOld = reject; }))
        .mockResolvedValueOnce(ok);
      const old = expect(queryEndpoint("institutions", {})).rejects.toThrow("HTTP 404");
      await vi.advanceTimersByTimeAsync(61_000);
      await queryEndpoint("institutions", {});
      failOld(failure({ status: 404 }));
      await old;
      await queryEndpoint("institutions", {});
      expect(getMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("maps 400 responses to a filter syntax error", async () => {
    getMock.mockRejectedValueOnce(
      createMockAxiosError("bad request", {
        status: 400,
        data: { message: "Invalid query string" },
      }),
    );

    await expect(queryEndpoint("institutions", {})).rejects.toThrow(
      'Bad request to FDIC API: Invalid query string. Check your filter syntax (use ElasticSearch query string syntax, e.g. STNAME:"California" AND ACTIVE:1).',
    );
  });

  it("maps oversized upstream responses to a clear narrowing error", async () => {
    getMock.mockRejectedValueOnce(
      createMockAxiosError("maxContentLength size of 5242880 exceeded"),
    );

    await expect(queryEndpoint("institutions", {})).rejects.toThrow(
      "FDIC API response exceeded the configured response-size limit before parsing. Narrow your filters, request fewer fields, or lower the result size and try again.",
    );
  });

  it("maps 429 responses to a rate limit error", async () => {
    getMock.mockRejectedValue(
      createMockAxiosError("too many requests", { status: 429 }),
    );

    await expectRejection(
      "FDIC API rate limit exceeded. Please wait a moment and try again.",
    );
  });

  it("maps 500 responses to a server error", async () => {
    getMock.mockRejectedValue(
      createMockAxiosError("internal server error", { status: 500 }),
    );

    await expectRejection(
      "FDIC API server error. The service may be temporarily unavailable. Try again later.",
    );
  });

  it("maps other axios errors to generic HTTP errors", async () => {
    getMock.mockRejectedValueOnce(
      createMockAxiosError("not found", { status: 404, data: { message: "Missing" } }),
    );

    await expect(queryEndpoint("institutions", {})).rejects.toThrow(
      "FDIC API error (HTTP 404): Missing",
    );
  });

  it("maps non-axios errors to unexpected errors", async () => {
    getMock.mockRejectedValueOnce(new Error("boom"));

    await expect(queryEndpoint("institutions", {})).rejects.toThrow(
      "Unexpected error calling FDIC API: Error: boom",
    );
  });

  it("extracts records from a validated FDIC response", () => {
    const response = validateFdicResponseShape("institutions", {
      data: [{ data: { CERT: 1 } }, { data: { CERT: 2 } }],
      meta: { total: 2 },
    });

    expect(extractRecords(response)).toEqual([{ CERT: 1 }, { CERT: 2 }]);
  });

  it("validates a well-formed FDIC response payload", () => {
    expect(
      validateFdicResponseShape("institutions", {
        data: [{ data: { CERT: 1 } }],
        meta: { total: 1 },
      }),
    ).toEqual({
      data: [{ data: { CERT: 1 } }],
      meta: { total: 1 },
    });
  });

  it("builds pagination metadata with next_offset when more results exist", () => {
    expect(buildPaginationInfo(10, 0, 3)).toEqual({
      total: 10,
      offset: 0,
      count: 3,
      has_more: true,
      next_offset: 3,
    });
  });

  it("omits next_offset when the page is complete", () => {
    expect(buildPaginationInfo(3, 0, 3)).toEqual({
      total: 3,
      offset: 0,
      count: 3,
      has_more: false,
    });
  });

  it("truncates oversized text and appends guidance", () => {
    expect(truncateIfNeeded("abcdef", 3)).toContain(
      "[Response truncated at 3 characters.",
    );
    expect(truncateIfNeeded("abcdef", 3)).toContain(
      "Request fewer fields, narrow your filters, or paginate with limit/offset.",
    );
  });

  it("allows context-specific truncation guidance", () => {
    expect(
      truncateIfNeeded("abcdef", 3, "Shorten the date range or reduce the cert list."),
    ).toContain("Shorten the date range or reduce the cert list.");
  });

  it("formats tool errors with MCP-compatible shape and structured error code", () => {
    const result = formatToolError(new Error("bad"));
    expect(result.content).toEqual([{ type: "text", text: "Error: bad" }]);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      code: "FDIC_UNKNOWN",
      message: "bad",
      retryable: false,
    });
  });

  it("returns the original payload when capStructuredContent is under the limit", () => {
    const payload = {
      total: 3,
      offset: 0,
      count: 3,
      has_more: false,
      institutions: [{ CERT: 1 }, { CERT: 2 }, { CERT: 3 }],
    };
    expect(capStructuredContent(payload, "institutions", 10_000)).toBe(payload);
  });

  it("re-derives pagination metadata when capStructuredContent truncates a page", () => {
    // Pad each record so the byte cap forces a partial page.
    const records = Array.from({ length: 20 }, (_, idx) => ({
      CERT: idx,
      NAME: "X".repeat(200),
    }));
    const payload = {
      total: 100,
      offset: 0,
      count: 20,
      has_more: true,
      next_offset: 20,
      institutions: records,
    };

    const capped = capStructuredContent(payload, "institutions", 1_500) as unknown as {
      total: number;
      offset: number;
      count: number;
      has_more: boolean;
      next_offset: number;
      truncated: boolean;
      upstream: { count: number; next_offset: number };
      institutions: Array<{ CERT: number }>;
    };

    expect(capped.truncated).toBe(true);
    expect(capped.has_more).toBe(true);
    expect(capped.institutions.length).toBeLessThan(records.length);
    // count and next_offset must reflect what was actually returned, not the
    // FDIC page size — otherwise a client following next_offset would skip
    // the records the byte cap dropped.
    expect(capped.count).toBe(capped.institutions.length);
    expect(capped.next_offset).toBe(capped.offset + capped.institutions.length);
    // Original upstream pagination is preserved for transparency.
    expect(capped.upstream).toEqual({ count: 20, next_offset: 20 });
  });

  it("throws FDIC_RESPONSE_TOO_LARGE when capStructuredContent cannot fit a single record", () => {
    const oversize = "X".repeat(2_000);
    const payload = {
      total: 5,
      offset: 0,
      count: 5,
      has_more: false,
      institutions: [{ CERT: 1, NAME: oversize }],
    };

    expect(() => capStructuredContent(payload, "institutions", 500)).toThrow(
      /response-size limit/,
    );

    const error = (() => {
      try {
        capStructuredContent(payload, "institutions", 500);
        return null;
      } catch (err) {
        return err as Error;
      }
    })();

    expect(error).not.toBeNull();
    expect(formatToolError(error!).structuredContent).toMatchObject({
      code: "FDIC_RESPONSE_TOO_LARGE",
      retryable: false,
    });
  });

  it("infers stable error codes from upstream messages", () => {
    expect(
      formatToolError(new Error("FDIC API rate limit exceeded.")).structuredContent,
    ).toMatchObject({ code: "FDIC_RATE_LIMIT", retryable: true });
    expect(
      formatToolError(new Error("Bad request to FDIC API: bad query"))
        .structuredContent,
    ).toMatchObject({ code: "FDIC_BAD_FILTER", retryable: false });
    expect(
      formatToolError(new Error("No institution found with CERT 99")).structuredContent,
    ).toMatchObject({ code: "FDIC_NOT_FOUND", retryable: false });
    expect(
      formatToolError(
        new Error(
          "Bank health analysis timed out after 90 seconds. Try narrowing the request scope or retrying later.",
        ),
      ).structuredContent,
    ).toMatchObject({ code: "FDIC_TIMEOUT", retryable: true });
    expect(
      formatToolError(new Error("FDIC API request was canceled.")).structuredContent,
    ).toMatchObject({ code: "FDIC_CANCELED", retryable: true });
    expect(
      formatToolError(new Error("FDIC API request timed out. Try again later.")).structuredContent,
    ).toMatchObject({ code: "FDIC_TIMEOUT", retryable: true });
    expect(
      formatToolError(new Error("FDIC API could not be reached: socket hang up")).structuredContent,
    ).toMatchObject({ code: "FDIC_UPSTREAM_ERROR", retryable: true });
    expect(
      formatToolError(new Error("Invalid field 'could not be reached'")).structuredContent,
    ).toMatchObject({ retryable: false });
    expect(
      formatToolError(new Error("FDIC API error (HTTP 501): Internal Server Error")).structuredContent,
    ).toMatchObject({ retryable: false });
  });

  it("resolves default and custom FDIC_CACHE_TTL_MS and FDIC_CACHE_MAX_ENTRIES values", () => {
    expect(resolveFdicCacheTtlMs(undefined)).toBe(60_000);
    expect(resolveFdicCacheTtlMs("")).toBe(60_000);
    expect(resolveFdicCacheTtlMs("0")).toBe(0);
    expect(resolveFdicCacheTtlMs(" 15000 ")).toBe(15_000);

    expect(resolveFdicCacheMaxEntries(undefined)).toBe(500);
    expect(resolveFdicCacheMaxEntries("   ")).toBe(500);
    expect(resolveFdicCacheMaxEntries("0")).toBe(0);
    expect(resolveFdicCacheMaxEntries("25")).toBe(25);
  });

  it("rejects invalid FDIC_CACHE_TTL_MS and FDIC_CACHE_MAX_ENTRIES values", () => {
    expect(() => resolveFdicCacheTtlMs("-1")).toThrow(
      "Invalid FDIC_CACHE_TTL_MS value: -1. Expected a non-negative integer.",
    );
    expect(() => resolveFdicCacheTtlMs("1000ms")).toThrow(
      "Invalid FDIC_CACHE_TTL_MS value: 1000ms. Expected a non-negative integer.",
    );
    expect(() => resolveFdicCacheMaxEntries("-5")).toThrow(
      "Invalid FDIC_CACHE_MAX_ENTRIES value: -5. Expected a non-negative integer.",
    );
    expect(() => resolveFdicCacheMaxEntries("10.5")).toThrow(
      "Invalid FDIC_CACHE_MAX_ENTRIES value: 10.5. Expected a non-negative integer.",
    );
  });

  it("honors FDIC_CACHE_TTL_MS and FDIC_CACHE_MAX_ENTRIES in queryEndpoint", async () => {
    const prevTtl = process.env.FDIC_CACHE_TTL_MS;
    const prevMax = process.env.FDIC_CACHE_MAX_ENTRIES;
    vi.useFakeTimers();
    try {
      process.env.FDIC_CACHE_TTL_MS = "1000";
      process.env.FDIC_CACHE_MAX_ENTRIES = "2";
      getMock.mockResolvedValue({
        data: { data: [{ data: { CERT: 1 } }], meta: { total: 1 } },
      });

      await queryEndpoint("institutions", { filters: "CERT:1" });
      await queryEndpoint("institutions", { filters: "CERT:1" });
      expect(getMock).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(1_001);
      await queryEndpoint("institutions", { filters: "CERT:1" });
      expect(getMock).toHaveBeenCalledTimes(2);

      // Exceeding max entries (2) evicts the oldest cached key.
      await queryEndpoint("institutions", { filters: "CERT:2" });
      await queryEndpoint("institutions", { filters: "CERT:3" });
      expect(getQueryCacheSize()).toBe(2);

      // Setting TTL to 0 bypasses and disables caching.
      process.env.FDIC_CACHE_TTL_MS = "0";
      await queryEndpoint("institutions", { filters: "CERT:3" });
      expect(getMock).toHaveBeenCalledTimes(5);
    } finally {
      vi.useRealTimers();
      if (prevTtl === undefined) delete process.env.FDIC_CACHE_TTL_MS;
      else process.env.FDIC_CACHE_TTL_MS = prevTtl;
      if (prevMax === undefined) delete process.env.FDIC_CACHE_MAX_ENTRIES;
      else process.env.FDIC_CACHE_MAX_ENTRIES = prevMax;
    }
  });
});
