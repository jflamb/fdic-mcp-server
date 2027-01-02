---
name: fdic-mcp-server-conventions
description: Contributor conventions for changing the fdic-mcp-server repository. Use when editing its TypeScript source, tests, extensions, docs or release workflows, not when analyzing bank data.
---

<!-- sync-source: .agents/skills/fdic-mcp-server/SKILL.md -->
<!-- Repo-local contributor conventions for auto-loading in this repository. End-user plugin skill lives in skills/fdic-mcp-server/SKILL.md -->

# fdic-mcp-server contributor conventions

[AGENTS.md](../../../AGENTS.md) holds the repository rules, and [docs/development-workflow.md](../../../docs/development-workflow.md) covers pull requests and releases. If this page disagrees with either one, follow them.

## Where changes go

| Change | Edit | Also check |
|---|---|---|
| MCP tool | `src/tools/` | Shared logic in `src/tools/shared/`, schemas in `src/schemas/`. After changing a name, description or input schema, run `npm run extensions:extract-schemas`, then `npm run extensions:build` |
| FDIC requests, retries, errors | `src/services/fdicClient.ts` | Error codes returned to clients |
| Persona, tool bundle or workflow | `extensions/` | Run `npm run extensions:build`; never edit `adapters/` by hand |
| Plugin skill for end users | `skills/` | Some files are generated; look for the banner |
| User docs | `docs/` | Navigation in `docs/_data/navigation.yml` |
| Maintainer docs | `reference/` | |

## Code and tests

- Files are camelCase TypeScript with named exports. Relative imports end in `.js`.
- Tests are `tests/*.test.ts` and run with Vitest. Mock the FDIC API in unit tests. Only `tests/live/` calls the real API.
- For a tool change, test both the readable text and `structuredContent`, including missing data and nulls.
- Before opening a pull request, run `npm run extensions:validate`, `npm run typecheck`, `npm test` and `npm run build`.

## Commits

Use Conventional Commits, and give the pull request the same kind of title. `fix:`, `feat:` and `perf:` publish a release. `docs:`, `ci:`, `test:`, `refactor:` and `chore:` do not. Never hide a behavior change under one of those.
