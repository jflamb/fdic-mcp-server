---
title: Skills and Workflows
nav_group: skills
kicker: Skills
summary: Four guided workflows that combine FDIC tools into structured reports, and how to run them in your client.
breadcrumbs:
  - title: Overview
    url: /
---

Each workflow combines several MCP tools into one structured report with consistent sections and built-in caveats.

## Available Workflows

<div class="card-grid">
  <a class="card" href="{{ '/skills/bank-deep-dive/' | relative_url }}">
    <span class="card__eyebrow">Single Institution</span>
    <h3>Bank Deep Dive</h3>
    <p>Comprehensive ten-section report for one active or inactive institution. Chains nine tools covering health, financials, peers, credit, funding, securities, franchise, and economic context.</p>
  </a>
  <a class="card" href="{{ '/skills/examiner-support/' | relative_url }}">
    <span class="card__eyebrow">Examiner Overlay</span>
    <h3>FDIC Examiner Support</h3>
    <p>Layer qualitative examiner knowledge onto a public CAMELS proxy baseline. Collects structured inputs, computes bounded adjustments, and produces a blended assessment with provenance separation.</p>
  </a>
  <a class="card" href="{{ '/skills/portfolio-surveillance/' | relative_url }}">
    <span class="card__eyebrow">Portfolio</span>
    <h3>Portfolio Surveillance</h3>
    <p>Screen a universe of institutions by state, asset range, or CERT list. Produces a ranked watchlist with Escalate, Monitor, and No Immediate Concern tiers.</p>
  </a>
  <a class="card" href="{{ '/skills/failure-forensics/' | relative_url }}">
    <span class="card__eyebrow">Failed Bank</span>
    <h3>Failure Forensics</h3>
    <p>Reconstruct the pre-failure timeline for a failed institution. Identifies earliest visible warning signals and explains likely drivers of deterioration.</p>
  </a>
</div>

## Run a Workflow in Your Client

| Client | How to run it |
|--------|---------------|
| Any client that supports MCP prompts | Choose `bank_deep_dive`, `examiner_overlay`, `portfolio_surveillance`, or `failure_forensics` from the prompt picker |
| Claude Code | [Install the plugin]({{ '/clients/#claude-code' | relative_url }}), then run `/fdic-bank-deep-dive`, `/fdic-examiner-overlay`, `/fdic-portfolio-surveillance`, or `/fdic-failure-forensics` |
| Codex | [Install the plugin]({{ '/clients/#codex' | relative_url }}), then describe the report you want. The plugin adds the tools and conventions skill, but not the workflows yet |
| Any other MCP client | Describe the report you want. Each workflow page lists the tools to ask for |

The plugin workflows follow a fixed report template with set inputs, tool calls, and fallbacks. The MCP prompts are shorter versions: they take fewer inputs, may call different tools, and leave the layout to the model. Any client connected to the server with the default settings has the prompts, including a manual setup without the plugin.

The repository also has versions of Failure Forensics and Portfolio Surveillance for OpenAI and Gemini in [`adapters/`](https://github.com/jflamb/fdic-mcp-server/tree/main/adapters).

## Data Basis and Limitations

All workflows derive their analysis from public FDIC BankFind data:

- **Quarterly data** (Call Reports): financials, demographics, health assessments. Identified by `REPDTE` in `YYYYMMDD` format (quarter-end dates: `0331`, `0630`, `0930`, `1231`).
- **Annual data** (Summary of Deposits): branch-level deposits as of June 30 each year.
- **Dollar amounts** are in thousands unless otherwise noted.
- **Publication lag**: FDIC data is typically available approximately 90 days after the quarter-end reporting date.

Workflows produce analytical assessments based on public data. They are **not** official regulatory CAMELS ratings, confidential supervisory conclusions, or investment advice. Workflows cannot observe liquidity runs, off-balance-sheet exposures, market sentiment, or confidential supervisory findings.

Each report includes a caveats section that states the data date basis, identifies gaps, and distinguishes observed findings from inferred conclusions.
