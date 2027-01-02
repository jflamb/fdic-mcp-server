import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  sanitizeReleaseBody,
  summarizeReleaseBody,
} from "../scripts/generate-docs-release-data.mjs";

const repoRoot = process.cwd();

const readRepoFile = (relativePath: string) =>
  readFileSync(path.join(repoRoot, relativePath), "utf8");

function listPublishedDocMarkdownFiles(dirRelative = "docs"): string[] {
  const fullDir = path.join(repoRoot, dirRelative);
  const entries = readdirSync(fullDir, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    const rel = path.join(dirRelative, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "plans" || entry.name.startsWith("_")) continue;
      files.push(...listPublishedDocMarkdownFiles(rel));
    } else if (entry.name.endsWith(".md") && rel !== path.join("docs", "development-workflow.md")) {
      files.push(rel);
    }
  }

  return files;
}

describe("docs site review v2 follow-up", () => {
  it("keeps section navigation as a lightweight tab row without headings", () => {
    const sectionNav = readRepoFile("docs/_includes/section-nav.html");

    expect(sectionNav).toContain('<nav class="section-nav"');
    expect(sectionNav).toContain('class="section-nav__links"');
    expect(sectionNav).not.toContain("<h2>");
    expect(sectionNav).not.toContain("<h3>");
  });

  it("marks desktop and mobile page toc containers as navigation landmarks", () => {
    const pageToc = readRepoFile("docs/_includes/page-toc.html");
    const mobilePageToc = readRepoFile("docs/_includes/mobile-page-toc.html");

    expect(pageToc).toContain('<nav class="page-toc" aria-label="On this page"');
    expect(mobilePageToc).toContain('<nav class="mobile-page-toc" aria-label="On this page"');
  });

  it("keeps the mobile nav toggle labeled and the search dialog focus-managed", () => {
    const layout = readRepoFile("docs/_layouts/default.html");
    const docsScript = readRepoFile("docs/assets/js/docs.js");

    expect(layout).toContain('aria-label="Site navigation"');
    expect(docsScript).toContain('panel.addEventListener("keydown"');
    expect(docsScript).toContain('results.dataset.loading = isLoading ? "true" : "false"');
  });

  it("removes the redundant getting started read-next block and keeps print cleanup styles", () => {
    const gettingStarted = readRepoFile("docs/getting-started.md");
    const docsCss = readRepoFile("docs/assets/css/docs.css");

    expect(gettingStarted).not.toContain("## What To Read Next");
    expect(docsCss).toContain("@media print");
    expect(docsCss).toContain(".prev-next");
    expect(docsCss).toContain(".site-footer");
  });

  it("keeps the retired demo page useful without loading a chat service", () => {
    const layout = readRepoFile("docs/_layouts/default.html");
    const tryItPage = readRepoFile("docs/try-it.md");

    expect(layout).not.toContain("data-chat-endpoint");
    expect(layout).not.toContain("/assets/js/chatbot.js");
    expect(tryItPage).not.toContain("data-chatbot-open");
    expect(tryItPage).toContain("retired");
    expect(tryItPage).toContain("/getting-started/");
  });

  it("distributes local MCP configuration without a retired public remote", () => {
    const registry = JSON.parse(readRepoFile("server.json"));
    const plugin = JSON.parse(readRepoFile(".claude-plugin/plugin.json"));

    expect(registry.remotes ?? []).toEqual([]);
    expect(registry.packages).toEqual(expect.arrayContaining([
      expect.objectContaining({ identifier: "fdic-mcp-server", transport: { type: "stdio" } }),
    ]));
    expect(plugin.mcpServers.fdic).toEqual({
      command: "npx",
      args: ["-y", "fdic-mcp-server"],
      env: { FDIC_MCP_PROFILE: "core,analysis,chatgpt-aliases,prompts,resources" },
    });
  });

  it("avoids unprefixed root-relative links in published docs markdown", () => {
    const offenders: string[] = [];

    for (const relPath of listPublishedDocMarkdownFiles()) {
      const content = readRepoFile(relPath);
      const body = content.replace(/^---\n[\s\S]*?\n---\n?/, "");
      if (/\]\(\/[^)]*\)|href="\/[^"]*"/.test(body)) {
        offenders.push(relPath);
      }
    }

    expect(offenders).toEqual([]);
  });

  it("excludes internal workflow docs and redirects superseded legacy release pages", () => {
    const config = readRepoFile("docs/_config.yml");
    const v120 = readRepoFile("docs/release-notes/v1.2.0.md");
    const v130 = readRepoFile("docs/release-notes/v1.3.0.md");

    expect(config).toContain("- development-workflow.md");
    for (const legacy of [v120, v130]) {
      expect(legacy).toContain("layout: redirect");
      expect(legacy).toContain("redirect_to: /release-notes/");
      expect(legacy).toContain("sitemap: false");
    }
  });

  it("documents retrieval aliases, MCP prompts, MCP resources, profiles, and Claude Code compatibility", () => {
    const toolRef = readRepoFile("docs/tool-reference.md");
    const compat = readRepoFile("docs/compatibility-matrix.md");
    const troubleshooting = readRepoFile("docs/troubleshooting.md");

    expect(toolRef).toContain("`fdic_search`");
    expect(toolRef).toContain("`fdic_fetch`");
    expect(toolRef).toContain("`bank_deep_dive`");
    expect(toolRef).toContain("`failure_forensics`");
    expect(toolRef).toContain("`portfolio_surveillance`");
    expect(toolRef).toContain("`examiner_overlay`");
    expect(toolRef).toContain("`fdic://schemas/index`");
    expect(toolRef).toContain("`ui://widget/fdic-bank-deep-dive-v1.html`");
    expect(toolRef).toContain("`FDIC_MCP_PROFILE`");

    expect(compat).toContain("| Claude Code |");
    expect(troubleshooting).not.toContain("over HTTP or SSE");
    expect(troubleshooting).toContain("Streamable HTTP");
  });

  it("rebuilds GitHub Pages after Release completes without canceling active deploys", () => {
    const pagesWorkflow = readRepoFile(".github/workflows/pages.yml");

    expect(pagesWorkflow).toContain("workflow_run:");
    expect(pagesWorkflow).toContain("- Release");
    expect(pagesWorkflow).toContain("cancel-in-progress: false");
    expect(pagesWorkflow).toContain("GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}");
  });

  it("sanitizes duplicate headings and leaked Dependabot HTML from release note bodies", () => {
    const messyRelease = [
      "## [4.0.0](https://github.com/jflamb/fdic-mcp-server/compare/v3.1.0...v4.0.0) (2026-12-29)",
      "",
      "### ⚠ BREAKING CHANGES",
      "",
      '* **deps-dev:** messages (<a href="https://example.com/commit/abc">abc</a>)</li>',
      "</ul>",
      "<h3>Features</h3>",
      "<ul>",
      '<li>align <code>presets</code> (<a href="https://example.com/1">#1</a>)</li>',
      '<li>block <a href="javascript:alert(1)">unsafe link</a></li>',
      "</ul>",
      "<h2>Related Issue</h2>",
      "<details><summary>Outer</summary><details><summary>Inner</summary>inner</details>trailing outer noise</details>",
      "<script>alert('xss')</script><style>body{display:none}</style>",
      "<scr<script>ipt>nested</script>",
      "Signed-off-by: dependabot[bot] <support@github.com>",
    ].join("\n");

    const cleaned = sanitizeReleaseBody(messyRelease);

    expect(cleaned).not.toMatch(/^##\s+/m);
    expect(cleaned).not.toMatch(/<\/?[a-z][^>]*>/i);
    expect(cleaned).not.toContain("Signed-off-by:");
    expect(cleaned).not.toContain("Outer");
    expect(cleaned).not.toContain("trailing outer noise");
    expect(cleaned).not.toContain("javascript:");
    expect(cleaned).not.toContain("alert('xss')");
    expect(cleaned).not.toContain("display:none");
    expect(cleaned).toContain("[abc](https://example.com/commit/abc)");
    expect(cleaned).toContain("`presets`");
    expect(cleaned).toContain("unsafe link");
    expect(summarizeReleaseBody(cleaned)).toContain("breaking changes");
  });

  it("preserves angle-bracket placeholders in code spans, fenced blocks, and autolinks", () => {
    const normalRelease = [
      "## [4.2.0](https://github.com/jflamb/fdic-mcp-server/compare/v4.1.2...v4.2.0) (2027-01-02)",
      "",
      "### Features",
      "",
      "* support `institution:<CERT>`, `fdic://schemas/<endpoint>`, and `Promise<Response>` (see <https://example.com/docs>)",
      "<li>see <code><https://example.com/nested></code></li>",
      "",
      "```bash",
      "# run locally",
      "npx fdic-mcp-server",
      "```",
      "",
      "```ts",
      "type Result = Promise<Array<Record<string, unknown>>>;",
      "```",
    ].join("\n");

    const cleaned = sanitizeReleaseBody(normalRelease);

    expect(cleaned).not.toContain("\u0000PRESERVED_");
    expect(cleaned).toContain("`institution:<CERT>`");
    expect(cleaned).toContain("`fdic://schemas/<endpoint>`");
    expect(cleaned).toContain("`Promise<Response>`");
    expect(cleaned).toContain("<https://example.com/docs>");
    expect(cleaned).toContain("`<https://example.com/nested>`");
    expect(cleaned).toContain("# run locally");
    expect(cleaned).not.toContain("### run locally");
    expect(cleaned).toContain("Promise<Array<Record<string, unknown>>>");
  });
});
