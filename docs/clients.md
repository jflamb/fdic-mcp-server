---
title: Client Setup
nav_group: setup
kicker: Setup
summary: Configure the server in Claude Desktop, ChatGPT, Gemini CLI, or GitHub Copilot CLI, with transport-specific caveats called out.
breadcrumbs:
  - title: Overview
    url: /
  - title: Setup
    url: /setup/
---

This page collects setup notes for common MCP clients.

## Before You Configure A Client

The project-operated public endpoint and website chatbot are retired. Use a local stdio client, or supply your own HTTP deployment. Remote-only clients require an operator-provided, reachable HTTPS URL.

## Local Installation

Prefer `npx` in client configs when you need a local server. It avoids hard-coding an install path and works across macOS, Linux, and Windows.

Run locally without a global install:

```bash
npx -y fdic-mcp-server
```

If you prefer a global install:

```bash
npm install -g fdic-mcp-server
```

Client support changes quickly. Treat the linked official docs as the source of truth.

Last verified: January 1, 2027.

## Claude Code

Claude Code has a plugin system that installs both the MCP server and Claude Code skills in one step.

Add the marketplace and install:

```text
/plugin marketplace add jflamb/fdic-mcp-server
/plugin install fdic-mcp-server@fdic-mcp-server
```

This gives you:
- **MCP tools** — a local stdio server launched with `npx`, giving you all 20+ search, analysis, and comparison tools that work in any MCP client
- **Claude Code slash-command workflows** — guided analyst workflows like [Bank Deep Dive]({{ '/skills/bank-deep-dive/' | relative_url }}), [Examiner Support]({{ '/skills/examiner-support/' | relative_url }}), [Portfolio Surveillance]({{ '/skills/portfolio-surveillance/' | relative_url }}), and [Failure Forensics]({{ '/skills/failure-forensics/' | relative_url }}) (the server also exposes matching MCP Prompts for other prompt-capable clients)

Skills complement the MCP tools. Tools give you raw data access; skills build structured, multi-step workflows on top of those tools. See [Skills]({{ '/skills/' | relative_url }}) for details.

Manual local setup without the plugin:

```bash
claude mcp add fdic -- npx -y fdic-mcp-server
```

For a self-hosted HTTP server (replace the example URL with your own):

```bash
claude mcp add fdic --transport http https://your-server.example/mcp
```

Or add directly to your project or user `.mcp.json`:

```json
{
  "mcpServers": {
    "fdic": {
      "url": "https://your-server.example/mcp"
    }
  }
}
```

## Claude Desktop

Use local stdio with Node.js 20 or later. If you operate an HTTPS MCP endpoint, you can instead configure your own remote connector. The project provides no hosted URL.

Config file:

```text
~/Library/Application Support/Claude/claude_desktop_config.json
```

Example:

```json
{
  "mcpServers": {
    "fdic": {
      "command": "npx",
      "args": ["-y", "fdic-mcp-server"]
    }
  }
}
```

After editing the file, restart Claude Desktop.

Official docs:
- [About custom integrations using remote MCP](https://support.anthropic.com/en/articles/11175166-about-custom-integrations-using-remote-mcp)
- [Building custom connectors via remote MCP servers](https://support.anthropic.com/en/articles/11503834-building-custom-connectors-via-remote-mcp-servers)

## ChatGPT

ChatGPT Developer Mode supports MCP apps/connectors over a remote HTTPS server rather than a local stdio process. Legacy HTTP+SSE is deprecated in MCP `2026-07-28`; this server supports Streamable HTTP (`POST /mcp`) only.

Use your own HTTPS MCP URL (example placeholder):

```text
https://your-server.example/mcp
```

In ChatGPT:

1. Go to `Settings -> Apps -> Advanced settings -> Developer mode` and enable Developer mode.
2. Open the Apps settings page and create an app for your MCP server.
3. Use `https://your-server.example/mcp`.
4. Refresh tools from the app details page if needed.

### Local ChatGPT App Validation

Use this loop when changing tool descriptors, app resources, widget HTML, or ChatGPT-specific metadata.

Build and start the HTTP server:

```bash
npm install
npm run build
TRANSPORT=http PORT=3000 node dist/index.js
```

Inspect the local endpoint with MCP Inspector before opening ChatGPT:

```text
http://127.0.0.1:3000/mcp
```

Then expose the local server through HTTPS:

```bash
ngrok http 3000
```

Create or update the ChatGPT Developer Mode app with:

```text
https://<your-ngrok-host>/mcp
```

After any change to tool descriptors, input schemas, app resources, CSP metadata, or widget URI versions, refresh the app/tools from the ChatGPT app details page. ChatGPT may cache widget resources by URI, so use a new `ui://widget/...-vN.html` URI for breaking widget changes.

Suggested smoke prompts:

- `Search for Bank of America and cite the result.`
- `Fetch institution:3511.`
- `Show a deep dive for CERT 3511.`
- `Show branches for CERT 3511.`
- `What data date basis are you using?`

If you independently operate and submit a ChatGPT app, provide your own hosting and app materials:

- stable public HTTPS `/mcp` endpoint
- app name, description, icon, and screenshots
- privacy policy and support URLs
- test prompts and expected outputs for review
- clear disclosure that public health scoring is not an official CAMELS rating
- production logs or alerts for tool errors and latency

Notes:
- Legacy HTTP+SSE is deprecated in MCP `2026-07-28`; this server supports Streamable HTTP (`POST /mcp`) only.
- Compressed HTTP request bodies (`Content-Encoding` other than `identity`) are rejected with HTTP `415` (`inflate: false`).
- `server/discover` advertises `capabilities.extensions["io.modelcontextprotocol/ui"]` when the deep-dive widget profile is active and emits SEP-2549 public cache hints (`ttlMs: 300000`, `cacheScope: "public"`) on discovery, list, and resource-read results.
- Client disconnects and request cancellations propagate via `AbortSignal` to in-flight FDIC and FRED calls.
- ChatGPT Developer Mode availability depends on plan and workspace settings.
- For Business and Enterprise/Edu workspaces, admins may need to allow custom apps first.
- The `search` and `fetch` tools are enabled by default (profile `all`, `chatgpt`, or `chatgpt-canonical`) for ChatGPT-compatible retrieval, including institution, failure, branch, and schema results. Other clients can set `FDIC_MCP_PROFILE` with `chatgpt-aliases` (as the Claude Code plugin does) to expose namespaced `fdic_search` and `fdic_fetch` aliases without un-prefixed `search`/`fetch`.

Official docs:
- [OpenAI Developer Mode](https://developers.openai.com/api/docs/guides/developer-mode)
- [Apps in ChatGPT](https://help.openai.com/en/articles/11487775)

## Gemini CLI

Gemini CLI supports MCP servers through `~/.gemini/settings.json` for user scope or `.gemini/settings.json` for project scope.

Self-hosted endpoint example (replace the placeholder):

```json
{
  "mcpServers": {
    "fdic": {
      "httpUrl": "https://your-server.example/mcp"
    }
  }
}
```

Use this HTTP configuration only when you operate the endpoint. For local setup, use stdio below.

Local stdio:

Config example:

```json
{
  "mcpServers": {
    "fdic": {
      "command": "npx",
      "args": ["-y", "fdic-mcp-server"],
      "trust": true
    }
  }
}
```

Verification:

```bash
gemini mcp list
```

Notes:
- Gemini CLI supports both local stdio and remote HTTP MCP servers.
- If the current folder is untrusted, local stdio MCP servers may appear disconnected until you trust the folder.

Official docs:
- [Gemini CLI MCP guide](https://github.com/google-gemini/gemini-cli/blob/main/docs/tools/mcp-server.md)

## GitHub Copilot CLI

GitHub Copilot CLI supports local MCP servers through `~/.copilot/mcp-config.json`.

Config example:

```json
{
  "mcpServers": {
    "fdic": {
      "type": "local",
      "command": "npx",
      "args": ["-y", "fdic-mcp-server"],
      "env": {},
      "tools": ["*"]
    }
  }
}
```

CLI-based setup:

```bash
/mcp add
```

Or edit the config file directly, then check:

```bash
/mcp show
```

Notes:
- The built-in GitHub MCP server is separate; these instructions are only for adding this FDIC server.
- Copilot CLI makes newly added MCP servers available immediately without a restart.

Official docs:
- [Add MCP servers to Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-mcp-servers)

## Other MCP Hosts

Many other MCP hosts accept the same basic stdio pattern:

```json
{
  "mcpServers": {
    "fdic": {
      "command": "npx",
      "args": ["-y", "fdic-mcp-server"]
    }
  }
}
```

Before documenting a specific host in this repo, verify:
- that it currently supports MCP
- whether it expects local stdio, remote HTTP, or both
- where its config file lives
- whether it requires a restart or explicit enable step
