---
name: fdic-portfolio-surveillance
description: >
  Comprehensive portfolio-level FDIC surveillance workflow. Screens a defined universe of institutions, ranks them by emerging risk and relative health, and produces a decision-ready watchlist grouped into Escalate, Monitor, and No Immediate Concern tiers.
allowed-tools:
  - mcp__plugin_fdic-mcp-server_fdic__fdic_search_institutions
  - mcp__fdic__fdic_search_institutions
  - mcp__plugin_fdic-mcp-server_fdic__fdic_detect_risk_signals
  - mcp__fdic__fdic_detect_risk_signals
  - mcp__plugin_fdic-mcp-server_fdic__fdic_compare_peer_health
  - mcp__fdic__fdic_compare_peer_health
  - mcp__plugin_fdic-mcp-server_fdic__fdic_compare_bank_snapshots
  - mcp__fdic__fdic_compare_bank_snapshots
  - mcp__plugin_fdic-mcp-server_fdic__fdic_analyze_bank_health
  - mcp__fdic__fdic_analyze_bank_health
  - mcp__plugin_fdic-mcp-server_fdic__fdic_analyze_funding_profile
  - mcp__fdic__fdic_analyze_funding_profile
  - mcp__plugin_fdic-mcp-server_fdic__fdic_analyze_credit_concentration
  - mcp__fdic__fdic_analyze_credit_concentration
  - mcp__plugin_fdic-mcp-server_fdic__fdic_ubpr_analysis
  - mcp__fdic__fdic_ubpr_analysis
  - mcp__plugin_fdic-mcp-server_fdic__fdic_regional_context
  - mcp__fdic__fdic_regional_context
---

<!-- ⚠️ GENERATED FILE — DO NOT EDIT MANUALLY
     Source: extensions/workflows/fdic-portfolio-surveillance/
     Generator: scripts/extensions/build-adapters.mjs
     Edit the canonical extension definition and re-run: npm run extensions:build -->

# FDIC Portfolio Surveillance Workflow

## Skill Type: RIGID

Follow every phase in order. Do not produce output before completing Phase 3.

## Composition

This workflow uses:
- **Persona:** `fdic-skill-builder` — enforces FDIC data rules and three-outcome-state discipline
- **Tools:** `fdic-core-mcp` + `fdic-analysis-mcp` — full FDIC data and analysis surface

## When to Activate

- Screen, triage, or surveil a group of institutions
- Build a watchlist for a state, asset tier, or peer cohort
- Rank banks by risk, health, or deterioration across a portfolio

Do **not** activate for single-institution deep dives.

## Phase 1 — Universe Construction

### Step 1: Build the institution roster
`fdic_search_institutions` with universe parameters:
- State: `filters: "STALP:<XX> AND ACTIVE:1"`, fields: CERT,NAME,ASSET,DEP,STALP,BKCLASS,ACTIVE, sort: ASSET DESC, limit: 500
- Asset range: `filters: "ACTIVE:1 AND ASSET:[<min> TO <max>]"`
- CERT list: `filters: "CERT:(<cert1> OR <cert2> OR ...)"`

Zero results = **hard-stop**.

### Step 2: Set parameters
Use the values the user gives. Otherwise:
- **repdte:** leave it out of Steps 3 and 4. Both tools default to the latest published quarter and return it as `report_date`. Use that value from then on.
- **start_repdte:** the same quarter one year before repdte.
- **Ranking emphasis:** overall. The alternatives are capital, earnings, funding, and growth.
- **Limit:** 25 institutions in the ranked watchlist.

## Phase 2 — Risk Screening (Steps 3 and 4 in parallel, then Step 5)

For Steps 3 and 4: both tools return at most 100 institutions, so set `limit: 100`. If more match in either step, say in the report how many were left out.

The peer comparison ranks partially rated banks last, so they are cut off first. The risk scan selects institutions the way Step 1 does, and names every partially rated one in `partially_rated_certs`, flagged or not. If that list is not empty, call both tools again with only those `certs`, up to 50 at a time, and use those results for these banks. Then tier them like any other bank. An unrated component puts a bank in Monitor at least.

The universe is every institution that matches the Step 1 filters, including any beyond the roster's row limit. Every bank in `partially_rated_certs` matches them, so never drop one for being absent from the roster. Asset limits apply to current assets, even for a past report date, while the peer comparison can apply them to assets at the report date. Leave out an institution from the peer comparison only if it does not match the Step 1 filters. If the peer comparison matches no institutions but the risk scan does, do not stop: call the peer comparison again with `certs` instead of the filters, up to 50 at a time. Cover every institution from Step 1, paging with `offset` if the roster was cut off. If that also fails, stop.

### Step 3: Risk signals — `fdic_detect_risk_signals`, min_severity: warning
### Step 4: Peer health — `fdic_compare_peer_health`, sort_by: composite
### Step 5: Snapshots — `fdic_compare_bank_snapshots` with `start_repdte` and `end_repdte` (the repdte above) for trend confirmation

## Phase 3 — Triage

Check the tiers in this order and use the first that fits.

**Escalate:** critical signal OR proxy band high_risk/weak OR composite rating 3+ OR 3+ warnings OR persistent adverse trend.
**Monitor:** 1-2 warnings without critical OR component 3+ or unrated in any dimension OR rapid growth + warning.
**No Immediate Concern:** none of the above: no signals, strong or satisfactory proxy, all components 1-2.

Rank within tiers by severity, putting signals that match the ranking emphasis first. Emphasis changes the order, never the tier. Never order partially rated institutions (any with `unrated_components`) by proxy score or composite rating, because those leave out the unrated categories. List them after the fully rated institutions they otherwise tie with, mark them as partially rated, and say that their place is not a measure of severity. If the limit leaves institutions out, fill the list from the highest tier down and say how many were omitted from each tier. Every Escalate/Monitor institution gets explicit driver text.

## Phase 4 — Follow-Through (top 3 Escalate)

- `fdic_analyze_bank_health` for each
- Domain follow-up based on signals (funding/credit/earnings)
- `fdic_regional_context` once for the universe

## Phase 5 — Report Assembly

1. **Universe Definition** — parameters, count, date basis
2. **Screening Summary** — quantitative overview
3. **Ranked Watchlist** — Escalate/Monitor/No Immediate Concern tables with driver text
4. **Escalated Institution Follow-Through** — highlights and next steps
5. **Caveats** — date basis, proxy disclaimer, peer limitations, staleness

## FDIC Data Context

# FDIC Date Basis Rules

FDIC data uses different date conventions depending on the dataset. Extensions must respect these differences and state the date basis explicitly when mixing sources.

| Data Source | Date Field | Format | Cadence | Derivation |
|---|---|---|---|---|
| Financials / UBPR | `REPDTE` | `YYYYMMDD` | Quarterly (0331, 0630, 0930, 1231) | Pass `repdte` param or omit for latest |
| SOD (branch/deposit) | `YEAR` | `YYYY` | Annual (as of June 30) | Most recent year where June 30 <= analysis date |
| Institution profile | n/a | n/a | Current only | `fdic_get_institution` is not date-scoped |
| Demographics | `REPDTE` | `YYYYMMDD` | Quarterly | Same as financials |
| Failures | `FAILDATE` | `YYYY-MM-DD` | Event-based | Not periodic |

## Rules

1. **Inactive institution `repdte` derivation:** The institution record contains a `REPDTE` field in `MM/DD/YYYY` format. Convert to `YYYYMMDD` before passing to financial tools. Do not use today's date.

2. **Absolute date statements:** Output that mixes data from different date bases must state the basis date for each section. Never write "as of the latest period" without specifying which period.

3. **Quarter-end alignment:** Valid quarter-end dates are March 31, June 30, September 30, and December 31. Any `repdte` value must align to one of these dates.

4. **Staleness warning:** If the effective report date is more than 120 days before the analysis date, the output must include an explicit staleness caveat.

---

# FDIC Units Convention

FDIC financial amounts are reported in **thousands of dollars** ($K) unless explicitly noted otherwise.

## Rules

1. **Default unit:** All monetary fields from FDIC APIs (ASSET, DEP, NETINC, EQ, LNLSNET, COST, QBFASSET, etc.) are in thousands of dollars.

2. **Percentage fields:** ROA, ROE, and NETNIM (Net Interest Margin) are reported as percentages.

3. **Presentation:** When presenting dollar amounts, preserve the $K convention. If converting to full dollars or millions for readability, state the conversion explicitly.

4. **Do not assume conversions.** If a field's unit is unclear, state the raw value and note the ambiguity rather than guessing the unit.

---

# FDIC CERT Identity Rules

The `CERT` field is the stable institution identifier across all FDIC datasets.

## Resolution Rules

1. **Ambiguous name resolution is unresolved until CERT is confirmed.** If a search returns multiple candidates, the institution is not yet identified. Do not pass names downstream — wait until the user has confirmed a specific CERT.

2. **CERT-first lookups:** When a CERT is provided directly, use `fdic_search_institutions` with `filters: "CERT:<cert>"` to confirm identity.

3. **Name-based lookups:** Search with `filters: "NAME:\"<name>\""`. If multiple candidates, present a disambiguation list and wait for user confirmation.

4. **Inactive institution handling:** Always check the `ACTIVE` field. If `ACTIVE: 0`:
   - Warn the user explicitly before proceeding.
   - Derive the historical `repdte` from the institution's `REPDTE` field.
   - SOD data may be absent for the last year — degrade gracefully.
   - Do not treat absence of recent financial data as an error.

5. **Zero results:** Stop and ask the user to refine their search or provide a CERT number.

---

# Repo Tool Contracts

Extensions must respect the MCP tool contracts exposed by this repository.

## General Rules

1. **Skills orchestrate; servers compute.** Extensions must not re-implement logic that belongs in a tool. If a derived value is needed, call the tool that computes it.

2. **Do not describe tool behavior you cannot observe.** If you need a tool to return a new field, the server tool must be updated first.

3. **Field names are case-sensitive.** Verify exact field names via the runtime MCP schema resources (`fdic://schemas/index` and `fdic://schemas/<endpoint>`).

4. **Output path fidelity:** Extensions referencing `structuredContent` paths must use verified paths from actual tool responses, not guesses.

## Dependency Tiers

Every tool in an extension's workflow must have an assigned tier:

| Tier | Definition | On Failure |
|---|---|---|
| **Hard** | Output cannot be produced without this data | Try any retry or fallback the workflow gives, then stop and report the error |
| **Soft** | Output degrades but remains useful | Omit the section; note the omission |
| **Context** | Enriches output; not load-bearing | Silently omit if unavailable |

## Operating Policies

# Temporal Accuracy Policy

Extensions must produce temporally accurate output. Time-related ambiguity erodes trust.

## Rules

1. **Use exact dates.** Never write "recently" or "as of the latest period" without specifying the exact date.

2. **State date basis per section.** If output mixes quarterly financial data and annual SOD data, each section header must state its date basis.

3. **Staleness caveat.** If the effective report date is more than 120 days before the analysis date, include an explicit staleness warning.

4. **Quarter derivation.** When computing quarter-end dates from calendar dates:
   - Jan 1 – Mar 31 → `YYYYMMDD` ending `0331`
   - Apr 1 – Jun 30 → `YYYYMMDD` ending `0630`
   - Jul 1 – Sep 30 → `YYYYMMDD` ending `0930`
   - Oct 1 – Dec 31 → `YYYYMMDD` ending `1231`

5. **Cross-date-basis transparency.** Convert relative dates ("same quarter one year prior") to absolute dates in output.

---

# Graceful Degradation Policy

Extensions must degrade gracefully when data or tools are unavailable.

## Three Outcome States

Distinguish these in output — they have different meanings and must never be collapsed:

| State | Meaning | Correct Representation |
|---|---|---|
| **No data** | The API returned zero records for this metric | "No data available for [metric]" |
| **Not applicable** | The metric structurally does not apply | "Not applicable — [reason]" |
| **Tool failure** | The tool returned an error or timed out | "Tool error — [tool name]" |

## Tier-Based Degradation

- **Hard dependency fails:** Stop. Report the error. Do not produce partial output. If the workflow gives a retry or fallback for that failure, try it first.
- **Soft dependency fails:** Omit the section. Note the omission explicitly.
- **Context dependency fails:** Silently omit or note briefly. Preserve all analytical results.

## Rules

1. Never use "n/a" as a catch-all that merges all three outcome states.
2. Never render empty placeholder sections for omitted content — omit entirely.
3. When a soft dependency fails, the remaining output must still form a coherent narrative.

---

# Source Attribution Policy

Extensions must clearly attribute data sources and analytical methods.

## Rules

1. **Proxy disclaimer.** Any output that includes health scores, CAMELS-proxy ratings, or component ratings must include: "These are derived from the `public_camels_proxy_v1` analytical engine using public FDIC data. They are not official CAMELS ratings and do not reflect confidential supervisory information."

2. **Data source statement.** Every report must state its data source (e.g., "FDIC Call Report data," "FDIC Failure Records," "Summary of Deposits").

3. **No supervisory impersonation.** Do not imply official findings, privileged exam conclusions, or confidential determinations.

4. **Observed vs. Inferred labeling.** When making analytical statements:
   - **[Observed]** — Directly visible in the public data
   - **[Inferred]** — Analytical conclusion drawn from observed data
   - **[Unknown from public data]** — Cannot be determined from available data

5. **Hindsight discipline.** Write "the data showed" not "the bank should have." Retrospective analysis is reconstruction, not prediction.

6. **Report footer.** Include a standard footer attributing the data source and analytical model.
