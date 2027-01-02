# Technical Specification

Repository reference for the MCP server contract: supported transports, exposed tools, output shape, data constraints, and explicit non-goals.

## Purpose

`fdic-mcp-server` exposes public FDIC BankFind Suite datasets through MCP tools so LLM hosts can search institutions, retrieve records, and perform common multi-bank analysis without custom FDIC API integration.

## Supported Transports

- stdio for local MCP hosts
- Streamable HTTP (`POST /mcp`) for remote MCP hosts (legacy HTTP+SSE is deprecated in MCP `2026-07-28` and unsupported)

## Tool Surface

Core search and lookup tools:

- `fdic_search_institutions`
- `fdic_get_institution`
- `fdic_search_failures`
- `fdic_get_institution_failure`
- `fdic_search_locations`
- `fdic_search_history`
- `fdic_search_financials`
- `fdic_search_summary`
- `fdic_search_sod`
- `fdic_search_demographics`

Server-side analysis tools:

- `fdic_compare_bank_snapshots`
- `fdic_peer_group_analysis`
- `fdic_qbp_lite_data`

Health and risk analysis tools:

- `fdic_analyze_bank_health`
- `fdic_ubpr_analysis`
- `fdic_compare_peer_health`
- `fdic_detect_risk_signals`
- `fdic_analyze_credit_concentration`
- `fdic_analyze_funding_profile`
- `fdic_analyze_securities_portfolio`

Geographic and market tools:

- `fdic_franchise_footprint`
- `fdic_market_share_analysis`

Entity tools:

- `fdic_holding_company_profile`
- `fdic_regional_context`

## Resource Surface

The server also exposes MCP `resources` for endpoint field discovery:

- `fdic://schemas/index` for the schema index
- `fdic://schemas/{endpoint}` for one machine-readable field catalog per FDIC endpoint

Clients and agents should use these resources to discover valid endpoint-specific `fields` and `sort_by` values before composing search requests.

## Data Contracts

All tools return:

- `content` for human-readable summaries
- `structuredContent` for machine-readable output

Contract stability matters because MCP clients may automate against either or both shapes.

## HTTP Transport Notes

- The Streamable HTTP MCP endpoint is served at `POST /mcp` only (legacy HTTP+SSE is deprecated in MCP `2026-07-28` and is not supported).
- MCP `2026-07-28` requests carry per-request protocol metadata and require no initialization or session identifier. SDK v2 compatibility handling also supports older clients.
- `server/discover` advertises `capabilities.extensions["io.modelcontextprotocol/ui"]` when the deep-dive widget profile (`all` or `chatgpt`) is active, and emits SEP-2549 public cache hints (`ttlMs: 300000`, `cacheScope: "public"`) on discovery (`server/discover`), list (`tools/list`, `prompts/list`, `resources/list`, `resources/templates/list`), and `resources/read` results.
- Each HTTP request uses a fresh server instance; multiple instances need no session affinity.
- Progress notifications stream on the originating POST response. Standalone GET streams and DELETE session teardown are unsupported (405).
- Inbound JSON request bodies are limited to 100 KiB; compressed HTTP request bodies (`Content-Encoding` other than `identity`) are rejected with HTTP `415` (`inflate: false`).
- Client disconnects and MCP request cancellations propagate via `AbortSignal` to in-flight FDIC and FRED calls (distinct from internal analysis timeouts).
- Local HTTP runs bind to `127.0.0.1` by default unless `HOST` is set.
- `ALLOWED_HOSTS` validates hostnames (defaults: `localhost`, `127.0.0.1`, `[::1]`); `ALLOWED_ORIGINS` validates exact browser origins. Neither control provides authentication.
- `MCP_RATE_LIMIT_MAX_REQUESTS_PER_MINUTE` and `MCP_BLOCKED_IPS` continue to apply. Session and standalone-stream controls are retired.
- `FDIC_MAX_RESPONSE_BYTES` controls the upstream FDIC response-size guard.

## FDIC Data Constraints

- Financial and demographics datasets are quarterly and use `REPDTE` in `YYYYMMDD`.
- Summary data is annual and uses `YEAR`.
- Summary of Deposits data is annual branch-level data as of June 30.
- Monetary values are generally reported in thousands of dollars.
- `CERT` is the stable institution identifier used across datasets.

## Public Off-Site Proxy Model

The analysis tools use a shared `public_camels_proxy_v1` model that:

- Scores institutions on a 1-4 scale across five components: capital, asset quality, earnings, liquidity/funding, and sensitivity proxy
- Includes PCA-style capital categorization using official regulatory thresholds
- Adds a management overlay (normal / watch / elevated_concern) based on multi-factor pattern detection
- Provides risk signals with standardized codes and neutral, supervisory-safe language
- Records metric provenance and data-quality flags

**Output shape varies by tool:**

| Tool | Proxy in `structuredContent` | Rationale |
|------|------------------------------|-----------|
| `fdic_analyze_bank_health` | Full `ProxyAssessment` object under `proxy` | Single-institution deep analysis |
| `fdic_compare_peer_health` | Per-institution `proxy_score` + `proxy_band` summary; full `ProxyAssessment` under `proxy` only for the subject cert (or `null`) | Bulk comparison — full proxy per institution would bloat response |
| `fdic_detect_risk_signals` | `proxy: null`; signals derived from the proxy engine internally, surfaced as per-institution `signals[]` | Screening tool — the proxy engine drives signal generation but the output is signal-shaped, not assessment-shaped |

All three tools include `model: "public_camels_proxy_v1"` and `official_status` at the top level of `structuredContent` to identify the analytical framework.

**Important:** This is a public-data analytical proxy — not an official CAMELS rating or confidential supervisory conclusion. The Management (M) component is not scored directly; it appears only as a pattern-based overlay.

## Plugin Skills

The plugin ships four workflow skills and one conventions skill under `skills/`, for Claude Code and Codex:

| Skill | Description |
|-------|-------------|
| `fdic-bank-deep-dive` | Chains nine MCP tools into a ten-section narrative report for a single institution. Accepts a bank name or CERT number and an optional quarter-end `repdte`. For inactive institutions, derives the analysis date from the institution's last reported `REPDTE`. |
| `fdic-examiner-overlay` | Layers examiner inputs onto the public CAMELS proxy baseline, with bounded adjustments and a confirmation step. |
| `fdic-failure-forensics` | Reconstructs the pre-failure timeline of a failed institution. |
| `fdic-portfolio-surveillance` | Screens a group of institutions into a ranked watchlist. |
| `fdic-mcp-server` | FDIC date, unit, and identifier conventions for using the tools. |

Skills are prompt documents — not server-side code — and are versioned alongside the MCP tools they depend on.

## Input Contract Notes

`fdic_market_share_analysis` accepts a geographic market through one of two mutually exclusive paths:

- `msa` (number): numeric FDIC MSABR code (e.g., `19100` for Dallas-Fort Worth-Arlington). Use `fdic_search_sod` to look up MSABR codes by state or institution.
- `city` (string) + `state` (string): city name and two-letter state code.

The former `msa` (string name) and `county` parameters are no longer supported; the FDIC SOD endpoint no longer accepts `MSANAMEBR` or `CNTYBR` as filter fields.

## Non-Goals

- No private credentials or API keys
- No proprietary data enrichment outside the FDIC public API
- No breaking tool-contract changes without explicit coordination
