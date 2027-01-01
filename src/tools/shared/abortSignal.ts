/**
 * Combines an optional MCP request abort signal with a per-tool timeout.
 * Uses a single AbortController with explicit listener cleanup so it works
 * across Node >= 20.0.0 without leaking listeners or timers.
 */
export function createRequestAbortScope(
  requestSignal: AbortSignal | undefined,
  timeoutMs: number,
): { signal: AbortSignal; timedOut: () => boolean; cleanup: () => void } {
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

  const onRequestAbort = () => controller.abort(requestSignal?.reason);
  requestSignal?.addEventListener("abort", onRequestAbort, { once: true });
  const timeoutId = setTimeout(() => {
    didTimeOut = true;
    controller.abort();
  }, timeoutMs);

  return {
    signal: controller.signal,
    timedOut: () => didTimeOut,
    cleanup: () => {
      clearTimeout(timeoutId);
      requestSignal?.removeEventListener("abort", onRequestAbort);
    },
  };
}
