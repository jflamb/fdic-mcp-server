import type { Request } from "express";
import { isIP } from "node:net";

export interface IpBlockRule {
  raw: string;
  version: 4 | 6;
  address: bigint;
  prefixLength: number;
}

export function parseTrustedProxyHops(
  rawValue: string | undefined,
): number | undefined {
  if (rawValue === undefined || rawValue.trim().length === 0) {
    return undefined;
  }

  const trimmed = rawValue.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(
      `Invalid MCP_TRUST_PROXY_HOPS value: ${rawValue}. Expected a non-negative integer.`,
    );
  }

  const hops = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(hops)) {
    throw new Error(
      `Invalid MCP_TRUST_PROXY_HOPS value: ${rawValue}. Expected a non-negative integer.`,
    );
  }

  return hops;
}

export function getRequestIp(
  req: Request,
  trustedProxyHops?: number,
): string {
  if (trustedProxyHops === 0) {
    return req.ip || "unknown";
  }

  const forwarded = req.get("x-forwarded-for");
  if (forwarded) {
    if (trustedProxyHops !== undefined && trustedProxyHops > 0) {
      const entries = forwarded
        .split(",")
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0);
      return entries[entries.length - trustedProxyHops] || req.ip || "unknown";
    }

    return forwarded.split(",")[0]?.trim() || req.ip || "unknown";
  }

  return req.ip || "unknown";
}

export function parseBlockedIpRules(rawRules: string | undefined): IpBlockRule[] {
  if (!rawRules) {
    return [];
  }

  return rawRules
    .split(/[\s,]+/)
    .map((rule) => rule.trim())
    .filter((rule) => rule.length > 0)
    .map(parseBlockedIpRule);
}

const IPV4_MAPPED_PREFIX = 0xffffn;
const IPV4_MASK = 0xffffffffn;

export function isBlockedIp(ip: string, rules: IpBlockRule[]): boolean {
  const parsedIp = parseIpAddress(ip);
  if (!parsedIp) {
    return false;
  }

  return rules.some((rule) => {
    if (rule.version === parsedIp.version) {
      return matchesPrefix(
        parsedIp.address,
        rule.address,
        rule.version === 4 ? 32n : 128n,
        rule.prefixLength,
      );
    }

    if (rule.version === 4 && parsedIp.version === 6) {
      const mappedIpv4 = extractMappedIpv4(parsedIp.address);
      return (
        mappedIpv4 !== undefined &&
        matchesPrefix(mappedIpv4, rule.address, 32n, rule.prefixLength)
      );
    }

    if (rule.version === 6 && parsedIp.version === 4 && rule.prefixLength >= 96) {
      const mappedRuleIpv4 = extractMappedIpv4(rule.address);
      return (
        mappedRuleIpv4 !== undefined &&
        matchesPrefix(
          parsedIp.address,
          mappedRuleIpv4,
          32n,
          rule.prefixLength - 96,
        )
      );
    }

    return false;
  });
}

function matchesPrefix(
  address: bigint,
  ruleAddress: bigint,
  totalBits: bigint,
  prefixLength: number,
): boolean {
  const hostBits = totalBits - BigInt(prefixLength);
  const mask = ((1n << totalBits) - 1n) ^ ((1n << hostBits) - 1n);
  return (address & mask) === (ruleAddress & mask);
}

function extractMappedIpv4(ipv6Address: bigint): bigint | undefined {
  return ipv6Address >> 32n === IPV4_MAPPED_PREFIX
    ? ipv6Address & IPV4_MASK
    : undefined;
}

function parseBlockedIpRule(rawRule: string): IpBlockRule {
  const parts = rawRule.split("/");
  if (parts.length > 2) {
    throw new Error(`Invalid MCP_BLOCKED_IPS prefix: ${rawRule}`);
  }

  const [rawIp, rawPrefix] = parts;
  const parsedIp = parseIpAddress(rawIp);
  if (!parsedIp) {
    throw new Error(`Invalid MCP_BLOCKED_IPS entry: ${rawRule}`);
  }

  const maxPrefix = parsedIp.version === 4 ? 32 : 128;
  if (rawPrefix !== undefined && !/^\d+$/.test(rawPrefix)) {
    throw new Error(`Invalid MCP_BLOCKED_IPS prefix: ${rawRule}`);
  }

  const prefixLength =
    rawPrefix === undefined ? maxPrefix : Number.parseInt(rawPrefix, 10);
  if (
    !Number.isInteger(prefixLength) ||
    prefixLength < 0 ||
    prefixLength > maxPrefix
  ) {
    throw new Error(`Invalid MCP_BLOCKED_IPS prefix: ${rawRule}`);
  }

  return {
    raw: rawRule,
    version: parsedIp.version,
    address: parsedIp.address,
    prefixLength,
  };
}

function parseIpAddress(ip: string | undefined): { version: 4 | 6; address: bigint } | undefined {
  if (!ip) {
    return undefined;
  }

  const normalizedIp = ip.trim().replace(/^\[/, "").replace(/\]$/, "");
  const version = isIP(normalizedIp);
  if (version === 4) {
    return { version, address: parseIpv4(normalizedIp) };
  }
  if (version === 6) {
    return { version, address: parseIpv6(normalizedIp) };
  }

  return undefined;
}

function parseIpv4(ip: string): bigint {
  return ip
    .split(".")
    .map((part) => Number.parseInt(part, 10))
    .reduce((value, octet) => (value << 8n) + BigInt(octet), 0n);
}

function parseIpv6(ip: string): bigint {
  const [headRaw, tailRaw] = ip.toLowerCase().split("::", 2);
  const head = parseIpv6Hextets(headRaw);
  const tail = tailRaw === undefined ? [] : parseIpv6Hextets(tailRaw);
  const missing = 8 - head.length - tail.length;
  const hextets =
    tailRaw === undefined
      ? head
      : [...head, ...Array.from({ length: missing }, () => 0), ...tail];

  return hextets.reduce(
    (value, hextet) => (value << 16n) + BigInt(hextet),
    0n,
  );
}

function parseIpv6Hextets(raw: string | undefined): number[] {
  if (!raw) {
    return [];
  }

  const hextets: number[] = [];
  for (const part of raw.split(":")) {
    if (part.includes(".")) {
      const octets = part.split(".").map((octet) => Number.parseInt(octet, 10));
      hextets.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
    } else {
      hextets.push(Number.parseInt(part, 16));
    }
  }
  return hextets;
}
