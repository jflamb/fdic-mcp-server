import { afterEach, describe, expect, it, vi } from "vitest";
import { createRequestAbortScope } from "../src/tools/shared/abortSignal.js";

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

  it("detaches the listener and clears the timeout on cleanup()", () => {
    vi.useFakeTimers();
    const requestController = new AbortController();
    const scope = createRequestAbortScope(requestController.signal, 5_000);

    scope.cleanup();
    vi.advanceTimersByTime(10_000);
    requestController.abort();

    expect(scope.signal.aborted).toBe(false);
    expect(scope.timedOut()).toBe(false);
  });
});
