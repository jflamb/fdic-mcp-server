---
title: Choose a Workflow
nav_group: prompting
kicker: Guide
summary: Decide whether to use a single tool or a guided workflow, and pick the right one for your analysis goal.
breadcrumbs:
  - title: Overview
    url: /
---

This page helps you quickly find the right path for your FDIC data analysis task.

## Tool or Workflow?

- **Use a tool** when you need one fact, dataset, or analysis. All [MCP tools]({{ '/tool-reference/' | relative_url }}) work in any MCP client.
- **Use a workflow** when you want a structured report that combines several tools. See [how to run workflows in your client]({{ '/skills/#run-a-workflow-in-your-client' | relative_url }}).

## What Are You Analyzing?

### Single Active Institution

| Goal | Best path |
|------|-----------|
| Full-picture report (health, financials, peers, credit, funding, franchise) | [Bank Deep Dive]({{ '/skills/bank-deep-dive/' | relative_url }}) workflow |
| Health assessment only | `fdic_analyze_bank_health` tool |
| Financial ratios only | `fdic_ubpr_analysis` tool |
| Peer benchmarking only | `fdic_peer_group_analysis` tool |
| Credit concentration only | `fdic_analyze_credit_concentration` tool |
| Layer examiner knowledge onto baseline | [Examiner Support]({{ '/skills/examiner-support/' | relative_url }}) workflow |
| Quick fact lookup (name, location, charter) | `fdic_get_institution` tool |

### Portfolio / Multiple Institutions

| Goal | Best path |
|------|-----------|
| Screen and triage a group of banks | [Portfolio Surveillance]({{ '/skills/portfolio-surveillance/' | relative_url }}) workflow |
| Risk signal scan (flat list) | `fdic_detect_risk_signals` tool |
| Rank a group by health scores | `fdic_compare_peer_health` tool |
| Compare growth/profitability across time | `fdic_compare_bank_snapshots` tool |
| Benchmark one bank against peers | `fdic_peer_group_analysis` tool |

### Failed Institution

| Goal | Best path |
|------|-----------|
| Reconstruct pre-failure timeline and identify warning signals | [Failure Forensics]({{ '/skills/failure-forensics/' | relative_url }}) workflow |
| Look up failure details (date, cost, resolution) | `fdic_get_institution_failure` tool |
| Search multiple failures by date/cost/state | `fdic_search_failures` tool |
| Pre-failure financials (manual reconstruction) | `fdic_search_financials` + `fdic_detect_risk_signals` tools |

### Market and Geography

| Goal | Best path |
|------|-----------|
| Deposit market share in an MSA or city | `fdic_market_share_analysis` tool |
| Branch footprint for one institution | `fdic_franchise_footprint` tool |
| Branch locations with addresses | `fdic_search_locations` tool |
| Economic backdrop for a state | `fdic_regional_context` tool |

### Holding Companies

| Goal | Best path |
|------|-----------|
| FDIC-insured subsidiaries and their combined metrics | `fdic_holding_company_profile` tool |

## Quick Decision Guide

- **One bank, full report:** Bank Deep Dive
- **One bank, plus your own examiner knowledge:** Examiner Support
- **Several banks to screen and rank:** Portfolio Surveillance
- **A failed bank:** Failure Forensics
- **One fact, dataset, or analysis:** a single tool
    - Look up records: `fdic_search_*`, `fdic_get_*`
    - Compare banks: `fdic_compare_bank_snapshots`, `fdic_peer_group_analysis`
    - Check health and risk: `fdic_analyze_bank_health`, `fdic_detect_risk_signals`

## Data Basis Quick Reference

Understanding the data cadence helps you write better prompts and interpret results correctly.

| Dataset | Cadence | Date Field | Notes |
|---------|---------|------------|-------|
| Call Reports (financials, demographics) | Quarterly | `REPDTE` (YYYYMMDD) | Quarter-end: 0331, 0630, 0930, 1231 |
| Summary data | Annual | `YEAR` | Year-end aggregate |
| Summary of Deposits (SOD) | Annual | `YEAR` | Branch-level deposits as of June 30 |
| Institution profiles | Current | — | Reflects latest known status |
| Failure records | Event-based | `FAILDATE` | Date of failure |

**Dollar amounts** are in thousands unless otherwise noted. **Publication lag** is approximately 90 days after the reporting period.

When a workflow or multi-tool prompt mixes quarterly and annual data, the output states the date basis for each section. Be explicit about dates in your prompts to avoid unintentional mixing.

## Next Steps

- [Tool Reference]({{ '/tool-reference/' | relative_url }}) — Full list of MCP tools with use-case guidance
- [Skills and Workflows]({{ '/skills/' | relative_url }}) — Inputs, output formats, and how to run each workflow
- [Prompting Guide]({{ '/prompting-guide/' | relative_url }}) — Prompt patterns and date rules for effective queries
- [Usage Examples]({{ '/usage-examples/' | relative_url }}) — Copyable prompts with expected answer shapes
