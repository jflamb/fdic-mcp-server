---
name: fdic-portfolio-surveillance
description: >
  Comprehensive portfolio-level FDIC surveillance workflow. Screens a defined universe of institutions, ranks them by emerging risk and relative health, and produces a decision-ready watchlist grouped into Escalate, Monitor, and No Immediate Concern tiers.
---

<!-- ⚠️ GENERATED FILE — DO NOT EDIT MANUALLY
     Source: extensions/workflows/fdic-portfolio-surveillance/
     Generator: scripts/extensions/build-adapters.mjs
     Edit the canonical extension definition and re-run: npm run extensions:build -->

<!-- Shared Context (from extensions/shared/context/) -->
<!-- - ../../shared/context/fdic-date-basis.md -->
<!-- - ../../shared/context/fdic-units.md -->
<!-- - ../../shared/context/fdic-cert-identity.md -->
<!-- - ../../shared/context/repo-tool-contracts.md -->

<!-- Policies (from extensions/shared/policies/) -->
<!-- - ../../shared/policies/temporal-accuracy.md -->
<!-- - ../../shared/policies/graceful-degradation.md -->
<!-- - ../../shared/policies/source-attribution.md -->

<!-- Composition: this workflow references the following canonical definitions -->
<!-- Personas: fdic-skill-builder -->
<!-- Tools: fdic-core-mcp, fdic-analysis-mcp -->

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

The peer comparison ranks partially rated banks last, so they are cut off first. The risk scan selects institutions the way Step 1 does, and names every partially rated one in `partially_rated_certs`, and every one with checks that could not run in `unchecked_signal_certs`, flagged or not. If either list is not empty, call both tools again with only the `certs` in them, up to 50 at a time, and use those results for these banks. Then tier them like any other bank. An unrated component puts a bank in Monitor at least.

The universe is every institution that matches the Step 1 filters, including any beyond the roster's row limit. Every bank in those two lists matches them, so never drop one for being absent from the roster. Asset limits apply to current assets, even for a past report date, while the peer comparison can apply them to assets at the report date. Leave out an institution from the peer comparison only if it does not match the Step 1 filters. If the peer comparison matches no institutions but the risk scan does, do not stop: call the peer comparison again with the `certs` of the flagged institutions and those two lists, up to 50 at a time.

### Step 3: Risk signals — `fdic_detect_risk_signals`, min_severity: warning
### Step 4: Peer health — `fdic_compare_peer_health`, sort_by: composite
### Step 5: Snapshots — `fdic_compare_bank_snapshots` with `start_repdte` and `end_repdte` (the repdte above) for trend confirmation

## Phase 3 — Triage

Check the tiers in this order and use the first that fits.

**Escalate:** critical signal OR proxy band high_risk/weak OR composite rating 3+ OR 3+ warnings OR persistent adverse trend.
**Monitor:** 1-2 warnings without critical OR component 3+ or unrated in any dimension OR listed in unchecked_signal_certs (say that some checks could not run) OR rapid growth + warning.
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
