import { describe, expect, it, vi } from "vitest";

import { ConcurrentLimiter, RateLimiter } from "../src/chatRateLimit.js";

describe("RateLimiter", () => {
  it("allows requests under the threshold", () => {
    const limiter = new RateLimiter({ maxRequests: 3, windowMs: 60_000 });

    expect(limiter.check("1.2.3.4", 1)).toBe(true);
    expect(limiter.check("1.2.3.4", 2)).toBe(true);
    expect(limiter.check("1.2.3.4", 3)).toBe(true);
  });

  it("rejects requests over the threshold", () => {
    const limiter = new RateLimiter({ maxRequests: 3, windowMs: 60_000 });

    limiter.check("1.2.3.4", 1);
    limiter.check("1.2.3.4", 2);
    limiter.check("1.2.3.4", 3);

    expect(limiter.check("1.2.3.4", 4)).toBe(false);
  });

  it("tracks keys independently", () => {
    const limiter = new RateLimiter({ maxRequests: 1, windowMs: 60_000 });

    expect(limiter.check("1.2.3.4", 1)).toBe(true);
    expect(limiter.check("1.2.3.4", 2)).toBe(false);
    expect(limiter.check("5.6.7.8", 2)).toBe(true);
  });

  it("allows requests again after the sliding window expires", () => {
    vi.useFakeTimers();
    const limiter = new RateLimiter({ maxRequests: 2, windowMs: 60_000 });

    expect(limiter.check("1.2.3.4", 1)).toBe(true);
    expect(limiter.check("1.2.3.4", 2)).toBe(true);
    expect(limiter.check("1.2.3.4", 3)).toBe(false);
    expect(limiter.check("1.2.3.4", 60_005)).toBe(true);

    vi.useRealTimers();
  });

  it("prunes expired keys after the window elapses", () => {
    const limiter = new RateLimiter({ maxRequests: 2, windowMs: 60_000 });

    expect(limiter.check("1.2.3.4", 1_000)).toBe(true);
    expect(limiter.check("5.6.7.8", 2_000)).toBe(true);
    expect(limiter.size).toBe(2);

    // After the window passes for earlier keys, a new check sweeps them.
    expect(limiter.check("9.10.11.12", 65_000)).toBe(true);
    expect(limiter.size).toBe(1);
  });

  it("caps tracked keys at maxKeys and keeps actively throttled keys", () => {
    const limiter = new RateLimiter({
      maxRequests: 1,
      windowMs: 60_000,
      maxKeys: 2,
    });

    expect(limiter.check("1.1.1.1", 10)).toBe(true);
    expect(limiter.check("2.2.2.2", 20)).toBe(true);
    // Actively throttled key gets refreshed so the idle older key is evicted first.
    expect(limiter.check("1.1.1.1", 30)).toBe(false);
    expect(limiter.check("3.3.3.3", 40)).toBe(true);

    expect(limiter.size).toBe(2);
    expect(limiter.check("1.1.1.1", 50)).toBe(false);
    expect(limiter.check("2.2.2.2", 60)).toBe(true);
    expect(limiter.size).toBe(2);
  });

  it("rejects non-positive maxKeys values", () => {
    expect(
      () => new RateLimiter({ maxRequests: 1, windowMs: 60_000, maxKeys: 0 }),
    ).toThrow("maxKeys must be a positive integer");
    expect(
      () => new RateLimiter({ maxRequests: 1, windowMs: 60_000, maxKeys: -5 }),
    ).toThrow("maxKeys must be a positive integer");
  });
});

describe("ConcurrentLimiter", () => {
  it("allows acquisitions under the threshold", () => {
    const limiter = new ConcurrentLimiter(2);

    const firstRelease = limiter.acquire("1.2.3.4");
    const secondRelease = limiter.acquire("1.2.3.4");

    expect(firstRelease).toBeTypeOf("function");
    expect(secondRelease).toBeTypeOf("function");
  });

  it("rejects acquisitions at the threshold until one is released", () => {
    const limiter = new ConcurrentLimiter(1);

    const release = limiter.acquire("1.2.3.4");

    expect(release).toBeTypeOf("function");
    expect(limiter.acquire("1.2.3.4")).toBeUndefined();

    release?.();

    expect(limiter.acquire("1.2.3.4")).toBeTypeOf("function");
  });

  it("tracks keys independently", () => {
    const limiter = new ConcurrentLimiter(1);

    expect(limiter.acquire("1.2.3.4")).toBeTypeOf("function");
    expect(limiter.acquire("1.2.3.4")).toBeUndefined();
    expect(limiter.acquire("5.6.7.8")).toBeTypeOf("function");
  });
});
