/**
 * Live FDIC API smoke tests via real MCP HTTP tool calls.
 *
 * These tests hit the real FDIC BankFind API through the MCP server's
 * HTTP transport, validating the full tool path: argument parsing → tool
 * registration → FDIC API call → response shaping → MCP result.
 *
 * Excluded from the default `npm test` run. Intended for:
 *   - Scheduled CI (nightly)
 *   - Manual verification before releases
 *   - Post-incident confidence checks
 *
 * Run with: npm run test:live
 *
 * Assertions are intentionally stable: they check structure and key-field
 * presence rather than exact counts or rankings that shift with quarterly
 * data refreshes. "Known bank results" is the exception: it checks figures at
 * published past quarters.
 */

import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../../src/index.js";

// Well-known stable inputs
const WELLS_FARGO_CERT = 3511;
const STABLE_REPDTE = "20231231"; // Q4 2023 — fully published

const app = createApp();
const mcpAcceptHeader = "application/json, text/event-stream";
const protocolVersion = "2026-07-28";
let nextId = 1;

/** Send an independent modern request, without initialization or session state. */
async function mcpRequest(method: string, params: Record<string, unknown> = {}) {
  const id = nextId++;
  const pending = request(app)
    .post("/mcp")
    .set("content-type", "application/json")
    .set("accept", mcpAcceptHeader)
    .set("MCP-Protocol-Version", protocolVersion)
    .set("Mcp-Method", method);
  if (typeof params.name === "string") pending.set("Mcp-Name", params.name);

  const res = await pending.send({
    jsonrpc: "2.0",
    id,
    method,
    params: {
      ...params,
      _meta: {
        "io.modelcontextprotocol/protocolVersion": protocolVersion,
        "io.modelcontextprotocol/clientInfo": {
          name: "live-smoke-test",
          version: "1.0.0",
        },
        "io.modelcontextprotocol/clientCapabilities": {},
      },
    },
  });

  expect(res.status).toBe(200);
  expect(res.headers["mcp-session-id"]).toBeUndefined();
  // Progress, when requested, shares the POST response with its terminal result.
  const messages = res.headers["content-type"]?.includes("text/event-stream")
    ? res.text.split(/\r?\n\r?\n/).flatMap((event) => {
        const data = event.split(/\r?\n/)
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart()).join("\n");
        return data ? [JSON.parse(data)] : [];
      })
    : [res.body];
  const body = messages.find((message) => message.id === id);
  expect(body).toBeDefined();
  expect(body.jsonrpc).toBe("2.0");
  expect(body.error).toBeUndefined();
  expect(body.result).toBeDefined();
  expect(body.result.resultType).toBe("complete");
  return body.result;
}

async function callTool(name: string, args: Record<string, unknown>) {
  const result = await mcpRequest("tools/call", { name, arguments: args });
  expect(result.isError, result.content?.[0]?.text).toBeFalsy();
  return result;
}

describe("Live FDIC API smoke tests", () => {
  // Increase timeout — real API calls may take a few seconds
  const TIMEOUT = 30_000;
  // The health tool has its own 90-second limit, so let it report a timeout itself.
  const ASSESS_TIMEOUT = 100_000;

  describe("Institution search", () => {
    it(
      "fdic_search_institutions returns records with expected fields",
      async () => {
        const result = await callTool("fdic_search_institutions", {
          filters: `CERT:${WELLS_FARGO_CERT}`,
          limit: 1,
        });

        // MCP tool result: content (text) + structuredContent (JSON)
        expect(result.content).toBeDefined();
        expect(Array.isArray(result.content)).toBe(true);
        expect(result.content.length).toBeGreaterThan(0);

        // Text content should be present
        const textContent = result.content.find(
          (c: { type: string }) => c.type === "text",
        );
        expect(textContent).toBeDefined();
        expect(typeof textContent.text).toBe("string");
        expect(textContent.text.length).toBeGreaterThan(0);

        // structuredContent has the parsed data
        const sc = result.structuredContent;
        expect(sc).toBeDefined();
        expect(Array.isArray(sc.institutions)).toBe(true);
        expect(sc.institutions.length).toBe(1);

        const record = sc.institutions[0];
        expect(record.CERT).toBe(WELLS_FARGO_CERT);
        expect(typeof record.NAME).toBe("string");
        expect(record.NAME.length).toBeGreaterThan(0);

        // Pagination
        expect(sc.total).toBeGreaterThan(0);
        expect(typeof sc.has_more).toBe("boolean");
      },
      TIMEOUT,
    );

    it(
      "fdic_get_institution returns a single institution profile",
      async () => {
        const result = await callTool("fdic_get_institution", {
          cert: WELLS_FARGO_CERT,
        });

        expect(result.content).toBeDefined();
        expect(result.content.length).toBeGreaterThan(0);

        const sc = result.structuredContent;
        expect(sc).toBeDefined();
        expect(sc.CERT).toBe(WELLS_FARGO_CERT);
        expect(typeof sc.NAME).toBe("string");
      },
      TIMEOUT,
    );
  });

  describe("Quarterly financials", () => {
    it(
      "fdic_search_financials returns records for a known institution and date",
      async () => {
        const result = await callTool("fdic_search_financials", {
          cert: WELLS_FARGO_CERT,
          repdte: STABLE_REPDTE,
          limit: 1,
        });

        expect(result.content).toBeDefined();

        const sc = result.structuredContent;
        expect(sc).toBeDefined();
        expect(Array.isArray(sc.financials)).toBe(true);
        expect(sc.financials.length).toBe(1);

        const record = sc.financials[0];
        expect(record.CERT).toBe(WELLS_FARGO_CERT);
        expect(record.REPDTE).toBe(STABLE_REPDTE);
        expect(typeof record.ASSET).toBe("number");
      },
      TIMEOUT,
    );
  });

  describe("Annual summary", () => {
    it(
      "fdic_search_summary returns annual aggregate records",
      async () => {
        // Summary is aggregate (not per-institution); filter by year only
        const result = await callTool("fdic_search_summary", {
          year: 2023,
          limit: 1,
        });

        expect(result.content).toBeDefined();

        const sc = result.structuredContent;
        expect(sc).toBeDefined();
        expect(Array.isArray(sc.summary)).toBe(true);
        expect(sc.summary.length).toBe(1);

        const record = sc.summary[0];
        expect(typeof record.ASSET).toBe("number");
      },
      TIMEOUT,
    );
  });

  describe("Demographics", () => {
    it(
      "fdic_search_demographics returns records with office data",
      async () => {
        const result = await callTool("fdic_search_demographics", {
          cert: WELLS_FARGO_CERT,
          repdte: STABLE_REPDTE,
          limit: 1,
        });

        expect(result.content).toBeDefined();

        const sc = result.structuredContent;
        expect(sc).toBeDefined();
        // Demographics tool uses "demographics" key
        const records = sc.demographics ?? sc.records;
        expect(Array.isArray(records)).toBe(true);
        expect(records.length).toBe(1);
      },
      TIMEOUT,
    );
  });

  describe("Analysis helper", () => {
    it(
      "fdic_analyze_bank_health returns a structured health assessment",
      async () => {
        const result = await callTool("fdic_analyze_bank_health", {
          cert: WELLS_FARGO_CERT,
          quarters: 4,
        });

        expect(result.content).toBeDefined();
        expect(result.content.length).toBeGreaterThan(0);

        // Health analysis should return text content with the assessment
        const textContent = result.content.find(
          (c: { type: string }) => c.type === "text",
        );
        expect(textContent).toBeDefined();
        expect(typeof textContent.text).toBe("string");
        expect(textContent.text.length).toBeGreaterThan(100);

        // structuredContent should contain the proxy model and legacy fields
        const sc = result.structuredContent;
        expect(sc).toBeDefined();
        expect(sc.model).toBe("public_camels_proxy_v1");
        expect(sc.composite).toBeDefined();
        expect(sc.components).toBeDefined();
        expect(sc.proxy).toBeDefined();
      },
      ASSESS_TIMEOUT,
    );
  });

  // Published past quarters for banks whose filings exercise one FDIC field rule
  // each. These catch a misread field, which structure checks cannot.
  describe("Known bank results", () => {
    async function assess(cert: number, repdte: string) {
      const args = { cert, repdte, quarters: 1 };
      return (await callTool("fdic_analyze_bank_health", args)).structuredContent.proxy;
    }
    const codes = (proxy: { risk_signals: { code: string }[] }) =>
      proxy.risk_signals.map((s) => s.code);

    it(
      "reads each capital ratio and brokered deposits from the right fields",
      async () => {
        // Citibank: every one of these ratios differs, so a swapped field shows up.
        const { key_metrics: m, capital_classification: c } = await assess(7213, "20191231");
        expect(m.tier1LeveragePct).toBeCloseTo(9.1, 1);
        expect(m.cet1RatioPct).toBeCloseTo(12.67, 1);
        expect(m.tier1RiskBasedPct).toBeCloseTo(12.88, 1);
        expect(m.totalRiskBasedPct).toBeCloseTo(15.25, 1);
        expect(m.brokeredDepositsSharePct).toBeCloseTo(6.15, 1); // of deposits; 4.57 of assets
        expect(c.category).toBe("well_capitalized");
      },
      ASSESS_TIMEOUT,
    );

    it(
      "does not treat a community bank leverage ratio filer as undercapitalized",
      async () => {
        // Jonah Bank of Wyoming: no risk-based ratios and no noncurrent loans.
        const proxy = await assess(58396, "20231231");
        expect(proxy.key_metrics.tier1LeveragePct).toBeCloseTo(9.31, 1);
        expect(proxy.key_metrics.totalRiskBasedPct).toBeNull();
        expect(proxy.key_metrics.reserveCoveragePct).toBeNull();
        expect(proxy.capital_classification.category).toBe("well_capitalized");
        expect(codes(proxy)).not.toContain("capital_undercapitalized");
        expect(codes(proxy)).not.toContain("reserve_coverage_low");
      },
      ASSESS_TIMEOUT,
    );

    it(
      "flags a bank that reports 0% capital ratios",
      async () => {
        // Rock River Bank, shortly before it failed: a real 0%, not a missing ratio.
        const proxy = await assess(15302, "20090630");
        expect(proxy.key_metrics.tier1LeveragePct).toBe(0);
        expect(proxy.key_metrics.totalRiskBasedPct).toBe(0);
        // Both fields behind Jonah's empty reserve coverage are read here.
        expect(proxy.key_metrics.reserveCoveragePct).toBeCloseTo(29.91, 1);
        expect(proxy.key_metrics.noncurrentLoansPct).toBeCloseTo(11.58, 1);
        expect(proxy.overall.band).toBe("high_risk");
        expect(codes(proxy)).toContain("capital_undercapitalized");
      },
      ASSESS_TIMEOUT,
    );
  });

  describe("MCP contract", () => {
    it(
      "tools/list includes expected tool names",
      async () => {
        const discovery = await mcpRequest("server/discover");
        expect(discovery.capabilities.tools).toBeDefined();
        const { tools } = await mcpRequest("tools/list");
        expect(Array.isArray(tools)).toBe(true);

        const toolNames = tools.map((t: { name: string }) => t.name);

        // Core search tools that must always be present
        const expectedTools = [
          "fdic_search_institutions",
          "fdic_get_institution",
          "fdic_search_financials",
          "fdic_search_summary",
          "fdic_search_sod",
          "fdic_search_demographics",
          "fdic_search_failures",
          "fdic_search_locations",
          "fdic_search_history",
          "fdic_analyze_bank_health",
        ];

        for (const name of expectedTools) {
          expect(toolNames).toContain(name);
        }
      },
      TIMEOUT,
    );
  });
});
