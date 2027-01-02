export interface RequestAbortScope {
  signal: AbortSignal;
  timedOut: () => boolean;
  cleanup: () => void;
}

export interface RequestAbortScopeOptions {
  requestSignal: AbortSignal | undefined;
  timeoutMs: number;
  timeoutLabel: string;
  timeoutGuidance?: string;
}

/**
 * Formats a consistent, user-facing timeout error (mapped to FDIC_TIMEOUT)
 * distinct from client-initiated cancellation (which carries "canceled" and
 * maps to FDIC_CANCELED).
 */
export function formatTimeoutError(
  label: string,
  timeoutMs: number,
  guidance?: string,
): Error {
  const seconds = Math.floor(timeoutMs / 1000);
  return new Error(
    guidance
      ? `${label} timed out after ${seconds} seconds. ${guidance}`
      : `${label} timed out after ${seconds} seconds. Try narrowing the request scope or retrying later.`,
  );
}

/**
 * Combines an optional MCP request abort signal with a per-tool timeout.
 * Uses a single AbortController with explicit listener cleanup so it works
 * across Node >= 20.0.0 without leaking listeners or timers.
 */
export function createRequestAbortScope(
  requestSignal: AbortSignal | undefined,
  timeoutMs: number,
): RequestAbortScope {
  const controller = new AbortController();
  let didTimeOut = false;

  if (requestSignal?.aborted) {
    controller.abort(requestSignal.reason);
    return {
      signal: controller.signal,
      timedOut: () => false,
      cleanup: () => {},
    };
  }

  const timeoutId = setTimeout(() => {
    if (!controller.signal.aborted) {
      didTimeOut = true;
      controller.abort();
    }
  }, timeoutMs);

  const onRequestAbort = () => {
    clearTimeout(timeoutId);
    controller.abort(requestSignal?.reason);
  };
  requestSignal?.addEventListener("abort", onRequestAbort, { once: true });

  return {
    signal: controller.signal,
    timedOut: () => didTimeOut,
    cleanup: () => {
      clearTimeout(timeoutId);
      requestSignal?.removeEventListener("abort", onRequestAbort);
      // Stop requests and retries still running after one of them failed.
      controller.abort();
    },
  };
}

/**
 * Runs an async operation inside a request-scoped abort/timeout boundary.
 * Guarantees listener and timer cleanup and converts internal timeouts into a
 * descriptive timeout error distinct from client-initiated cancellation.
 */
export async function withRequestAbortScope<T>(
  options: RequestAbortScopeOptions,
  fn: (scope: RequestAbortScope) => Promise<T>,
): Promise<T> {
  const scope = createRequestAbortScope(
    options.requestSignal,
    options.timeoutMs,
  );
  try {
    return await fn(scope);
  } catch (err) {
    if (scope.timedOut()) {
      throw formatTimeoutError(
        options.timeoutLabel,
        options.timeoutMs,
        options.timeoutGuidance,
      );
    }
    throw err;
  } finally {
    scope.cleanup();
  }
}
