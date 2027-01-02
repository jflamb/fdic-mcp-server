declare module "@semantic-release/commit-analyzer" {
  export function analyzeCommits(
    pluginConfig: Record<string, unknown>,
    context: {
      cwd?: string;
      commits: Array<{ hash: string; message: string }>;
      logger: { log: (...args: unknown[]) => void };
    },
  ): Promise<string | null>;
}

declare module "@semantic-release/release-notes-generator" {
  export function generateNotes(
    pluginConfig: Record<string, unknown>,
    context: {
      cwd?: string;
      commits: Array<{
        hash: string;
        message: string;
        committerDate?: string | Date;
      }>;
      lastRelease?: { gitTag?: string; gitHead?: string; version?: string };
      nextRelease?: { gitTag?: string; version?: string };
      options?: { repositoryUrl?: string };
      logger: { log: (...args: unknown[]) => void };
    },
  ): Promise<string>;
}

declare module "*scripts/lib/issue-batching.mjs" {
  export interface IssueRecord {
    number: number;
    title: string;
    body?: string;
    labels?: Array<{ name: string }>;
    url: string;
  }

  export interface IssueCategory {
    key: string;
    title: string;
    rationale: string;
  }

  export interface IssueBatch {
    id: string;
    title: string;
    rationale: string;
    category: string;
    issues: IssueRecord[];
  }

  export function classifyIssue(issue: IssueRecord): IssueCategory;
  export function buildIssueBatches(
    issues: IssueRecord[],
    options?: { maxBatchSize?: number },
  ): IssueBatch[];
  export function renderIssueBatchBrief(input: {
    repo: string;
    label: string;
    state: string;
    maxBatchSize: number;
    batches: IssueBatch[];
  }): string;
}

declare module "*scripts/prepare-issue-batches.mjs" {
  export function getRepositorySlug(options?: {
    env?: Record<string, string | undefined>;
    execFile?: (...args: unknown[]) => string;
    readPackageJson?: () => { repository?: { url?: string } };
  }): string;
}

declare module "*scripts/prepare-publication.mjs" {
  export function validateRelease(
    version: string,
    release: {
      tag_name?: string;
      published_at?: string | null;
      draft?: boolean;
      prerelease?: boolean;
    },
    commit: string,
  ): void;

  export function waitForNpm(
    version: string,
    commit: string,
    options?: {
      fetchFn?: (url: string) => Promise<Response>;
      sleep?: (ms: number) => Promise<void> | void;
    },
  ): Promise<Record<string, unknown>>;
}

declare module "*scripts/check-registry-publication.mjs" {
  export function checkRegistry(
    server: Record<string, unknown>,
    options?: {
      fetchFn?: (url: string) => Promise<Response>;
      requirePresent?: boolean;
    },
  ): Promise<boolean>;
}

declare module "*scripts/check-github-package.mjs" {
  export function checkGithubPackage(
    pkg: Record<string, unknown>,
    options?: {
      run?: (...args: unknown[]) => string;
      requirePresent?: boolean;
    },
  ): boolean;
}

declare module "*scripts/generate-docs-release-data.mjs" {
  export function formatReleaseDate(publishedAt: string | null): string | null;
  export function sanitizeReleaseBody(rawBody: string): string;
  export function summarizeReleaseBody(body: string): string;
}

declare module "*scripts/extensions/build-adapters.mjs" {
  export function normalizeSummary(summary: string | undefined | null): string;
  export function buildClaudeSkillFrontmatter(
    name: string,
    summary: string | undefined | null,
    extraLines?: string[],
  ): string;
  export function parseCliArgs(argv: string[]): {
    outDir: string;
    schemasPath: string;
    schemasExplicit: boolean;
  };
  export function buildAdapters(options?: {
    outDir?: string;
    schemasPath?: string;
    schemasExplicit?: boolean;
  }): { total: number; sources: number };
}
