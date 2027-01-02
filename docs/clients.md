---
title: Client Setup
nav_group: setup
kicker: Setup
summary: Configure the server in Claude Code, Codex, Claude Desktop, ChatGPT, Gemini CLI, or GitHub Copilot CLI.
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

The plugin installs the MCP server, the FDIC conventions skill, and the guided workflows in one step.

```text
/plugin marketplace add jflamb/fdic-mcp-server
/plugin install fdic-mcp-server@fdic-mcp-server
```

This gives you:

- **MCP tools**: a local stdio server launched with `npx`, with the search, analysis, and comparison tools
- **Guided workflows**: `/fdic-bank-deep-dive`, `/fdic-examiner-overlay`, `/fdic-portfolio-surveillance`, and `/fdic-failure-forensics`
- **Conventions skill**: FDIC date, unit, and identifier rules the model follows when it uses the tools

To update an existing install, run these in a terminal, then restart Claude Code:

```bash
claude plugin marketplace update fdic-mcp-server
claude plugin update fdic-mcp-server@fdic-mcp-server
```

The same plugin also installs in [Codex](#codex). See [Skills and Workflows]({{ '/skills/' | relative_url }}) for what each workflow does and how to run it in other clients.

Manual local setup without the plugin:

```bash
claude mcp add fdic -- npx -y fdic-mcp-server
```

For a self-hosted HTTP server (replace the example URL with your own):

```bash
claude mcp add --transport http fdic https://your-server.example/mcp
```

Or share it with a project by adding it to `.mcp.json` at the project root. Keep the `type` field: Claude Code skips a `url` entry that doesn't have one.

```json
{
  "mcpServers": {
    "fdic": {
      "type": "http",
      "url": "https://your-server.example/mcp"
    }
  }
}
```

To add it for yourself across all projects, run the command above with `--scope user`.

Official docs:
- [Connect Claude Code to tools via MCP](https://code.claude.com/docs/en/mcp)

## Codex

Codex can install the same plugin:

```bash
codex plugin marketplace add jflamb/fdic-mcp-server
codex plugin add fdic-mcp-server@fdic-mcp-server
```

This gives you the MCP tools, the FDIC conventions skill, and the four guided workflows. Start a new Codex session after installing.

To update an existing install, run this, then start a new session:

```bash
codex plugin marketplace upgrade fdic-mcp-server
```

To run a workflow, type `$` and choose it, such as `fdic-bank-deep-dive`, or describe the report you want. See [Skills and Workflows]({{ '/skills/' | relative_url }}).

Manual local setup without the plugin:

```bash
codex mcp add fdic -- npx -y fdic-mcp-server
```

For a self-hosted HTTP server (replace the example URL with your own):

```bash
codex mcp add fdic --url https://your-server.example/mcp
```

Check the result with `codex mcp list`.

Official docs:
- [Codex plugins](https://developers.openai.com/codex/plugins)
- [Codex skills](https://developers.openai.com/codex/skills)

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
- [Get started with custom connectors using remote MCP](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)

## ChatGPT

ChatGPT connects to MCP servers over remote HTTPS rather than a local stdio process. Legacy HTTP+SSE is deprecated in MCP `2026-07-28`; this server supports Streamable HTTP (`POST /mcp`) only.

Use your own HTTPS MCP URL (example placeholder):

```text
https://your-server.example/mcp
```

In ChatGPT:

1. On the web, open **Plugins**.
2. Select the plus button, then **Add custom MCP server**.
3. Enter a name, and use `https://your-server.example/mcp` as the **Server URL**.
4. For authentication, choose **No authentication** unless your own deployment adds it.
5. Review the risk warning, then select **Create as a plugin**.
6. Install the new plugin, then select it in the conversation where you want to use it.

Workspace permissions can hide this option.

### Local ChatGPT App Validation

Use this loop when changing tool descriptors, app resources, widget HTML, or ChatGPT-specific metadata.

Start the HTTPS tunnel first, because the server needs to know its hostname:

```bash
ngrok http 3000
```

Then build and start the HTTP server in a second terminal. Replace `<your-ngrok-host>` with the tunnel hostname, without `https://`:

```bash
npm install
npm run build
ALLOWED_HOSTS="<your-ngrok-host>,localhost,127.0.0.1" TRANSPORT=http PORT=3000 node dist/index.js
```

Without `ALLOWED_HOSTS`, the server accepts only local hostnames and answers tunneled requests with `403 Invalid Host`.

Inspect the local endpoint with MCP Inspector before opening ChatGPT:

```text
http://127.0.0.1:3000/mcp
```

Create or update the custom MCP server in ChatGPT with:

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

- stable public HTTPS `/mcp` endpoint, with its hostname in `ALLOWED_HOSTS`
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
- Custom MCP server availability in ChatGPT depends on plan and workspace settings.
- For Business and Enterprise/Edu workspaces, admins may need to allow custom apps first.
- The `search` and `fetch` tools are enabled by default (profile `all`, `chatgpt`, or `chatgpt-canonical`) for ChatGPT-compatible retrieval, including institution, failure, branch, and schema results. Other clients can set `FDIC_MCP_PROFILE` with `chatgpt-aliases` (as the plugin does) to expose namespaced `fdic_search` and `fdic_fetch` aliases without un-prefixed `search`/`fetch`.

Official docs:
- [OpenAI custom MCP servers](https://developers.openai.com/api/docs/guides/custom-mcp-server)
- [Apps in ChatGPT](https://help.openai.com/en/articles/11487775-connected-apps-in-chatgpt)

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
