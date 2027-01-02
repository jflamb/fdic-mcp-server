const DEFAULT_MAX_KEYS = 10_000;

interface RateLimiterOptions {
  maxRequests: number;
  windowMs: number;
  maxKeys?: number;
}

export class RateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly maxKeys: number;
  private readonly hits = new Map<string, number[]>();
  private lastPruneAt: number | undefined;

  constructor(options: RateLimiterOptions) {
    const maxKeys = options.maxKeys ?? DEFAULT_MAX_KEYS;
    if (!Number.isInteger(maxKeys) || maxKeys < 1) {
      throw new Error(`maxKeys must be a positive integer. Received: ${maxKeys}`);
    }
    this.maxRequests = options.maxRequests;
    this.windowMs = options.windowMs;
    this.maxKeys = maxKeys;
  }

  get size(): number {
    return this.hits.size;
  }

  private pruneExpired(cutoff: number, now: number): void {
    for (const [key, timestamps] of this.hits.entries()) {
      const latest = timestamps[timestamps.length - 1];
      if (
        latest === undefined ||
        (latest <= cutoff && !timestamps.some((timestamp) => timestamp > cutoff))
      ) {
        this.hits.delete(key);
      }
    }
    this.lastPruneAt = now;
  }

  check(key: string, now = Date.now()): boolean {
    const cutoff = now - this.windowMs;

    if (
      this.hits.size > 0 &&
      this.lastPruneAt !== undefined &&
      now - this.lastPruneAt >= this.windowMs
    ) {
      this.pruneExpired(cutoff, now);
    }

    const timestamps = this.hits.get(key) ?? [];
    const recent = timestamps.filter((timestamp) => timestamp > cutoff);

    if (recent.length >= this.maxRequests) {
      this.hits.delete(key);
      this.hits.set(key, recent);
      return false;
    }

    if (!this.hits.has(key) && this.hits.size >= this.maxKeys) {
      const oldestKey = this.hits.keys().next().value;
      if (oldestKey !== undefined) {
        this.hits.delete(oldestKey);
      }
    }

    recent.push(now);
    this.hits.delete(key);
    this.hits.set(key, recent);
    if (this.lastPruneAt === undefined) {
      this.lastPruneAt = now;
    }
    return true;
  }
}

export class ConcurrentLimiter {
  private readonly maxConcurrent: number;
  private readonly active = new Map<string, number>();

  constructor(maxConcurrent: number) {
    this.maxConcurrent = maxConcurrent;
  }

  acquire(key: string): (() => void) | undefined {
    const current = this.active.get(key) ?? 0;
    if (current >= this.maxConcurrent) {
      return undefined;
    }

    this.active.set(key, current + 1);

    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;

      const latest = this.active.get(key) ?? 0;
      if (latest <= 1) {
        this.active.delete(key);
        return;
      }

      this.active.set(key, latest - 1);
    };
  }
}
