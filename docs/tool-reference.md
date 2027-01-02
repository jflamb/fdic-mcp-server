---
title: Tool Reference
nav_group: prompting
kicker: Reference
summary: Quick reference for all MCP tools — what each does, when to use it, and key notes on inputs and data basis.
breadcrumbs:
  - title: Overview
    url: /
  - title: Prompting
    url: /prompting/
---

This page is a reference for the MCP tools provided by this server. All tools work in **any MCP client**, including Claude, ChatGPT, Codex, Gemini CLI, and GitHub Copilot CLI.

For guided workflows that combine several tools, see [Skills and Workflows]({{ '/skills/' | relative_url }}). For help choosing between tools and skills, see [Choose a Workflow]({{ '/choose-a-workflow/' | relative_url }}).

## Search and Lookup Tools

| Tool | Use It When | Notes |
|------|-------------|-------|
| `search` / `fdic_search` | You need citation-friendly retrieval results across institutions, failures, branches, or schema docs | `search` matches ChatGPT's retrieval contract; `fdic_search` is the namespaced alias for multi-connector clients (selectable via `FDIC_MCP_PROFILE`) |
| `fetch` / `fdic_fetch` | You need full citation text for an item returned by `search` / `fdic_search` | Accepts ids such as `institution:<CERT>`, `failure:<CERT>`, `branch:<UNINUM>`, and `schema:<endpoint>` |
| `fdic_search_institutions` | You need institution search results by name, state, status, asset size, or other details | Good default entry point for bank discovery |
| `fdic_get_institution` | You already know the FDIC `CERT` and need one institution record | Best for direct bank lookup |
| `fdic_search_failures` | You need failed-bank records, failure dates, costs, or resolution details | Use when the question is specifically about bank failures |
| `fdic_get_institution_failure` | You already know the failed institution `CERT` and want a direct lookup | Best for one failed-bank record |
| `fdic_search_locations` | You need branch or office locations for one bank or a geography | Useful for office-level footprint questions |
| `fdic_search_history` | You need structural-change records such as mergers or name changes | Use when the question is about institution history |

## Financial and Deposit Datasets

| Tool | Use It When | Data Cadence |
|------|-------------|--------------|
| `fdic_search_financials` | You need quarterly Call Report data | **Quarterly** — identified by `REPDTE` (YYYYMMDD). Quarter-end dates: 0331, 0630, 0930, 1231. |
| `fdic_search_summary` | You need annual summary data | **Annual** — identified by `YEAR`. Different from branch-level SOD data. |
| `fdic_search_sod` | You need Summary of Deposits branch-level deposit data | **Annual** — as of June 30 each year. Branch-level, not institution-level. |
| `fdic_search_demographics` | You need quarterly demographics or market-structure fields, including office counts | **Quarterly** — useful for office-count comparisons and geography context. |

All financial amounts are in **thousands of dollars** unless otherwise noted.

## Analysis Tools

| Tool | Use It When | Notes |
|------|-------------|-------|
| `fdic_compare_bank_snapshots` | You want to compare multiple banks across two quarterly report dates or over a quarterly time series | Best for growth, profitability, branch-count, and trend analysis |
| `fdic_peer_group_analysis` | You want to benchmark one institution against a peer group at a single report date | Best for ranking a bank against comparable institutions. Auto-derives peer criteria from the subject's asset size and charter class. |
| `fdic_qbp_lite_data` | You want chart-ready data for a concise QBP Lite report | Aggregates public quarterly BankFind financials into executive snapshot metrics, trend series, portfolio credit-quality data, capital ratios, community-bank comparisons, and explicit exclusions for non-reproducible QBP items. |

## Health and Risk Analysis Tools

| Tool | Use It When | Notes |
|------|-------------|-------|
| `fdic_analyze_bank_health` | You want a CAMELS-style health assessment for a single institution | `public_camels_proxy_v1` assessment with overall band, PCA capital categorization, management overlay, and trend analysis |
| `fdic_show_bank_deep_dive` | You want a ChatGPT app dashboard for a single institution | Returns dashboard-ready structured content and links to the embedded Bank Deep Dive widget |
| `fdic_compare_peer_health` | You want to rank a group of institutions by health scores | Ranks peers by proxy score or by one component, with percentiles and outlier flags for the subject institution. See [Partial ratings](#partial-ratings) |
| `fdic_detect_risk_signals` | You want to scan institutions for early warning indicators | Flags critical and warning-level issues with standardized signal codes |

**Capital ratios:** Many community banks elect the community bank leverage ratio (CBLR) and report only a leverage ratio. Their risk-based ratios show as not reported, and they count as well capitalized while leverage stays above the floor of the rule's grace period: 7% now, and 7% to 8% in earlier periods ([12 CFR 324.12](https://www.ecfr.gov/current/title-12/section-324.12)). Public data doesn't show when a grace period started, so its time limit isn't applied. Report dates before 2015 use the thresholds in force then. The capital category is an estimate from public data, not a supervisory determination.

### Partial ratings

Some banks, such as U.S. branches of foreign banks, do not report enough data to rate every component. For those banks:

- Unrated components are listed in `unrated_components`. Their ratings and scores are `null` wherever they appear:
  - `fdic_compare_peer_health`: `institutions[].component_ratings`, and `score` and `legacy_rating` in `proxy_summary.components[]`
  - `fdic_analyze_bank_health`: `components[].rating`
  - both tools: `score` and `legacy_rating` in `proxy.component_assessment`
- In `fdic_analyze_bank_health`, `components[].metrics[].rating` is `null` for each metric that was not reported. A component can be unrated even if some of its metrics are rated.
- `fdic_detect_risk_signals` lists every partially rated bank it scanned in `partially_rated_certs`, and every bank with checks that could not run in `unchecked_signal_certs`, including banks beyond `limit`.
- The overall score is the weighted average of the components that were rated.
- The overall band is never `strong`, whatever the score.
- `fdic_compare_peer_health` lists partial ratings after complete ones when it ranks by `composite`. When it ranks by one component, only banks without that rating are left unranked.

These tools produce analytical assessments based on public financial data. They are **not** official regulatory CAMELS ratings or confidential supervisory conclusions.

## Credit, Funding, and Securities Detail Tools

| Tool | Use It When | Notes |
|------|-------------|-------|
| `fdic_analyze_credit_concentration` | You want loan portfolio composition and CRE concentration risk | Flags CRE and construction concentrations per interagency guidance thresholds (300% / 100% of capital) |
| `fdic_analyze_funding_profile` | You want deposit composition, wholesale funding reliance, and liquidity metrics | Flags brokered deposit reliance, low core deposits, and FHLB dependence |
| `fdic_analyze_securities_portfolio` | You want securities holdings breakdown and concentration risk | Flags high securities-to-assets, securities-to-capital, and MBS concentration |

## UBPR-Equivalent Analysis

| Tool | Use It When | Notes |
|------|-------------|-------|
| `fdic_ubpr_analysis` | You want a comprehensive ratio report with summary, loan mix, capital, liquidity, and growth rates | Computes UBPR-equivalent ratios from Call Report data. Not official FFIEC UBPR output. |

## Market Share and Franchise Tools

| Tool | Use It When | Notes |
|------|-------------|-------|
| `fdic_market_share_analysis` | You want deposit market share and HHI concentration for an MSA or city market | Requires a numeric `MSABR` code or city + state. Uses annual SOD data. Use `fdic_search_sod` to look up MSABR codes. |
| `fdic_franchise_footprint` | You want one institution's branch network across all its markets | Shows deposit totals and branch counts grouped by MSA from SOD data |

## Holding Company Tools

| Tool | Use It When | Notes |
|------|-------------|-------|
| `fdic_holding_company_profile` | You want all subsidiaries under a holding company with aggregated financials | Look up by HC name or any subsidiary CERT |

## Regional Economic Context

| Tool | Use It When | Notes |
|------|-------------|-------|
| `fdic_regional_context` | You want macro/regional economic context for a bank's operating environment | Uses FRED data for unemployment and rate trends. Set `FRED_API_KEY` to get this data; without it, the tool says economic data is unavailable. |

## MCP Prompts

In addition to tools, the server registers four guided workflow prompts for any MCP client that supports MCP Prompts (enabled by default and controlled by the `prompts` profile token):

| Prompt | Arguments | Purpose |
|--------|-----------|---------|
| `bank_deep_dive` | `bank` (required), `repdte` (optional `YYYYMMDD`) | Single-institution analysis chaining health, UBPR ratios, peers, credit, funding, securities, franchise, and regional context |
| `failure_forensics` | `bank` (required), `lookback_quarters` (optional, default `12`) | Pre-failure financial timeline and earliest public-data warning signals for a failed institution |
| `portfolio_surveillance` | `scope` (required: `state:XX`, `asset_min:...,asset_max:...`, or `certs:...`), `repdte` (optional) | Cohort screening and tiered watchlist (`Escalate`, `Monitor`, `No Immediate Concern`) |
| `examiner_overlay` | `bank` (required), `qualitative_notes` (optional) | Blends qualitative analyst notes onto the `public_camels_proxy_v1` baseline with explicit provenance separation |

## MCP Resources

The server exposes machine-readable resources (enabled by default; schema resources are controlled by the `resources` profile token and the widget resource by `chatgpt` / `all`):

| Resource | URI | Description |
|----------|-----|-------------|
| `fdic-schema-index` | `fdic://schemas/index` | Index of all 8 FDIC endpoint field catalogs exposed by the server |
| `fdic-schema-<endpoint>` | `fdic://schemas/<endpoint>` | Field metadata and sort fields for each endpoint (`institutions`, `failures`, `locations`, `history`, `summary`, `financials`, `sod`, `demographics`) |
| `fdic-bank-deep-dive-widget` | `ui://widget/fdic-bank-deep-dive-v1.html` | Embedded ChatGPT App dashboard widget used by `fdic_show_bank_deep_dive` |

## Tool Profiles (`FDIC_MCP_PROFILE`)

By default (`FDIC_MCP_PROFILE=all` or unset), the server registers all tools, prompts, and resources. Set `FDIC_MCP_PROFILE` to a comma-separated list of tokens to narrow the registered surface:

| Token | Registers |
|-------|-----------|
| `all` | Everything (default when unset) |
| `core` | Core FDIC dataset search/lookup tools (`fdic_search_*`, `fdic_get_*`) |
| `analysis` | Multi-bank analysis, health, UBPR, concentration, market share, holding company, regional context, and QBP Lite tools |
| `chatgpt` | Canonical `search`/`fetch`, namespaced `fdic_search`/`fdic_fetch`, `fdic_show_bank_deep_dive`, and the widget resource |
| `chatgpt-canonical` | Un-prefixed `search` and `fetch` retrieval tools only |
| `chatgpt-aliases` | Namespaced `fdic_search` and `fdic_fetch` aliases without un-prefixed `search`/`fetch` (used by the plugin to avoid cross-connector collisions) |
| `prompts` | Guided workflow MCP Prompts (`bank_deep_dive`, `failure_forensics`, `portfolio_surveillance`, `examiner_overlay`) |
| `resources` | FDIC endpoint schema resources (`fdic://schemas/index` and `fdic://schemas/<endpoint>`) |

## Data Basis Reference

| Dataset | Cadence | Date Field | Dollar Units |
|---------|---------|------------|-------------|
| Call Reports (financials, demographics) | Quarterly | `REPDTE` (YYYYMMDD) | Thousands |
| Summary data | Annual | `YEAR` | Thousands |
| Summary of Deposits (SOD) | Annual (June 30) | `YEAR` | Thousands |
| Institution profiles | Current | — | Thousands |
| Failure records | Event-based | `FAILDATE` | Thousands |

Publication lag: FDIC data is typically available approximately 90 days after the reporting period.

Do not mix quarterly and annual data in a single prompt without acknowledging the different date bases. For more on date handling, see the [Prompting Guide]({{ '/prompting-guide/' | relative_url }}).
