import fs from "node:fs";
import { analyzeCommits } from "@semantic-release/commit-analyzer";
import { generateNotes } from "@semantic-release/release-notes-generator";
import { describe, expect, it } from "vitest";

const config = JSON.parse(fs.readFileSync(".releaserc.json", "utf8"));
const [, options] = config.plugins.find(
  (plugin: unknown) => Array.isArray(plugin) && plugin[0] === "@semantic-release/commit-analyzer",
);
const [, notesOptions] = config.plugins.find(
  (plugin: unknown) =>
    Array.isArray(plugin) && plugin[0] === "@semantic-release/release-notes-generator",
);

const releaseFor = (message: string, pluginConfig = options) =>
  analyzeCommits(pluginConfig, {
    cwd: process.cwd(),
    commits: [{ hash: "a".repeat(40), message }],
    logger: { log: () => {} },
  });

// From #292, which released v4.0.0 by mistake. semantic-release 25 read the
// line starting "breaking change messages" as a breaking change of ours.
const quotedNotes = `<h3>Bug Fixes</h3>
<li><strong>tests:</strong> adjust header pattern and formatting for
breaking change messages (<a
href="https://github.com/semantic-release/commit-analyzer/commit/328013b">328013b</a>)</li>
<h3>BREAKING CHANGES</h3>
BREAKING CHANGE: a minimum of node v26.13.0 is required.`;

const updates = [
  "chore(deps-dev): bump @semantic-release/commit-analyzer from 12.0.0 to 14.0.0 (#292)",
  "chore(deps): bump hono from 4.13.20 to 4.13.28 (#284)",
  "chore(deps): bump the npm-minor-and-patch group across 1 directory with 11 updates (#282)",
];

describe("release rules", () => {
  it("would release a quoted breaking change without our rule", async () => {
    const { releaseRules: _rules, ...withoutRules } = options;
    expect(await releaseFor(`${updates[0]}\n\n${quotedNotes}`, withoutRules)).toBe("major");
  });

  it.each(updates)("never releases a Dependabot update: %s", async (title) => {
    expect(await releaseFor(title)).toBeNull();
    expect(await releaseFor(`${title}\n\n${quotedNotes}`)).toBeNull();
  });

  it.each([
    ["feat!: drop a tool", "major"],
    ["feat: rename a tool\n\nBREAKING CHANGE: the old name is gone.", "major"],
    ["chore(deps)!: drop Node 20", "major"],
    ["chore(deps)!: bump the minimum Node version", "major"],
    ["chore(deps): drop Node 20\n\nBREAKING CHANGE: Node 22 is now required.", "major"],
    ["feat: add a tool", "minor"],
    ["fix: correct a ranking", "patch"],
  ])("still releases a deliberate change: %s", async (message, type) => {
    expect(await releaseFor(message)).toBe(type);
  });

  it("generates release notes for semantic-release v26 commits without committerDate errors", async () => {
    const notes = await generateNotes(notesOptions, {
      cwd: process.cwd(),
      commits: [
        {
          hash: "3911b0264510aee3f8bf8103caa3a3b3fe90e5ed",
          message: "feat: align MCP 2026-07-28 cancellation, extensions, caching, and hardening (#295)",
          committerDate: new Date("2027-01-01T19:39:32Z") as unknown as string,
        },
      ],
      lastRelease: { gitTag: "v4.0.0", gitHead: "a".repeat(40), version: "4.0.0" },
      nextRelease: { gitTag: "v4.1.0", version: "4.1.0" },
      options: { repositoryUrl: "https://github.com/jflamb/fdic-mcp-server.git" },
      logger: { log: () => {} },
    });

    expect(notes).toContain("4.1.0");
    expect(notes).toContain("align MCP 2026-07-28");
  });

  it("keeps hoisted @semantic-release plugins aligned with semantic-release's own major versions", () => {
    const srPkg = JSON.parse(
      fs.readFileSync("node_modules/semantic-release/package.json", "utf8"),
    );
    for (const pluginName of [
      "@semantic-release/commit-analyzer",
      "@semantic-release/release-notes-generator",
      "@semantic-release/npm",
      "@semantic-release/github",
    ]) {
      const installed = JSON.parse(
        fs.readFileSync(`node_modules/${pluginName}/package.json`, "utf8"),
      );
      const expectedRange: string = srPkg.dependencies[pluginName];
      const expectedMajor = expectedRange.match(/\d+/)?.[0];
      const installedMajor = installed.version.split(".")[0];
      expect(installedMajor, `${pluginName} (${installed.version}) vs ${expectedRange}`).toBe(
        expectedMajor,
      );
    }
  });

  it("groups semantic-release and @semantic-release/* together in Dependabot before catch-all groups", async () => {
    const { parse } = await import("yaml");
    const dependabot = parse(fs.readFileSync(".github/dependabot.yml", "utf8"));
    const npmUpdate = dependabot.updates.find(
      (entry: { "package-ecosystem"?: string }) => entry["package-ecosystem"] === "npm",
    );
    const groupNames = Object.keys(npmUpdate.groups);
    const srGroup = npmUpdate.groups["semantic-release"];

    expect(srGroup).toBeDefined();
    expect(srGroup.patterns).toEqual(
      expect.arrayContaining(["semantic-release", "@semantic-release/*"]),
    );
    expect(srGroup["update-types"]).toBeUndefined();
    expect(groupNames.indexOf("semantic-release")).toBeLessThan(
      groupNames.indexOf("npm-minor-and-patch"),
    );
  });
});
