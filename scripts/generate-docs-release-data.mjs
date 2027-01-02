import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const packageJsonPath = path.join(repoRoot, "package.json");
const outputPath = process.env.DOCS_LATEST_RELEASE_OUTPUT
  ? path.resolve(process.env.DOCS_LATEST_RELEASE_OUTPUT)
  : path.join(repoRoot, "docs", "_data", "latest_release.json");

const releasesPath = path.join(path.dirname(outputPath), "releases.json");

async function main() {
  const packageJson = JSON.parse(await readFile(packageJsonPath, "utf8"));
  const repo = getRepositorySlug(packageJson);
  const latestRelease =
    (await fetchLatestRelease(repo)) ??
    getLatestReleaseFromGit(repo) ??
    getLatestReleaseFromPackage(repo, packageJson.version);

  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(latestRelease, null, 2)}\n`);

  console.log(
    `Wrote docs latest release data for ${latestRelease.tag_name} to ${outputPath}`,
  );

  const releases = await fetchReleases(repo);
  await writeFile(releasesPath, `${JSON.stringify(releases, null, 2)}\n`);
  console.log(
    `Wrote ${releases.length} releases to ${releasesPath}`,
  );
}

function getRepositorySlug(packageJson) {
  const repositoryUrl =
    typeof packageJson.repository === "string"
      ? packageJson.repository
      : packageJson.repository?.url;

  if (process.env.GITHUB_REPOSITORY) {
    return process.env.GITHUB_REPOSITORY;
  }

  if (!repositoryUrl) {
    throw new Error("Unable to determine repository slug for docs release data.");
  }

  const normalized = repositoryUrl
    .replace(/^git\+/, "")
    .replace(/^git@github\.com:/, "https://github.com/")
    .replace(/\.git$/, "");

  const match = normalized.match(/github\.com\/([^/]+\/[^/]+)$/);

  if (!match) {
    throw new Error(`Unsupported repository URL: ${repositoryUrl}`);
  }

  return match[1];
}

async function fetchLatestRelease(repo) {
  const apiBaseUrl = process.env.GITHUB_API_URL ?? "https://api.github.com";
  const url = `${apiBaseUrl}/repos/${repo}/releases/latest`;

  try {
    const response = await fetch(url, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "fdic-mcp-server-docs-release-data",
        ...(process.env.GITHUB_TOKEN
          ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` }
          : {}),
      },
    });

    if (!response.ok) {
      throw new Error(`GitHub API responded with ${response.status}`);
    }

    const release = await response.json();
    const body = sanitizeReleaseBody(release.body || "");

    return mapRelease({
      source: "github",
      tagName: release.tag_name,
      url: release.html_url,
      publishedAt: release.published_at,
      summary: summarizeReleaseBody(body),
      releaseName: release.name,
    });
  } catch (error) {
    console.warn(`Falling back from GitHub release API: ${error.message}`);
    return null;
  }
}

async function fetchReleases(repo, count = 10) {
  const apiBaseUrl = process.env.GITHUB_API_URL ?? "https://api.github.com";
  const url = `${apiBaseUrl}/repos/${repo}/releases?per_page=${count}`;

  try {
    const response = await fetch(url, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "fdic-mcp-server-docs-release-data",
        ...(process.env.GITHUB_TOKEN
          ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` }
          : {}),
      },
    });

    if (!response.ok) {
      throw new Error(`GitHub API responded with ${response.status}`);
    }

    const releases = await response.json();

    return releases.map((release) => {
      const version = release.tag_name.replace(/^v/, "");
      const body = sanitizeReleaseBody(release.body || "");
      return {
        tag_name: release.tag_name,
        version,
        display_name: `Version ${version}`,
        url: release.html_url,
        published_at: release.published_at,
        published_date: formatReleaseDate(release.published_at),
        body,
        summary: summarizeReleaseBody(body),
      };
    });
  } catch (error) {
    console.warn(`Failed to fetch releases list: ${error.message}`);
    return [];
  }
}

function getLatestReleaseFromGit(repo) {
  try {
    const output = execFileSync(
      "git",
      ["tag", "--list", "v*", "--sort=-version:refname"],
      { cwd: repoRoot, encoding: "utf8" },
    );
    const tagName = output
      .split("\n")
      .map((line) => line.trim())
      .find(Boolean);

    if (!tagName) {
      return null;
    }

    return mapRelease({
      source: "git",
      tagName,
      url: `https://github.com/${repo}/releases/tag/${tagName}`,
      summary: `Published release ${tagName} from the repository tags.`,
    });
  } catch (error) {
    console.warn(`Falling back from git tags: ${error.message}`);
    return null;
  }
}

function getLatestReleaseFromPackage(repo, version) {
  const tagName = version.startsWith("v") ? version : `v${version}`;

  return mapRelease({
    source: "package",
    tagName,
    url: `https://github.com/${repo}/releases/latest`,
    summary: `Latest release data was unavailable during the docs build. See GitHub Releases for ${tagName}.`,
  });
}

function mapRelease({ source, tagName, url, publishedAt = null, summary, releaseName = null }) {
  const version = tagName.replace(/^v/, "");

  return {
    source,
    tag_name: tagName,
    version,
    display_name: `Version ${version}`,
    release_name: releaseName || tagName,
    url,
    published_at: publishedAt,
    summary,
  };
}

// Jekyll renders timestamps in UTC, which puts evening releases on the next day.
export function formatReleaseDate(publishedAt) {
  if (!publishedAt) {
    return null;
  }

  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "long",
    timeZone: "America/New_York",
  }).format(new Date(publishedAt));
}

function stripHtmlUntilStable(text, pattern) {
  let current = text;
  let previous;
  do {
    previous = current;
    current = current.replace(pattern, "");
  } while (current !== previous);
  return current;
}

export function sanitizeReleaseBody(rawBody) {
  if (!rawBody) {
    return "";
  }

  let body = rawBody.replace(/\r\n?/g, "\n").trim();

  // Strip redundant semantic-release top heading (docs template already renders ## Version X.Y.Z).
  body = body.replace(/^#{1,2}\s+\[?\d+\.\d+\.\d+[^\n]*\n+/, "");

  // Preserve fenced code blocks, inline code spans, and Markdown autolinks before HTML cleanup.
  const preserved = [];
  const mask = (value) => {
    const token = `\u0000PRESERVED_${preserved.length}\u0000`;
    preserved.push(value);
    return token;
  };

  body = body
    .replace(/```[\s\S]*?```/g, (match) => mask(match))
    .replace(/`[^`\n]+`/g, (match) => mask(match))
    .replace(/<(?:https?:\/\/|mailto:)[^>\s]+>/gi, (match) => mask(match));

  // Drop collapsible Dependabot HTML blocks (including nested <details>), script/style bodies, and comments.
  body = stripHtmlUntilStable(
    body,
    /<details\b[^>]*>(?:(?!<details\b)[\s\S])*?<\/details>/gi,
  );
  body = stripHtmlUntilStable(body, /<script\b[^>]*>[\s\S]*?<\/script>/gi);
  body = stripHtmlUntilStable(body, /<style\b[^>]*>[\s\S]*?<\/style>/gi);
  body = stripHtmlUntilStable(body, /<!--[\s\S]*?-->/g);

  // Convert common inline/block HTML fragments leaked from Dependabot bodies into safe Markdown.
  if (/<\/?[a-z][^>]*>/i.test(body)) {
    body = body
      .replace(
        /<a\s+[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi,
        (_match, href, label) => {
          const cleanLabel = label.replace(/\s+/g, " ").trim();
          const trimmedHref = href.trim();
          return /^https?:\/\//i.test(trimmedHref)
            ? `[${cleanLabel}](${trimmedHref})`
            : cleanLabel;
        },
      )
      .replace(
        /<code>([\s\S]*?)<\/code>/gi,
        (_match, code) => mask(`\`${code.replace(/\s+/g, " ").trim()}\``),
      )
      .replace(
        /<strong>([\s\S]*?)<\/strong>/gi,
        (_match, text) => `**${text.replace(/\s+/g, " ").trim()}**`,
      )
      .replace(
        /<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/gi,
        (_match, heading) => `\n#### ${heading.replace(/\s+/g, " ").trim()}\n`,
      )
      .replace(
        /<li\b[^>]*>([\s\S]*?)<\/li>/gi,
        (_match, item) => `\n* ${item.replace(/\s+/g, " ").trim()}\n`,
      )
      .replace(/<br\s*\/?>/gi, "\n");

    body = stripHtmlUntilStable(body, /<\/?[a-z][^>]*>/gi);
  }

  // Strip git sign-off/co-author trailers and demote any h1/h2 headings inside a release body.
  body = body
    .replace(/^(?:Signed-off-by|Co-authored-by):[^\n]*$/gim, "")
    .replace(/^#{1,2}\s+/gm, "### ");

  // Restore preserved code spans, fenced blocks, and Markdown autolinks (looping for nested masks).
  for (let pass = 0; pass <= preserved.length && /\u0000PRESERVED_\d+\u0000/.test(body); pass += 1) {
    body = body.replace(
      /\u0000PRESERVED_(\d+)\u0000/g,
      (_match, index) => preserved[Number(index)] ?? "",
    );
  }

  body = body
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return body;
}

export function summarizeReleaseBody(body) {
  if (!body) {
    return "See the GitHub release notes for the latest published changes.";
  }

  const sectionSummary = summarizeReleaseSections(body);

  if (sectionSummary) {
    return sectionSummary;
  }

  const firstParagraph = body
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .find((part) => part && !part.startsWith("#"));

  if (!firstParagraph) {
    return "See the GitHub release notes for the latest published changes.";
  }

  return stripMarkdown(firstParagraph).slice(0, 220);
}

function summarizeReleaseSections(body) {
  const lines = body.split("\n");
  let currentHeading = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();

    if (line.startsWith("### ")) {
      currentHeading = stripMarkdown(line.slice(4));
      continue;
    }

    if (!currentHeading || (!line.startsWith("* ") && !line.startsWith("- "))) {
      continue;
    }

    const bullet = cleanReleaseBullet(line.slice(2));

    if (!bullet) {
      continue;
    }

    const headingPrefix = (
      currentHeading.endsWith("s") ? currentHeading : `${currentHeading}s`
    ).toLowerCase();

    return `${headingPrefix} in the latest published release, including ${bullet}.`
      .replace(/\s+/g, " ")
      .slice(0, 220);
  }

  return null;
}

const ISSUE_REF_LIST =
  "(?:[\\w.-]+\\/[\\w.-]+)?#\\d+(?:[\\s,]+(?:[\\w.-]+\\/[\\w.-]+)?#\\d+)*";
const TRAILING_CLOSES_RE = new RegExp(
  `,?\\s+(?:closes|closed|close|fixes|fixed|fix|resolves|resolved|resolve|references|refs?)\\s+${ISSUE_REF_LIST}\\s*$`,
  "i",
);
const TRAILING_ISSUE_PARENS_RE = new RegExp(`\\s*\\(${ISSUE_REF_LIST}\\)\\s*$`);

function cleanReleaseBullet(rawText) {
  let text = stripMarkdown(rawText);
  let previous;

  do {
    previous = text;
    text = text
      .replace(/\.+$/, "")
      .replace(TRAILING_CLOSES_RE, "")
      .replace(/\s*\([a-f0-9]{7,40}\)\s*$/i, "")
      .replace(TRAILING_ISSUE_PARENS_RE, "")
      .trim();
  } while (text !== previous);

  return text;
}

function stripMarkdown(text) {
  const codeSpans = [];
  let cleaned = text.replace(/`([^`]+)`/g, (_match, code) => {
    const token = `\u0000CODE${codeSpans.length}\u0000`;
    codeSpans.push(code);
    return token;
  });

  cleaned = cleaned
    .replace(/!?\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^\s*(?:#{1,6}\s+|(?:>\s*)+|[-*+]\s+)/gm, "")
    .replace(/\*\*(?!\s)(.+?)(?<!\s)\*\*/g, "$1")
    .replace(/\*(?!\s)([^*]+?)(?<!\s)\*/g, "$1")
    .replace(/(?<!\w)__(?!\s)([^_\n]+?)(?<!\s)__(?!\w)/g, "$1")
    .replace(/(?<!\w)_(?!\s|_)([^_\n]+?)(?<!\s|_)_(?!\w)/g, "$1")
    .replace(/~~(?!\s)(.+?)(?<!\s)~~/g, "$1");

  cleaned = cleaned.replace(
    /\u0000CODE(\d+)\u0000/g,
    (_match, index) => codeSpans[Number(index)] ?? "",
  );

  return cleaned.replace(/\s+/g, " ").trim();
}

const isEntrypoint =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  await main();
}
