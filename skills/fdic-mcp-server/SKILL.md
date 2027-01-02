---
name: fdic-mcp-server
description: >
  End-user FDIC BankFind MCP Server conventions and tool-selection guide for
  querying FDIC-insured institutions, Call Report financials, Summary of
  Deposits, bank failures, QBP aggregates, and multi-bank analysis workflows.
---

# FDIC BankFind MCP Server Conventions

Use these conventions whenever answering banking questions with the FDIC BankFind MCP server.

## Institution Identity (`CERT`)

- **`CERT` is the stable FDIC institution identifier** across every dataset (`institutions`, `financials`, `summary`, `sod`, `locations`, `history`, `failures`, `demographics`).
- Always resolve an institution name to a confirmed `CERT` via `fdic_search_institutions` before calling downstream financial or analysis tools. If multiple institutions match a name, ask the user to disambiguate instead of guessing.
- Check the `ACTIVE` field (`1` = active, `0` = inactive/closed). For inactive institutions, warn the user and derive the historical report date from the institution record's `REPDTE` rather than today's date.

## Date-Basis Rules

FDIC datasets use different reporting cadences. Always state exact dates (never vague phrases like "the latest period") and **never mix quarterly financial snapshots with annual branch or summary data without stating each section's date basis explicitly**.

| Dataset / Tool Group | Date Field | Format | Cadence | Notes |
|---|---|---|---|---|
| Financials & UBPR (`fdic_search_financials`, analysis tools) | `REPDTE` | `YYYYMMDD` | Quarterly (`0331`, `0630`, `0930`, `1231`) | Analysis tools default to the latest published quarter when `repdte` is omitted; `fdic_search_financials` returns multi-quarter rows unless `repdte` (or `sort_by: "REPDTE"` with `limit: 1`) is specified |
| Demographics (`fdic_search_demographics`) | `REPDTE` | `YYYYMMDD` | Quarterly | Same quarter-end alignment as financials |
| Financial Summary (`fdic_search_summary`) | `YEAR` | `YYYY` | Annual | Historical annual aggregates |
| Summary of Deposits (`fdic_search_sod`) | `YEAR` | `YYYY` | Annual (as of **June 30**) | Authoritative source for branch counts and branch-level deposits |
| Failures (`fdic_search_failures`, `fdic_get_institution_failure`) | `FAILDATE` | `YYYY-MM-DD` | Event-based | Use last quarter-end on or before `FAILDATE` for pre-failure financials |
| Institution Profile (`fdic_get_institution`) | n/a | n/a | Current snapshot | Not date-scoped; `REPDTE` on the record is `MM/DD/YYYY` (convert to `YYYYMMDD` before querying financials) |

- Include an explicit staleness caveat whenever the effective report date is more than 120 days before the analysis date.
- Distinguish **no data** (zero records returned), **not applicable** (structurally immaterial), and **tool error** rather than collapsing them into "n/a".

## Units & Analytical Disclaimers

- **Dollar amounts are reported in thousands of dollars (`$K`)** unless explicitly converted (`ASSET`, `DEP`, `NETINC`, `EQ`, `LNLSNET`, `COST`, `QBFASSET`, `QBFDEP`, etc.). Preserve `$K` or state any conversion to dollars, millions, or billions explicitly.
- **Ratio fields** such as `ROA`, `ROE`, and `NETNIM` are reported as percentages.
- **Analytical proxy disclaimer:** Scores and risk flags from `fdic_analyze_bank_health`, `fdic_compare_peer_health`, and `fdic_detect_risk_signals` come from `public_camels_proxy_v1` using public FDIC data. They are analytical proxies, **not** official regulatory CAMELS ratings or confidential supervisory determinations.

## Runtime Schema Discovery

- FDIC field names and filter clauses are **case-sensitive**.
- Discover valid endpoint fields and sortable columns at runtime through the server's MCP resources instead of guessing field names:
  - `fdic://schemas/index` — index of all 8 FDIC endpoint catalogs
  - `fdic://schemas/<endpoint>` — field metadata and sort fields for `institutions`, `failures`, `locations`, `history`, `summary`, `financials`, `sod`, or `demographics`

## Tool Selection & Profiles (`FDIC_MCP_PROFILE`)

Choose the narrowest tool surface that answers the user's question:

- **Core dataset lookup & search (`core` profile):**
  - `fdic_search_institutions`, `fdic_get_institution` — find institutions, confirm `CERT`, check `ACTIVE` status
  - `fdic_search_financials`, `fdic_search_summary`, `fdic_search_demographics` — quarterly Call Reports, annual summaries, and market-structure demographics
  - `fdic_search_sod`, `fdic_search_locations` — annual June 30 branch deposits/counts (use SOD for branch deposit metrics) and office locations
  - `fdic_search_history`, `fdic_search_failures`, `fdic_get_institution_failure` — structural events (mergers, charter changes) and failed-bank resolution records
- **Server-side analysis & QBP (`analysis` profile):**
  - Single-bank diagnostics: `fdic_analyze_bank_health`, `fdic_ubpr_analysis`, `fdic_analyze_credit_concentration`, `fdic_analyze_funding_profile`, `fdic_analyze_securities_portfolio`, `fdic_franchise_footprint`, `fdic_holding_company_profile`, `fdic_regional_context`
  - Multi-bank screening & benchmarking: `fdic_compare_bank_snapshots`, `fdic_peer_group_analysis`, `fdic_compare_peer_health`, `fdic_detect_risk_signals`, `fdic_market_share_analysis`
  - Quarterly Banking Profile aggregates: `fdic_qbp_lite_data` for industry-wide and community-bank QBP executive snapshots, trend series, credit quality, and capital ratios
- **Retrieval aliases (`chatgpt-aliases` / `chatgpt` profile):**
  - `fdic_search` and `fdic_fetch` provide citation-style search and fetch across institutions, failures, branches, and schema docs.
  - The plugin configures `FDIC_MCP_PROFILE=core,analysis,chatgpt-aliases,prompts,resources`, exposing namespaced `fdic_search` and `fdic_fetch` (omitting un-prefixed `search`/`fetch` to avoid collisions with other connectors). Narrow or expand `FDIC_MCP_PROFILE` (`all`, `core`, `analysis`, `chatgpt`, `chatgpt-canonical`, `chatgpt-aliases`, `prompts`, `resources`) if a custom host configuration is needed.

## Bundled Workflows

Use the plugin's workflow skills (or the matching, shorter MCP Prompts) for structured multi-tool reports. In Claude Code, type the `/` name below. In Codex, type `$` and choose the same name:

| Workflow | MCP Prompt | When to Use |
|---|---|---|
| `/fdic-bank-deep-dive` | `bank_deep_dive` | Comprehensive single-institution report (health, UBPR, peers, credit, funding, securities, franchise, regional context) |
| `/fdic-failure-forensics` | `failure_forensics` | Retrospective pre-failure timeline, earliest public-data warning signals, and failure drivers |
| `/fdic-portfolio-surveillance` | `portfolio_surveillance` | Cohort screening by state, asset range, or `CERT` list into `Escalate` / `Monitor` / `No Immediate Concern` tiers |
| `/fdic-examiner-overlay` | `examiner_overlay` | Layer qualitative analyst notes onto the `public_camels_proxy_v1` baseline with explicit provenance separation |
