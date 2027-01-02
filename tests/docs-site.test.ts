import { readdirSync, readFileSync, readlinkSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import {
  formatReleaseDate,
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

  it("distributes local MCP configuration and portable plugin workflow skills without a retired public remote", () => {
    const registry = JSON.parse(readRepoFile("server.json"));
    const plugin = JSON.parse(readRepoFile(".claude-plugin/plugin.json"));
    const marketplace = JSON.parse(readRepoFile(".claude-plugin/marketplace.json"));

    expect(registry.remotes ?? []).toEqual([]);
    expect(registry.packages).toEqual(expect.arrayContaining([
      expect.objectContaining({ identifier: "fdic-mcp-server", transport: { type: "stdio" } }),
    ]));

    expect(marketplace.name).toBe("fdic-mcp-server");
    expect(marketplace.owner).toEqual({ name: "jflamb" });
    expect(marketplace.plugins).toHaveLength(1);
    expect(marketplace.plugins[0]).toEqual({ name: "fdic-mcp-server", source: "./" });
    expect(marketplace.plugins[0].path).toBeUndefined();
    expect(marketplace.plugins[0].version).toBeUndefined();
    expect(JSON.stringify(marketplace.plugins)).not.toContain("..");

    expect("version" in plugin).toBe(false);
    expect(plugin.version).toBeUndefined();
    expect(readRepoFile("scripts/sync-server-json.mjs")).not.toContain("plugin.json");

    expect(plugin.author).toEqual({ name: "jflamb" });
    expect(plugin.mcpServers.fdic).toEqual({
      command: "npx",
      args: ["-y", "fdic-mcp-server"],
      env: { FDIC_MCP_PROFILE: "core,analysis,chatgpt-aliases,prompts,resources" },
    });

    expect(plugin.skills).toBeUndefined();
    expect(readRepoFile("skills/fdic-mcp-server/SKILL.md")).toContain("---");

    // Claude Code and Codex both discover skills/<name>/SKILL.md, so the plugin
    // ships workflows there. Codex ignores Claude-only `commands` entries.
    expect(plugin.commands).toBeUndefined();

    for (const workflow of [
      "fdic-bank-deep-dive",
      "fdic-examiner-overlay",
      "fdic-failure-forensics",
      "fdic-portfolio-surveillance",
    ]) {
      const content = readRepoFile(`skills/${workflow}/SKILL.md`);
      const frontmatter = parseYaml(content.split("\n---\n")[0].slice(4)) as Record<string, unknown>;
      expect(frontmatter.name).toBe(workflow);
      expect(frontmatter.description).toEqual(expect.any(String));
      // Pre-approve FDIC tools only, never shell or file access.
      for (const tool of frontmatter["allowed-tools"] as string[]) {
        expect(tool).toMatch(/^mcp__(plugin_fdic-mcp-server_)?fdic__fdic_/);
      }
      // Links that make the workflows available in a checkout of this repository.
      expect(readlinkSync(path.join(repoRoot, ".claude/skills", workflow))).toBe(`../../skills/${workflow}`);
      expect(content).not.toContain("$ARGUMENTS");
      expect(content.startsWith("---\n")).toBe(true);
      expect(content).toContain("allowed-tools:");
      expect(content).not.toContain("allowed_tools:");
      expect(content).toContain("mcp__plugin_fdic-mcp-server_fdic__");
      expect(content).toContain("mcp__fdic__");
      expect(content).not.toMatch(/mcp__[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}__/i);
      expect(content).not.toContain(".agents/skills/");
      expect(content).not.toContain("src/fdicEndpointMetadata.ts");
    }
  });

  it("ships end-user FDIC domain conventions in skills/fdic-mcp-server/SKILL.md without contributor coding rules", () => {
    const pluginSkill = readRepoFile("skills/fdic-mcp-server/SKILL.md");

    expect(pluginSkill.startsWith("---\n")).toBe(true);
    const frontmatterMatch = pluginSkill.match(/^---\n([\s\S]*?)\n---\n/);
    expect(frontmatterMatch).not.toBeNull();
    const frontmatter = parseYaml(frontmatterMatch![1]) as Record<string, unknown>;
    expect(frontmatter.name).toBe("fdic-mcp-server");
    expect(typeof frontmatter.description).toBe("string");
    expect((frontmatter.description as string).trim().length).toBeGreaterThan(20);

    // Required FDIC domain conventions
    expect(pluginSkill).toContain("REPDTE");
    expect(pluginSkill).toContain("YYYYMMDD");
    expect(pluginSkill).toContain("YEAR");
    expect(pluginSkill).toContain("June 30");
    expect(pluginSkill).toContain("Summary of Deposits");
    expect(pluginSkill).toContain("FAILDATE");
    expect(pluginSkill).toContain("thousands of dollars");
    expect(pluginSkill).toContain("CERT");
    expect(pluginSkill).toContain("public_camels_proxy_v1");

    // Runtime schema discovery (no repo-internal paths)
    expect(pluginSkill).toContain("fdic://schemas/index");
    expect(pluginSkill).toContain("fdic://schemas/<endpoint>");

    // Tool selection, profiles, QBP, retrieval aliases, and bundled slash commands
    expect(pluginSkill).toContain("FDIC_MCP_PROFILE");
    expect(pluginSkill).toContain("fdic_search_institutions");
    expect(pluginSkill).toContain("fdic_analyze_bank_health");
    expect(pluginSkill).toContain("fdic_qbp_lite_data");
    expect(pluginSkill).toContain("fdic_search");
    expect(pluginSkill).toContain("fdic_fetch");
    expect(pluginSkill).toContain("/fdic-bank-deep-dive");
    expect(pluginSkill).toContain("/fdic-failure-forensics");
    expect(pluginSkill).toContain("/fdic-portfolio-surveillance");
    expect(pluginSkill).toContain("/fdic-examiner-overlay");

    // Must not leak repo-contributor TypeScript/Express/vitest instructions or repo-internal paths
    expect(pluginSkill).not.toContain("fdic-mcp-server-conventions");
    expect(pluginSkill).not.toContain("TypeScript");
    expect(pluginSkill).not.toContain("Express");
    expect(pluginSkill).not.toContain("vitest");
    expect(pluginSkill).not.toContain("*.test.ts");
    expect(pluginSkill).not.toContain("src/fdicEndpointMetadata.ts");
    expect(pluginSkill).not.toContain("ECC Tools");

    // Repo-local contributor skill remains scoped to .claude/skills and .agents/skills
    const contributorSkill = readRepoFile(".claude/skills/fdic-mcp-server/SKILL.md");
    expect(contributorSkill).toContain("name: fdic-mcp-server-conventions");
    expect(contributorSkill).not.toContain("sync-source: skills/fdic-mcp-server/SKILL.md");
    expect(contributorSkill).toContain("sync-source: .agents/skills/fdic-mcp-server/SKILL.md");
    const withoutComments = contributorSkill.replace(/\n(?:<!-- .* -->\n)+/, "");
    expect(withoutComments).toBe(readRepoFile(".agents/skills/fdic-mcp-server/SKILL.md"));

    const eccTools = JSON.parse(readRepoFile(".claude/ecc-tools.json")) as {
      managedFiles: string[];
    };
    expect(eccTools.managedFiles).not.toContain("skills/fdic-mcp-server/SKILL.md");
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

  it("excludes internal workflow docs and keeps sitemap: false on all redirect pages", () => {
    const config = readRepoFile("docs/_config.yml");
    const v120 = readRepoFile("docs/release-notes/v1.2.0.md");
    const v130 = readRepoFile("docs/release-notes/v1.3.0.md");
    const examinerSupport = readRepoFile("docs/examiner-support.md");

    expect(config).toContain("- development-workflow.md");
    for (const legacy of [v120, v130]) {
      expect(legacy).toContain("layout: redirect");
      expect(legacy).toContain("redirect_to: /release-notes/");
      expect(legacy).toContain("sitemap: false");
    }
    expect(examinerSupport).toContain("layout: redirect");
    expect(examinerSupport).toContain("sitemap: false");

    const redirectPagesWithoutSitemapFalse: string[] = [];
    for (const relPath of listPublishedDocMarkdownFiles()) {
      const content = readRepoFile(relPath);
      const frontmatter = content.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? "";
      if (/^layout:\s*redirect\b/m.test(frontmatter) && !/^sitemap:\s*false\b/m.test(frontmatter)) {
        redirectPagesWithoutSitemapFalse.push(relPath);
      }
    }
    expect(redirectPagesWithoutSitemapFalse).toEqual([]);
  });

  it("documents retrieval aliases, MCP prompts, MCP resources, profiles, and Claude Code compatibility", () => {
    const toolRef = readRepoFile("docs/tool-reference.md");
    const compat = readRepoFile("docs/compatibility-matrix.md");
    const troubleshooting = readRepoFile("docs/troubleshooting.md");
    const readme = readRepoFile("README.md");

    for (const doc of [toolRef, readme]) {
      expect(doc).toContain("`fdic_qbp_lite_data`");
      expect(doc).toContain("`fdic_search`");
      expect(doc).toContain("`fdic_fetch`");
      expect(doc).toContain("`bank_deep_dive`");
      expect(doc).toContain("`failure_forensics`");
      expect(doc).toContain("`portfolio_surveillance`");
      expect(doc).toContain("`examiner_overlay`");
      expect(doc).toContain("`fdic://schemas/index`");
      expect(doc).toContain("`fdic://schemas/<endpoint>`");
      expect(doc).toContain("`ui://widget/fdic-bank-deep-dive-v1.html`");
      expect(doc).toContain("`FDIC_MCP_PROFILE`");
    }

    expect(readme).toContain("/plugin marketplace add jflamb/fdic-mcp-server");
    expect(readme).toContain("/plugin install fdic-mcp-server@fdic-mcp-server");
    expect(readme).toContain("/fdic-bank-deep-dive");
    expect(readme).toContain("/fdic-examiner-overlay");
    expect(readme).toContain("/fdic-portfolio-surveillance");
    expect(readme).toContain("/fdic-failure-forensics");
    expect(readme).toContain("https://jflamb.github.io/fdic-mcp-server/release-notes/");
    expect(readme).not.toContain("./docs/release-notes/index.md");

    expect(compat).toContain("| Claude Code |");
    expect(troubleshooting).not.toContain("over HTTP or SSE");
    expect(troubleshooting).toContain("Streamable HTTP");
  });

  it("rebuilds GitHub Pages after Release completes only when a release targets head_sha", () => {
    const pagesWorkflow = readRepoFile(".github/workflows/pages.yml");

    expect(pagesWorkflow).toContain("workflow_run:");
    expect(pagesWorkflow).toContain("- Release");
    expect(pagesWorkflow).toContain("cancel-in-progress: false");
    expect(pagesWorkflow).toContain("GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}");
    expect(pagesWorkflow).toContain("HEAD_SHA: ${{ github.event.workflow_run.head_sha }}");
    expect(pagesWorkflow).toContain("needs: check");
    expect(pagesWorkflow).toContain("needs.check.outputs.should_deploy == 'true'");
    expect(pagesWorkflow).toContain("needs.build.result == 'success'");
  });

  it("dates releases in Eastern time so evening releases keep their day", () => {
    expect(formatReleaseDate("2027-01-02T02:08:50Z")).toBe("January 1, 2027");
    expect(formatReleaseDate("2026-09-18T15:58:32Z")).toBe("September 18, 2026");
    expect(formatReleaseDate(null)).toBeNull();
    expect(readRepoFile("docs/release-notes/index.md")).toContain("release.published_date");
  });

  it("documents setup steps that work against the server's defaults", () => {
    const clients = readRepoFile("docs/clients.md");
    const jsonBlocks = [...clients.matchAll(/```json\n([\s\S]*?)```/g)].map(
      (match) => JSON.parse(match[1]) as { mcpServers: Record<string, Record<string, unknown>> },
    );

    // Claude Code skips a `url` entry that has no `type`.
    for (const server of jsonBlocks.flatMap((block) => Object.values(block.mcpServers))) {
      if ("url" in server) expect(server.type).toBe("http");
    }

    // The server rejects tunneled hostnames unless ALLOWED_HOSTS names them.
    for (const doc of [clients, readRepoFile("docs/troubleshooting.md")]) {
      for (const line of doc.split("\n").filter((value) => /TRANSPORT=http.*(node|fdic-mcp-server)/.test(value))) {
        expect(line).toMatch(/ALLOWED_HOSTS="<your-/);
      }
    }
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

  it("preserves identifiers and hyphens and strips trailing semantic-release references in summaries", () => {
    const v412Release = [
      "## [4.1.2](https://github.com/jflamb/fdic-mcp-server/compare/v4.1.1...v4.1.2) (2027-01-01)",
      "",
      "### Bug Fixes",
      "",
      "* propagate history/FRED aborts, classify FDIC_TIMEOUT, and align qbpLite catalog ([#303](https://github.com/jflamb/fdic-mcp-server/issues/303)) ([816caeb](https://github.com/jflamb/fdic-mcp-server/commit/816caeb05803c9b73228cab78b4530c29ed1d276)), references [#297](https://github.com/jflamb/fdic-mcp-server/issues/297) [#302](https://github.com/jflamb/fdic-mcp-server/issues/302)",
    ].join("\n");

    const summary = summarizeReleaseBody(sanitizeReleaseBody(v412Release));

    expect(summary).toBe(
      "bug fixes in the latest published release, including propagate history/FRED aborts, classify FDIC_TIMEOUT, and align qbpLite catalog.",
    );

    const hyphenatedRelease = [
      "### Features",
      "",
      "* **server-side:** support `fdic_qbp_lite_data` and _non-reproducible_ exclusions for MCP 2026-07-28 ([#285](https://github.com/jflamb/fdic-mcp-server/issues/285)) ([8afc88a](https://github.com/jflamb/fdic-mcp-server/commit/8afc88a6d45bb78d77733c7ecd6c81ff1b63debe)), closes [#212](https://github.com/jflamb/fdic-mcp-server/issues/212)",
    ].join("\n");

    expect(summarizeReleaseBody(hyphenatedRelease)).toBe(
      "features in the latest published release, including server-side: support fdic_qbp_lite_data and non-reproducible exclusions for MCP 2026-07-28.",
    );

    const paragraphFallback = "> Adds **client-side** `FDIC_MCP_PROFILE` support\n> for _self-hosted_ servers.";
    expect(summarizeReleaseBody(paragraphFallback)).toBe(
      "Adds client-side FDIC_MCP_PROFILE support for self-hosted servers.",
    );

    const codeSpanGlobs = [
      "### Features",
      "",
      "* support `fdic_search_*`, `fdic_get_*`, `docs/*.md`, `__dirname`, and `_meta_` values ([#310](https://example.com/310)) ([abcdef1](https://example.com/abcdef1)), closes [#309](https://example.com/309).",
    ].join("\n");

    expect(summarizeReleaseBody(codeSpanGlobs)).toBe(
      "features in the latest published release, including support fdic_search_*, fdic_get_*, docs/*.md, __dirname, and _meta_ values.",
    );

    const multiLineListFallback = "* First item\n* _use `FDIC_MCP_PROFILE` here_";
    expect(summarizeReleaseBody(multiLineListFallback)).toBe("First item use FDIC_MCP_PROFILE here");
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
