---
title: Claude Code Skills
nav_group: skills
kicker: Skills
summary: Guided analyst workflows packaged as Claude Code slash-command skills, with matching MCP Prompts for other clients.
breadcrumbs:
  - title: Overview
    url: /
---

The Claude Code slash-command skills (`/fdic-*`) run inside **Claude Code** via the repository plugin, chaining multiple MCP tools into structured, multi-section reports with consistent formatting and built-in caveats.

**Not using Claude Code?** The server also exposes all four workflows as native **MCP Prompts** (`bank_deep_dive`, `examiner_overlay`, `portfolio_surveillance`, `failure_forensics`) for any prompt-capable MCP client, and the repository includes generated multi-platform adapters under `adapters/` (OpenAI, Gemini, Claude, and Codex). You can also prompt the [MCP tools directly]({{ '/tool-reference/' | relative_url }}) — see [Choose a Workflow]({{ '/choose-a-workflow/' | relative_url }}) for guidance.

## Available Skills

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

## Skills vs MCP Prompts vs MCP Tools

| | MCP Tools | MCP Prompts | Claude Code Skills |
|---|---|---|---|
| **Works in** | Any MCP client | Prompt-capable MCP clients | Claude Code (with plugin) |
| **Invoked by** | Natural-language prompts | Prompt picker (`bank_deep_dive`, etc.) | Slash commands (`/fdic-bank-deep-dive`) |
| **Output** | Single tool response | Multi-tool workflow prompt | Multi-section structured report |
| **Scope** | One dataset or analysis at a time | Guided multi-tool workflow | Chains multiple tools with rigid section templates |
| **Stability** | Stable tool contracts | Stable prompt arguments | Evolving conversational workflows |
| **Setup** | MCP server connection | MCP server connection (`prompts` profile) | Plugin install (MCP server + slash commands) |

## Installing Skills

Skills are installed alongside the MCP server through the Claude Code plugin system:

```text
/plugin marketplace add jflamb/fdic-mcp-server
/plugin install fdic-mcp-server@fdic-mcp-server
```

See [Client Setup]({{ '/clients/' | relative_url }}) for details. Manual MCP server setup (without the plugin) gives you MCP tools only, not skills.

## Data Basis and Limitations

All skills derive their analysis from public FDIC BankFind data:

- **Quarterly data** (Call Reports): financials, demographics, health assessments. Identified by `REPDTE` in `YYYYMMDD` format (quarter-end dates: `0331`, `0630`, `0930`, `1231`).
- **Annual data** (Summary of Deposits): branch-level deposits as of June 30 each year.
- **Dollar amounts** are in thousands unless otherwise noted.
- **Publication lag**: FDIC data is typically available approximately 90 days after the quarter-end reporting date.

Skills produce analytical assessments based on public data. They are **not** official regulatory CAMELS ratings, confidential supervisory conclusions, or investment advice. Skills cannot observe liquidity runs, off-balance-sheet exposures, market sentiment, or confidential supervisory findings.

Each skill report includes a caveats section that states the data date basis, identifies gaps, and distinguishes observed findings from inferred conclusions.
