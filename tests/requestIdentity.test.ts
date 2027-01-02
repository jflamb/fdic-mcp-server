import { describe, expect, it } from "vitest";

import { isBlockedIp, parseBlockedIpRules } from "../src/requestIdentity.js";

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
