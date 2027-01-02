---
title: Contributing
nav_group: project
kicker: Project Info
summary: The contributor workflow at a glance, with validation expectations and links back to the repository-level guide.
breadcrumbs:
  - title: Overview
    url: /
  - title: Project Info
    url: /project-information/
---

The full contributor workflow lives in the repository root at `CONTRIBUTING.md`.

Repository reference docs for architecture, specifications, deployment, and historical plans live under `reference/`.

## Summary

- Create a focused branch from `main`.
- Keep changes small and explicit.
- Update tests for behavior or contract changes.
- Update the docs when prompts, client setup, or technical behavior changes.
- Run `npm run typecheck`, `npm test`, and `npm run build` before opening a pull request.
- Use Node.js 20, 22, or 26 locally to match CI (Node 20/22/26), release publishing (Node 26), and the Docker container baseline (Node 22, also validated on Node 20).

## Repository Guide

- GitHub view: <https://github.com/jflamb/fdic-mcp-server/blob/main/CONTRIBUTING.md>
- Local file: `CONTRIBUTING.md`
- Repo reference docs: `reference/`
