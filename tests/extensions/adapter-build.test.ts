import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import {
  buildClaudeSkillFrontmatter,
  normalizeSummary,
  parseCliArgs,
} from '../../scripts/extensions/build-adapters.mjs';

const ROOT = resolve(__dirname, '..', '..');
const COMMITTED_ADAPTERS_DIR = resolve(ROOT, 'adapters');
const COMMITTED_PLUGIN_SKILLS_DIR = resolve(ROOT, 'skills');
const COMMITTED_SCHEMAS_PATH = resolve(ROOT, 'extensions', 'shared', 'tool-schemas.json');

function listFilesRecursive(dir: string, baseDir = dir): string[] {
  if (!existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFilesRecursive(fullPath, baseDir));
    } else {
      results.push(relative(baseDir, fullPath));
    }
  }
  return results;
}

function extractFrontmatter(markdown: string): Record<string, unknown> {
  expect(markdown.startsWith('---\n')).toBe(true);
  const closingIdx = markdown.indexOf('\n---\n', 4);
  expect(closingIdx).toBeGreaterThan(0);
  const rawYaml = markdown.slice(4, closingIdx);
  return parseYaml(rawYaml) as Record<string, unknown>;
}

describe('Claude SKILL.md frontmatter normalization', () => {
  it('normalizes multi-line and extra-whitespace summaries to valid YAML frontmatter', () => {
    const messySummary = '  Line one with: colon\n\n  Line two\twith   tabs\r\n  and trailing spaces.   ';
    expect(normalizeSummary(messySummary)).toBe(
      'Line one with: colon Line two with tabs and trailing spaces.',
    );

    const frontmatter = buildClaudeSkillFrontmatter('test-skill', messySummary, [
      'allowed-tools:',
      '  - mcp__fdic__fdic_search_institutions',
    ]);

    const parsed = extractFrontmatter(frontmatter);
    expect(parsed.name).toBe('test-skill');
    expect((parsed.description as string).trim()).toBe(
      'Line one with: colon Line two with tabs and trailing spaces.',
    );
    expect(parsed['allowed-tools']).toEqual(['mcp__fdic__fdic_search_institutions']);
  });

  it('handles empty, whitespace-only, null, and YAML-special summaries without trailing whitespace', () => {
    for (const emptyInput of ['', '   \n\t  ', null, undefined]) {
      const fm = buildClaudeSkillFrontmatter('empty-skill', emptyInput);
      expect(fm).not.toContain('  \n');
      const parsed = extractFrontmatter(fm);
      expect(parsed.name).toBe('empty-skill');
      expect(parsed.description).toBe('');
    }

    const specialSummary = 'Includes #hash, "double", \'single\', [1, 2], {a: 1}, and --- dashes';
    const specialFm = buildClaudeSkillFrontmatter('special:name', specialSummary);
    const parsedSpecial = extractFrontmatter(specialFm);
    expect(parsedSpecial.name).toBe('special:name');
    expect((parsedSpecial.description as string).trim()).toBe(specialSummary);
  });
});

describe('build-adapters CLI argument parsing', () => {
  it('returns repository defaults when no flags are passed', () => {
    const parsed = parseCliArgs([]);
    expect(parsed.outDir).toBe(ROOT);
    expect(parsed.schemasPath).toBe(COMMITTED_SCHEMAS_PATH);
    expect(parsed.schemasExplicit).toBe(false);
  });

  it('supports --out-dir and --schemas in both space-separated and = forms', () => {
    const spaced = parseCliArgs(['--out-dir', '/tmp/a', '--schemas', '/tmp/s.json']);
    expect(spaced.outDir).toBe(resolve('/tmp/a'));
    expect(spaced.schemasPath).toBe(resolve('/tmp/s.json'));
    expect(spaced.schemasExplicit).toBe(true);

    const equals = parseCliArgs(['--out-dir=/tmp/b', '--schemas=/tmp/t.json']);
    expect(equals.outDir).toBe(resolve('/tmp/b'));
    expect(equals.schemasPath).toBe(resolve('/tmp/t.json'));
    expect(equals.schemasExplicit).toBe(true);
  });

  it('rejects missing values and unknown arguments', () => {
    expect(() => parseCliArgs(['--out-dir'])).toThrow(/Missing value/);
    expect(() => parseCliArgs(['--out-dir='])).toThrow(/Missing value/);
    expect(() => parseCliArgs(['--schemas'])).toThrow(/Missing value/);
    expect(() => parseCliArgs(['--schemas='])).toThrow(/Missing value/);
    expect(() => parseCliArgs(['--unknown'])).toThrow(/Unknown argument/);
  });
});

describe('Adapter build', () => {
  let tmpRoot = '';
  let tmpSchemasPath = '';
  let tmpOutDir = '';
  let tmpAdaptersDir = '';
  let tmpPluginSkillsDir = '';

  beforeAll(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'fdic-adapter-build-'));
    tmpSchemasPath = join(tmpRoot, 'tool-schemas.json');
    tmpOutDir = join(tmpRoot, 'run-1');
    tmpAdaptersDir = join(tmpOutDir, 'adapters');
    tmpPluginSkillsDir = join(tmpOutDir, 'skills');

    // Extract tool schemas and build adapters strictly into a temp directory so
    // `npm test` never mutates the working tree. Invoke node directly with
    // `--import tsx` for cross-platform compatibility (including Windows).
    execFileSync(
      process.execPath,
      ['--import', 'tsx', 'scripts/extensions/extract-tool-schemas.ts', '--output', tmpSchemasPath],
      { cwd: ROOT, stdio: 'pipe' },
    );
    execFileSync(
      process.execPath,
      [
        'scripts/extensions/build-adapters.mjs',
        '--out-dir',
        tmpOutDir,
        '--schemas',
        tmpSchemasPath,
      ],
      { cwd: ROOT, stdio: 'pipe' },
    );
  });

  afterAll(() => {
    if (tmpRoot) {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  // ── Persona adapters ────────────────────────────────────────────────────
  describe('Persona: fdic-skill-builder', () => {
    it('generates Claude SKILL.md with persona source in banner', () => {
      const skillPath = resolve(tmpAdaptersDir, 'claude', 'skills', 'fdic-skill-builder', 'SKILL.md');
      expect(existsSync(skillPath)).toBe(true);
      const content = readFileSync(skillPath, 'utf-8');
      expect(content).toContain('⚠️ GENERATED FILE — DO NOT EDIT MANUALLY');
      expect(content).toContain('extensions/personas/fdic-skill-builder/');
    });

    it('generates Gemini Gem markdown', () => {
      const gemPath = resolve(tmpAdaptersDir, 'gemini', 'gems', 'fdic-skill-builder.md');
      expect(existsSync(gemPath)).toBe(true);
      const content = readFileSync(gemPath, 'utf-8');
      expect(content).toContain('Gemini Gem');
    });

    it('generates Gemini Gem YAML with required fields', () => {
      const gemPath = resolve(tmpAdaptersDir, 'gemini', 'gems', 'fdic-skill-builder.yaml');
      expect(existsSync(gemPath)).toBe(true);
      const content = readFileSync(gemPath, 'utf-8');
      expect(content).toContain('title:');
      expect(content).toContain('prompt:');
      expect(content).toContain('source: extensions/personas/fdic-skill-builder/');
      expect(content).toContain('recommended_first_prompt:');
    });

    it('Gemini Gem YAML prompt includes inlined shared context', () => {
      const gemPath = resolve(tmpAdaptersDir, 'gemini', 'gems', 'fdic-skill-builder.yaml');
      const content = readFileSync(gemPath, 'utf-8');
      expect(content).toContain('FDIC Date Basis Rules');
    });
  });

  // ── Tool adapters ────────────────────────────────────────────────────────
  for (const toolId of ['fdic-core-mcp', 'fdic-analysis-mcp']) {
    describe(`Tool: ${toolId}`, () => {
      it('generates Claude connector', () => {
        const path = resolve(tmpAdaptersDir, 'claude', 'connectors', `${toolId}.md`);
        expect(existsSync(path)).toBe(true);
        const content = readFileSync(path, 'utf-8');
        expect(content).toContain('⚠️ GENERATED FILE — DO NOT EDIT MANUALLY');
        expect(content).toContain(`extensions/tools/${toolId}/`);
        expect(content).toContain('Claude Connector');
      });

      it('generates OpenAI connector', () => {
        const path = resolve(tmpAdaptersDir, 'openai', 'connectors', `${toolId}.md`);
        expect(existsSync(path)).toBe(true);
        const content = readFileSync(path, 'utf-8');
        expect(content).toContain('OpenAI Connector');
        expect(content).not.toContain('Full connector spec stub');
      });

      it('OpenAI connector includes function definitions from the tool schema registry', () => {
        const path = resolve(tmpAdaptersDir, 'openai', 'connectors', `${toolId}.md`);
        const content = readFileSync(path, 'utf-8');
        expect(content).toContain('## Function Definitions');
        expect(content).toContain('"type": "function"');
        expect(content).toContain('"parameters"');
        expect(content).not.toContain('"$schema"');
      });

      it('generates Gemini integration', () => {
        const path = resolve(tmpAdaptersDir, 'gemini', 'integrations', `${toolId}.md`);
        expect(existsSync(path)).toBe(true);
      });
    });
  }

  // ── Workflow adapters ────────────────────────────────────────────────────
  const workflowIds = ['fdic-failure-forensics', 'fdic-portfolio-surveillance'];

  for (const id of workflowIds) {
    describe(`Workflow: ${id}`, () => {
      it('generates Claude SKILL.md with workflow source in banner', () => {
        const skillPath = resolve(tmpAdaptersDir, 'claude', 'skills', id, 'SKILL.md');
        expect(existsSync(skillPath)).toBe(true);
        const content = readFileSync(skillPath, 'utf-8');
        expect(content).toContain('⚠️ GENERATED FILE — DO NOT EDIT MANUALLY');
        expect(content).toContain(`extensions/workflows/${id}/`);
        expect(content).not.toContain(`extensions/capabilities/${id}/`);
      });

      it('includes composition note referencing personas and tools', () => {
        const skillPath = resolve(tmpAdaptersDir, 'claude', 'skills', id, 'SKILL.md');
        const content = readFileSync(skillPath, 'utf-8');
        expect(content).toContain('Composition');
      });

      it('includes valid YAML frontmatter', () => {
        const skillPath = resolve(tmpAdaptersDir, 'claude', 'skills', id, 'SKILL.md');
        const content = readFileSync(skillPath, 'utf-8');
        expect(content).toContain(`name: ${id}`);
        expect(content).toContain('description: >');
        const frontmatter = extractFrontmatter(content);
        expect(frontmatter.name).toBe(id);
        expect(typeof frontmatter.description).toBe('string');
      });

      it('generates a self-contained plugin skill with workflow source and portable allowed-tools', () => {
        const pluginSkillPath = resolve(tmpPluginSkillsDir, id, 'SKILL.md');
        expect(existsSync(pluginSkillPath)).toBe(true);
        const content = readFileSync(pluginSkillPath, 'utf-8');
        const frontmatter = extractFrontmatter(content);
        expect(frontmatter.name).toBe(id);
        expect(Array.isArray(frontmatter['allowed-tools'])).toBe(true);
        expect(content).toContain('mcp__plugin_fdic-mcp-server_fdic__');
        expect(content).toContain('mcp__fdic__');
        expect(content).not.toContain('5eab1597-730a-4070-ac1b-563968b18d28');
        expect(content).not.toContain('.agents/skills/');
        expect(content).toContain('⚠️ GENERATED FILE — DO NOT EDIT MANUALLY');
        expect(content).toContain(`extensions/workflows/${id}/`);
        expect(content).toContain('FDIC Date Basis Rules');
        expect(content).toContain('Temporal Accuracy Policy');
        expect(content).toContain('fdic://schemas/index');
        expect(content).toContain('fdic://schemas/<endpoint>');
        expect(content).not.toContain('src/fdicEndpointMetadata.ts');
        // Codex does not substitute $ARGUMENTS, so it would reach the model as literal text.
        expect(content).not.toContain('$ARGUMENTS');
      });

      it('generates Codex skill', () => {
        const path = resolve(tmpAdaptersDir, 'codex', 'skills', id, 'SKILL.md');
        expect(existsSync(path)).toBe(true);
        const content = readFileSync(path, 'utf-8');
        expect(extractFrontmatter(content).name).toBe(id);
        expect(content).toContain(`extensions/workflows/${id}/`);
      });

      it('generates OpenAI prompt pack with workflow source', () => {
        const path = resolve(tmpAdaptersDir, 'openai', 'prompt-packs', `${id}.md`);
        expect(existsSync(path)).toBe(true);
        const content = readFileSync(path, 'utf-8');
        expect(content).toContain(`extensions/workflows/${id}/`);
      });

      it('OpenAI prompt pack inlines shared context content', () => {
        const path = resolve(tmpAdaptersDir, 'openai', 'prompt-packs', `${id}.md`);
        const content = readFileSync(path, 'utf-8');
        // Shared context files are inlined, not just referenced as HTML comments
        expect(content).toContain('FDIC Date Basis Rules');
        expect(content).toContain('Temporal Accuracy Policy');
        expect(content).toContain('fdic://schemas/index');
        expect(content).toContain('fdic://schemas/<endpoint>');
        expect(content).not.toContain('src/fdicEndpointMetadata.ts');
        expect(content).not.toMatch(/<!--.*fdic-date-basis.*-->/);
      });

      it('generates Gemini agent guide with workflow source', () => {
        const path = resolve(tmpAdaptersDir, 'gemini', 'agent-guides', `${id}.md`);
        expect(existsSync(path)).toBe(true);
        const content = readFileSync(path, 'utf-8');
        expect(content).toContain(`extensions/workflows/${id}/`);
      });

      it('Gemini agent guide inlines shared context content', () => {
        const path = resolve(tmpAdaptersDir, 'gemini', 'agent-guides', `${id}.md`);
        const content = readFileSync(path, 'utf-8');
        expect(content).toContain('FDIC Date Basis Rules');
        expect(content).toContain('Temporal Accuracy Policy');
        expect(content).toContain('fdic://schemas/index');
        expect(content).toContain('fdic://schemas/<endpoint>');
        expect(content).not.toContain('src/fdicEndpointMetadata.ts');
      });

      it('generates Gemini Gem YAML with required fields', () => {
        const path = resolve(tmpAdaptersDir, 'gemini', 'gems', `${id}.yaml`);
        expect(existsSync(path)).toBe(true);
        const content = readFileSync(path, 'utf-8');
        expect(content).toContain('title:');
        expect(content).toContain('prompt:');
        expect(content).toContain(`source: extensions/workflows/${id}/`);
        expect(content).toContain('recommended_first_prompt:');
      });

      it('Gemini Gem YAML prompt includes inlined shared context', () => {
        const path = resolve(tmpAdaptersDir, 'gemini', 'gems', `${id}.yaml`);
        const content = readFileSync(path, 'utf-8');
        expect(content).toContain('FDIC Date Basis Rules');
        expect(content).toContain('fdic://schemas/index');
        expect(content).not.toContain('src/fdicEndpointMetadata.ts');
      });
    });
  }

  it('places valid YAML frontmatter on line 1 before the generated banner in every Claude SKILL.md', () => {
    const skillsRoot = resolve(tmpAdaptersDir, 'claude', 'skills');
    const skillDirs = readdirSync(skillsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);

    expect(skillDirs.length).toBeGreaterThan(0);
    for (const skillDir of skillDirs) {
      const content = readFileSync(resolve(skillsRoot, skillDir, 'SKILL.md'), 'utf-8');
      const frontmatter = extractFrontmatter(content);
      expect(frontmatter.name).toBe(skillDir);
      expect(typeof frontmatter.description).toBe('string');
      const closingIdx = content.indexOf('\n---\n', 4);
      const afterFrontmatter = content.slice(closingIdx + '\n---\n'.length);
      expect(afterFrontmatter.startsWith('\n<!-- ⚠️ GENERATED FILE — DO NOT EDIT MANUALLY')).toBe(true);
    }
  });

  // ── Parity with committed files (read-only staleness check) ──────────────
  it('committed tool-schemas.json matches freshly extracted output (not stale)', () => {
    const fresh = readFileSync(tmpSchemasPath, 'utf-8');
    const committed = readFileSync(COMMITTED_SCHEMAS_PATH, 'utf-8');
    expect(fresh).toBe(committed);
  });

  it('committed adapters/ matches freshly generated output byte-for-byte with no stale files', () => {
    const generatedFiles = listFilesRecursive(tmpAdaptersDir);
    const committedFiles = listFilesRecursive(COMMITTED_ADAPTERS_DIR);

    expect(generatedFiles.length).toBeGreaterThan(0);
    expect(committedFiles).toEqual(generatedFiles);

    for (const relPath of generatedFiles) {
      const fresh = readFileSync(join(tmpAdaptersDir, relPath), 'utf-8');
      const committed = readFileSync(join(COMMITTED_ADAPTERS_DIR, relPath), 'utf-8');
      expect(committed, `Drift detected in adapters/${relPath}`).toBe(fresh);
    }
  });

  it('committed plugin workflow skills match freshly generated output byte-for-byte with no orphaned generated skills', () => {
    const generatedSkills = listFilesRecursive(tmpPluginSkillsDir);
    expect(generatedSkills.length).toBeGreaterThan(0);

    for (const relPath of generatedSkills) {
      const committedPath = join(COMMITTED_PLUGIN_SKILLS_DIR, relPath);
      expect(existsSync(committedPath), `Missing committed skill: skills/${relPath}`).toBe(true);
      const fresh = readFileSync(join(tmpPluginSkillsDir, relPath), 'utf-8');
      const committed = readFileSync(committedPath, 'utf-8');
      expect(committed, `Drift detected in skills/${relPath}`).toBe(fresh);
    }

    const committedGeneratedSkills = listFilesRecursive(COMMITTED_PLUGIN_SKILLS_DIR).filter((relPath) =>
      readFileSync(join(COMMITTED_PLUGIN_SKILLS_DIR, relPath), 'utf-8').includes(
        '⚠️ GENERATED FILE — DO NOT EDIT MANUALLY',
      ),
    );
    expect(committedGeneratedSkills).toEqual(generatedSkills);
  });

  // ── Determinism ──────────────────────────────────────────────────────────
  it('produces deterministic output across isolated runs', () => {
    const secondOutDir = join(tmpRoot, 'run-2');
    execFileSync(
      process.execPath,
      [
        'scripts/extensions/build-adapters.mjs',
        '--out-dir',
        secondOutDir,
        '--schemas',
        tmpSchemasPath,
      ],
      { cwd: ROOT, stdio: 'pipe' },
    );

    const firstFiles = listFilesRecursive(tmpOutDir);
    const secondFiles = listFilesRecursive(secondOutDir);
    expect(secondFiles).toEqual(firstFiles);

    for (const relPath of firstFiles) {
      const first = readFileSync(join(tmpOutDir, relPath), 'utf-8');
      const second = readFileSync(join(secondOutDir, relPath), 'utf-8');
      expect(second, `Non-deterministic output in ${relPath}`).toBe(first);
    }
  });
});
