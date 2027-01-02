# Development Workflow and Release Policy

Detailed operational guide moved out of [AGENTS.md](../AGENTS.md) so the root guide stays concise.

## Standard Operating Procedure

1. Review the issue/request and restate acceptance criteria before editing.
2. Refresh from `main` and create a focused branch scoped to one coherent change set.
3. For non-trivial work, track plan, acceptance criteria, validation, and results in `tasks/todo.md`. Capture mistake prevention rules in `tasks/lessons.md`.
4. Inspect existing implementation and tests before editing; fix root causes rather than symptoms.
5. Add or update tests whenever tool behavior, output shape, ranking, filtering, error handling, or release workflows change.
6. Run `npm run typecheck`, `npm test`, and `npm run build` (plus `npm run extensions:validate` for extension changes) before opening a PR.
7. Open a PR linking the issue with exact validation commands and release impact; watch required checks to completion and merge when green.

## Conventional Commits and Releases

- `semantic-release` owns version calculation, tagging, GitHub Releases, and publishing. Never manually bump `package.json` versions or create release tags.
- Use conventional commit subjects and PR titles (for squash merges): `fix:` for patches, `feat:` for user-facing capabilities, and `!` / `BREAKING CHANGE:` for breaking changes. Never hide behavior changes under `docs:` or `chore:`.
- Dependabot updates titled `chore(deps): bump …` or `chore(deps-dev): bump …` never cause a release, whatever their PR body quotes. The rule is in `.releaserc.json`. A dependency change that breaks users needs `!` in its title, such as `chore(deps)!: …`.
- Describe user-facing impact in subjects (e.g., `fix: correct deposit ranking for tied institutions`).

## Issue Batch Macros

- `/issue-batch <label>`: run `npm run issues:batch -- --label <label>` and review the generated batches as planning input.
- `/issue-batch-run <label>`: run `npm run issues:batch -- --label <label>` and execute each recommended batch end-to-end (branch, implement, test, PR, watch checks, merge) one at a time.
