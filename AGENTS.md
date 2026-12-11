# AGENTS.md

Canonical repository instructions for LLM agents (`CLAUDE.md` points here).

## Purpose

MCP server for the public FDIC BankFind Suite API, wrapping FDIC datasets as MCP tools with server-side multi-bank analysis helpers.

References: [README.md](README.md), [docs/clients.md](docs/clients.md), [docs/development-workflow.md](docs/development-workflow.md), [reference/extension-system.md](reference/extension-system.md).

## Core Commands

```bash
npm install
npm run typecheck
npm test
npm run build
npm run extensions:validate   # required after editing extensions/
npm run extensions:build      # regenerate adapters/ from extensions/
node dist/index.js            # run locally over stdio
TRANSPORT=http PORT=3000 node dist/index.js
```

## File Guide

- `src/cli.ts`: CLI entrypoint (`main()`, non-zero exit on startup failure).
- `src/index.ts`: Server construction, transport wiring, and HTTP app creation.
- `src/constants.ts`: Shared runtime constants (API base URL, version, endpoints, limits).
- `src/schemas/common.ts`: Shared Zod query schemas.
- `src/tools/*.ts`: MCP tool definitions.
- `src/services/fdicClient.ts`: FDIC API client, pagination, and error handling.
- `tests/*.test.ts`: Behavior and contract tests.
- `scripts/build.js`: Builds `dist/index.js` (CLI) and `dist/server.js` (server).

## Hard Invariants

- **No secrets:** FDIC BankFind is public; never require API keys or commit credentials.
- **Preserve tool contracts:** Treat changes to tool names, argument shapes, `content`, or `structuredContent` as breaking unless intentionally coordinated. Use `src/tools` implementations rather than ad hoc API logic when validating behavior.
- **Conventional commits & semantic-release:** `main` is protected—open a PR with a conventional PR title (`fix:`, `feat:`, `BREAKING CHANGE:`). Never manually bump `package.json` versions or create release tags. See [docs/development-workflow.md](docs/development-workflow.md) for SOP and `/issue-batch` macros.
- **Tests:** Add targeted tests in `tests/` covering both human-readable output and `structuredContent` (including edge cases around missing data, date ranges, and nulls).

## FDIC Data Notes

- Financial and demographics datasets are quarterly (`REPDTE` in `YYYYMMDD`); summary datasets are annual (`YEAR`); Summary of Deposits (SOD) is annual as of June 30 (use SOD for branch counts/deposits).
- Never mix quarterly financial snapshots with annual branch data without stating the date basis clearly.
- Dollar amounts are reported in thousands unless explicitly converted.
- `CERT` is the stable institution identifier across datasets.

## Extension System

Edit canonical sources under `extensions/personas/`, `extensions/tools/`, or `extensions/workflows/` (never add to legacy `extensions/capabilities/`). Reference shared FDIC rules in `extensions/shared/` without duplicating them. `adapters/` is generated—run `npm run extensions:build` and `npm run extensions:validate` instead of hand-editing. Check `.agents/skills/*/SKILL.md` for generated banners before editing.
