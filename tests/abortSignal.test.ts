import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createRequestAbortScope,
  formatTimeoutError,
  withRequestAbortScope,
} from "../src/tools/shared/abortSignal.js";

describe("createRequestAbortScope", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("propagates client request cancellation with timedOut() === false", () => {
    const requestController = new AbortController();
    const scope = createRequestAbortScope(requestController.signal, 30_000);

    try {
      expect(scope.signal.aborted).toBe(false);
      expect(scope.timedOut()).toBe(false);

      requestController.abort("client disconnected");

      expect(scope.signal.aborted).toBe(true);
      expect(scope.timedOut()).toBe(false);
    } finally {
      scope.cleanup();
    }
  });

  it("does not flip timedOut() to true if the timer elapses after client cancellation", () => {
    vi.useFakeTimers();
    const requestController = new AbortController();
    const scope = createRequestAbortScope(requestController.signal, 5_000);

    try {
      requestController.abort("client disconnected");
      vi.advanceTimersByTime(10_000);

      expect(scope.signal.aborted).toBe(true);
      expect(scope.timedOut()).toBe(false);
    } finally {
      scope.cleanup();
    }
  });

  it("aborts immediately when requestSignal is already aborted", () => {
    const requestController = new AbortController();
    requestController.abort("already canceled");

    const scope = createRequestAbortScope(requestController.signal, 30_000);
    expect(scope.signal.aborted).toBe(true);
    expect(scope.timedOut()).toBe(false);
    scope.cleanup();
  });

  it("marks timedOut() === true when the internal timeout fires", () => {
    vi.useFakeTimers();
    const requestController = new AbortController();
    const scope = createRequestAbortScope(requestController.signal, 5_000);

    try {
      vi.advanceTimersByTime(5_000);
      expect(scope.signal.aborted).toBe(true);
      expect(scope.timedOut()).toBe(true);
    } finally {
      scope.cleanup();
    }
  });

  it("clears the timeout and stops leftover work on cleanup()", () => {
    vi.useFakeTimers();
    const requestController = new AbortController();
    const scope = createRequestAbortScope(requestController.signal, 5_000);

    scope.cleanup();
    vi.advanceTimersByTime(10_000);
    requestController.abort();

    expect(scope.signal.aborted).toBe(true);
    expect(scope.timedOut()).toBe(false);
  });
});

describe("formatTimeoutError", () => {
  it("formats default and custom timeout guidance", () => {
    expect(formatTimeoutError("Bank health analysis", 90_000).message).toBe(
      "Bank health analysis timed out after 90 seconds. Try narrowing the request scope or retrying later.",
    );
    expect(
      formatTimeoutError("QBP Lite analysis", 90_000, "Try reducing trend_quarters.").message,
    ).toBe("QBP Lite analysis timed out after 90 seconds. Try reducing trend_quarters.");
  });
});

describe("withRequestAbortScope", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("converts internal timeouts into a descriptive timeout error distinct from cancellation", async () => {
    vi.useFakeTimers();
    const requestController = new AbortController();

    const promise = withRequestAbortScope(
      {
        requestSignal: requestController.signal,
        timeoutMs: 5_000,
        timeoutLabel: "Regional context analysis",
      },
      ({ signal }) =>
        new Promise<string>((_resolve, reject) => {
          signal.addEventListener("abort", () => {
            reject(new Error("FDIC API request was canceled."));
          });
        }),
    );

    const assertion = expect(promise).rejects.toThrow(
      "Regional context analysis timed out after 5 seconds.",
    );
    await vi.advanceTimersByTimeAsync(5_000);
    await assertion;
  });

  it("keeps the original error and stops parallel requests when one fails", async () => {
    let signal!: AbortSignal;
    await expect(
      withRequestAbortScope(
        { requestSignal: undefined, timeoutMs: 5_000, timeoutLabel: "Test" },
        async (scope) => {
          signal = scope.signal;
          await Promise.all([Promise.reject(new Error("bad filter")), new Promise(() => {})]);
        },
      ),
    ).rejects.toThrow("bad filter");
    expect(signal.aborted).toBe(true);
  });

  it("preserves client-initiated cancellation errors without converting them to timeout errors", async () => {
    const requestController = new AbortController();

    const promise = withRequestAbortScope(
      {
        requestSignal: requestController.signal,
        timeoutMs: 30_000,
        timeoutLabel: "Regional context analysis",
      },
      ({ signal }) =>
        new Promise<string>((_resolve, reject) => {
          signal.addEventListener("abort", () => {
            reject(new Error("FDIC API request was canceled."));
          });
        }),
    );

    requestController.abort("client disconnected");
    await expect(promise).rejects.toThrow("FDIC API request was canceled.");
  });

  it("preserves non-abort errors and cleans up resources", async () => {
    vi.useFakeTimers();
    const requestController = new AbortController();

    await expect(
      withRequestAbortScope(
        {
          requestSignal: requestController.signal,
          timeoutMs: 5_000,
          timeoutLabel: "Bank health analysis",
        },
        async () => {
          throw new Error("upstream 500");
        },
      ),
    ).rejects.toThrow("upstream 500");

    // Advancing timers after rejection should not leave any dangling timer
    expect(vi.getTimerCount()).toBe(0);
  });
});
