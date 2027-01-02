import type { Request } from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";

import { createApp } from "../src/index.js";
import {
  getRequestIp,
  isBlockedIp,
  parseBlockedIpRules,
  parseTrustedProxyHops,
} from "../src/requestIdentity.js";

describe("IP block rules", () => {
  it("matches exact IPv4 and IPv6 addresses", () => {
    const rules = parseBlockedIpRules("203.0.113.10 2605:a601:8119:1800::1");

    expect(isBlockedIp("203.0.113.10", rules)).toBe(true);
    expect(isBlockedIp("203.0.113.11", rules)).toBe(false);
    expect(isBlockedIp("2605:a601:8119:1800::1", rules)).toBe(true);
    expect(isBlockedIp("2605:a601:8119:1800::2", rules)).toBe(false);
  });

  it("matches IPv4 and IPv6 CIDR ranges", () => {
    const rules = parseBlockedIpRules(
      "203.0.113.0/24,2605:a601:8119:1800::/64",
    );

    expect(isBlockedIp("203.0.113.10", rules)).toBe(true);
    expect(isBlockedIp("203.0.114.10", rules)).toBe(false);
    expect(
      isBlockedIp("2605:a601:8119:1800:b10e:b915:d83c:13e1", rules),
    ).toBe(true);
    expect(
      isBlockedIp("2605:a601:8119:1801:b10e:b915:d83c:13e1", rules),
    ).toBe(false);
  });

  it("matches IPv4-mapped IPv6 addresses against IPv4 and mapped IPv6 rules", () => {
    const ipv4Rules = parseBlockedIpRules("203.0.113.0/24");
    expect(isBlockedIp("::ffff:203.0.113.10", ipv4Rules)).toBe(true);
    expect(isBlockedIp("0:0:0:0:0:ffff:203.0.113.10", ipv4Rules)).toBe(true);
    expect(isBlockedIp("[::ffff:203.0.113.10]", ipv4Rules)).toBe(true);
    expect(isBlockedIp("::ffff:cb00:710a", ipv4Rules)).toBe(true);
    expect(isBlockedIp("::ffff:203.0.114.10", ipv4Rules)).toBe(false);
    expect(isBlockedIp("::ffff:203.99.99.99", ipv4Rules)).toBe(false);

    const mappedRules = parseBlockedIpRules("::ffff:203.0.113.0/120");
    expect(isBlockedIp("203.0.113.10", mappedRules)).toBe(true);
    expect(isBlockedIp("::ffff:203.0.113.10", mappedRules)).toBe(true);
    expect(isBlockedIp("::ffff:cb00:710a", mappedRules)).toBe(true);
    expect(isBlockedIp("203.0.114.10", mappedRules)).toBe(false);
    expect(isBlockedIp("::ffff:203.0.114.10", mappedRules)).toBe(false);

    const broadIpv6Rules = parseBlockedIpRules("::/0");
    expect(isBlockedIp("203.0.113.10", broadIpv6Rules)).toBe(false);
  });

  it("parses non-mapped IPv6 addresses with embedded dotted-quad IPv4 accurately", () => {
    const nat64Rules = parseBlockedIpRules("64:ff9b::203.0.113.0/120");
    expect(isBlockedIp("64:ff9b::203.0.113.10", nat64Rules)).toBe(true);
    expect(isBlockedIp("64:ff9b::cb00:710a", nat64Rules)).toBe(true);
    expect(isBlockedIp("64:ff9b::203.0.114.10", nat64Rules)).toBe(false);
    expect(isBlockedIp("203.0.113.10", nat64Rules)).toBe(false);

    const ipv4Rules = parseBlockedIpRules("203.0.113.0/24");
    expect(isBlockedIp("64:ff9b::203.0.113.10", ipv4Rules)).toBe(false);
  });

  it("rejects invalid blocklist entries", () => {
    expect(() => parseBlockedIpRules("not-an-ip")).toThrow(
      "Invalid MCP_BLOCKED_IPS entry: not-an-ip",
    );
    expect(() => parseBlockedIpRules("203.0.113.0/33")).toThrow(
      "Invalid MCP_BLOCKED_IPS prefix: 203.0.113.0/33",
    );
    expect(() => parseBlockedIpRules("203.0.113.0/24abc")).toThrow(
      "Invalid MCP_BLOCKED_IPS prefix: 203.0.113.0/24abc",
    );
    expect(() => parseBlockedIpRules("203.0.113.0/24/32")).toThrow(
      "Invalid MCP_BLOCKED_IPS prefix: 203.0.113.0/24/32",
    );
    expect(() => parseBlockedIpRules("203.0.113.0/")).toThrow(
      "Invalid MCP_BLOCKED_IPS prefix: 203.0.113.0/",
    );
    expect(() => parseBlockedIpRules("203.0.113.0/+24")).toThrow(
      "Invalid MCP_BLOCKED_IPS prefix: 203.0.113.0/+24",
    );
  });
});

function mockRequest(headers: Record<string, string | undefined>, ip?: string): Request {
  return {
    ip,
    get(name: string) {
      return headers[name.toLowerCase()];
    },
  } as unknown as Request;
}

describe("trusted proxy hops", () => {
  it("parses valid MCP_TRUST_PROXY_HOPS values", () => {
    expect(parseTrustedProxyHops(undefined)).toBeUndefined();
    expect(parseTrustedProxyHops("")).toBeUndefined();
    expect(parseTrustedProxyHops("   ")).toBeUndefined();
    expect(parseTrustedProxyHops("0")).toBe(0);
    expect(parseTrustedProxyHops("1")).toBe(1);
    expect(parseTrustedProxyHops(" 2 ")).toBe(2);
  });

  it("rejects invalid MCP_TRUST_PROXY_HOPS values", () => {
    expect(() => parseTrustedProxyHops("-1")).toThrow(
      "Invalid MCP_TRUST_PROXY_HOPS value",
    );
    expect(() => parseTrustedProxyHops("1.5")).toThrow(
      "Invalid MCP_TRUST_PROXY_HOPS value",
    );
    expect(() => parseTrustedProxyHops("1abc")).toThrow(
      "Invalid MCP_TRUST_PROXY_HOPS value",
    );
    expect(() => parseTrustedProxyHops("+1")).toThrow(
      "Invalid MCP_TRUST_PROXY_HOPS value",
    );
  });

  it("extracts client IP according to trustedProxyHops", () => {
    const spoofedReq = mockRequest(
      { "x-forwarded-for": "198.51.100.1, 203.0.113.10, 10.0.0.5" },
      "127.0.0.1",
    );

    // Default (unset) preserves legacy leftmost behavior.
    expect(getRequestIp(spoofedReq)).toBe("198.51.100.1");
    // 0 ignores X-Forwarded-For and uses the direct peer IP.
    expect(getRequestIp(spoofedReq, 0)).toBe("127.0.0.1");
    // 1 takes the rightmost proxy-appended IP.
    expect(getRequestIp(spoofedReq, 1)).toBe("10.0.0.5");
    // 2 skips 1 downstream proxy hop and takes the real client IP.
    expect(getRequestIp(spoofedReq, 2)).toBe("203.0.113.10");
    // Fewer entries than configured hops fails closed to the direct peer IP.
    expect(getRequestIp(spoofedReq, 4)).toBe("127.0.0.1");
  });

  it("blocks a client spoofing an earlier X-Forwarded-For entry when trustedProxyHops is 1", async () => {
    const app = createApp({
      mcpBlockedIpRules: parseBlockedIpRules("203.0.113.0/24"),
      trustedProxyHops: 1,
    });

    const response = await request(app)
      .post("/mcp")
      .set("content-type", "application/json")
      .set("accept", "application/json, text/event-stream")
      .set("x-forwarded-for", "198.51.100.99, 203.0.113.10")
      .send({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });

    expect(response.status).toBe(403);
    expect(response.body.error.message).toBe("Forbidden client IP.");
  });

  it("ignores X-Forwarded-For when trustedProxyHops is 0 and blocks direct loopback peer via IPv4 rule", async () => {
    const app = createApp({
      mcpBlockedIpRules: parseBlockedIpRules("127.0.0.1"),
      trustedProxyHops: 0,
    });

    const response = await request(app)
      .post("/mcp")
      .set("content-type", "application/json")
      .set("accept", "application/json, text/event-stream")
      .set("x-forwarded-for", "198.51.100.99")
      .send({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });

    expect(response.status).toBe(403);
    expect(response.body.error.message).toBe("Forbidden client IP.");
  });

  it("rejects invalid programmatic trustedProxyHops in createApp", () => {
    expect(() => createApp({ trustedProxyHops: -1 })).toThrow(
      "Invalid MCP_TRUST_PROXY_HOPS value",
    );
  });
});
