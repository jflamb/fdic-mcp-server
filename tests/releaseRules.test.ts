import fs from "node:fs";
import { analyzeCommits } from "@semantic-release/commit-analyzer";
import { describe, expect, it } from "vitest";

const config = JSON.parse(fs.readFileSync(".releaserc.json", "utf8"));
const [, options] = config.plugins.find(
  (plugin: unknown) => Array.isArray(plugin) && plugin[0] === "@semantic-release/commit-analyzer",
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
});
