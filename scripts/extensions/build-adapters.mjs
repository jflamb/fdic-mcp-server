#!/usr/bin/env node

/**
 * Builds adapter outputs from canonical extension definitions.
 * Generation is kind-aware: persona, tool, and workflow extensions produce
 * different adapter shapes targeting different vendor surfaces.
 *
 *   persona   → Claude SKILL.md (instruction-first)
 *               Gemini gem.md (persona guide, markdown)
 *               Gemini gem.yaml (Gemini Gem, YAML format)
 *
 *   tool      → Claude connector/extension spec
 *               OpenAI connector spec (with function-calling JSON schemas)
 *               Gemini integration guide
 *
 *   workflow  → Claude/Codex SKILL.md (multi-step task guide)
 *               Plugin skill for Claude Code and Codex (skills/<id>/SKILL.md, self-contained)
 *               OpenAI prompt pack (with inlined shared context)
 *               Gemini agent guide (with inlined shared context)
 *               Gemini gem.yaml (Gemini Gem, YAML format)
 *
 * All generated files carry a GENERATED_BANNER.
 * Output is deterministic given the same inputs.
 *
 * CLI flags (optional — defaults write to the repository root):
 *   --out-dir <dir>   Write adapters/ and skills/ under <dir>
 *   --schemas <file>  Read tool schemas from <file> instead of extensions/shared/tool-schemas.json
 *
 * Tool function schemas are read from the pre-generated registry at
 * extensions/shared/tool-schemas.json. To regenerate that file after
 * changing MCP tool definitions, run: npm run extensions:extract-schemas
 */

import { readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { resolve, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stringify as yamlStringify } from 'yaml';

const ROOT = resolve(import.meta.dirname, '..', '..');

// ── CLI argument parsing ─────────────────────────────────────────────────

export function parseCliArgs(argv) {
  let outDir = ROOT;
  let schemasPath = join(ROOT, 'extensions', 'shared', 'tool-schemas.json');
  let schemasExplicit = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--out-dir') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        throw new Error('Missing value for --out-dir');
      }
      outDir = resolve(process.cwd(), next);
      i++;
    } else if (arg.startsWith('--out-dir=')) {
      const val = arg.slice('--out-dir='.length);
      if (!val) throw new Error('Missing value for --out-dir');
      outDir = resolve(process.cwd(), val);
    } else if (arg === '--schemas') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        throw new Error('Missing value for --schemas');
      }
      schemasPath = resolve(process.cwd(), next);
      schemasExplicit = true;
      i++;
    } else if (arg.startsWith('--schemas=')) {
      const val = arg.slice('--schemas='.length);
      if (!val) throw new Error('Missing value for --schemas');
      schemasPath = resolve(process.cwd(), val);
      schemasExplicit = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { outDir, schemasPath, schemasExplicit };
}

// ── File discovery helper ────────────────────────────────────────────────

function listSubdirFiles(baseDir, filename) {
  if (!existsSync(baseDir)) return [];
  return readdirSync(baseDir, { withFileTypes: true })
    .filter(d => d.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(d => join(baseDir, d.name, filename))
    .filter(f => existsSync(f));
}

// ── Helpers ──────────────────────────────────────────────────────────────

function loadJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf-8'));
}

function loadText(filePath) {
  return readFileSync(filePath, 'utf-8');
}

function ensureDir(dirPath) {
  mkdirSync(dirPath, { recursive: true });
}

export function normalizeSummary(summary) {
  return String(summary ?? '').replace(/\s+/g, ' ').trim();
}

export function buildClaudeSkillFrontmatter(name, summary, extraLines = []) {
  const safeName = /^[a-z][a-z0-9-]*$/.test(name) ? name : JSON.stringify(String(name ?? ''));
  const normalized = normalizeSummary(summary);
  const descriptionLines = normalized
    ? ['description: >', `  ${normalized}`]
    : ['description: ""'];
  return [
    '---',
    `name: ${safeName}`,
    ...descriptionLines,
    ...extraLines,
    '---',
    '',
    '',
  ].join('\n');
}

function relativeSource(kind, id) {
  switch (kind) {
    case 'persona':   return `extensions/personas/${id}/`;
    case 'tool':      return `extensions/tools/${id}/`;
    case 'workflow':  return `extensions/workflows/${id}/`;
    default:          throw new Error(`Unsupported extension kind: ${String(kind)}`);
  }
}

function generatedBanner(kind, id) {
  return `<!-- \u26a0\ufe0f GENERATED FILE \u2014 DO NOT EDIT MANUALLY
     Source: ${relativeSource(kind, id)}
     Generator: scripts/extensions/build-adapters.mjs
     Edit the canonical extension definition and re-run: npm run extensions:build -->

`;
}

function loadInstructionsText(manifest, dir) {
  if (!manifest.instructions?.system) return '';
  const p = resolve(dir, manifest.instructions.system);
  return existsSync(p) ? loadText(p) : '';
}

/**
 * Inlines the content of shared context / policy files referenced by an
 * extension manifest. Used for adapter outputs that need the full content
 * rather than just HTML comment stubs (OpenAI prompt packs, Gemini agent
 * guides, Gemini Gem YAML prompts).
 */
function loadInlineRefs(refs, dir) {
  if (!refs?.length) return '';
  const sections = [];
  for (const relPath of refs) {
    const absPath = resolve(dir, relPath);
    if (!existsSync(absPath)) continue;
    const fileContent = loadText(absPath).trim();
    if (fileContent) sections.push(fileContent);
  }
  return sections.length ? sections.join('\n\n---\n\n') + '\n' : '';
}

/** HTML comment stubs — used only for Claude SKILL.md outputs. */
function commentedRefs(label, refs) {
  if (!refs?.length) return '';
  const lines = refs.map(r => `<!-- - ${r} -->`).join('\n');
  return `<!-- ${label} -->\n${lines}\n\n`;
}

/**
 * Builds the prompt text for Gemini Gem YAML: instructions + inlined shared
 * context + inlined policies, concatenated in that order.
 */
function buildGemPromptText(manifest, dir) {
  const instructions = loadInstructionsText(manifest, dir);
  const ctx = loadInlineRefs(manifest.instructions?.shared_context, dir);
  const pol = loadInlineRefs(manifest.instructions?.policies, dir);
  const parts = [];
  if (instructions) parts.push(instructions.trim());
  if (ctx) parts.push('## FDIC Data Context\n\n' + ctx.trim());
  if (pol) parts.push('## Operating Policies\n\n' + pol.trim());
  return parts.join('\n\n');
}

/**
 * Derives a recommended_first_prompt for a Gemini Gem from the manifest.
 * For workflows: uses the first required input's description as a template.
 * For personas: falls back to the manifest summary.
 */
function deriveRecommendedFirstPrompt(manifest) {
  const firstRequired = manifest.inputs?.required?.[0];
  if (firstRequired?.description) {
    return `Analyze [${firstRequired.description}]`;
  }
  return manifest.summary;
}

// ── Tool schema registry ─────────────────────────────────────────────────

/**
 * Loads pre-generated OpenAI function-calling JSON Schema objects from the
 * static tool registry at extensions/shared/tool-schemas.json (or a custom
 * path supplied via --schemas).
 *
 * The registry is generated from TypeScript source (not a built artifact) by
 * running: npm run extensions:extract-schemas
 *
 * Returns an empty Map with a warning if the registry has not been generated.
 */
function loadToolSchemas(schemaPath, required = false) {
  const displayPath = schemaPath.startsWith(ROOT + '/') || schemaPath.startsWith(ROOT + '\\')
    ? relative(ROOT, schemaPath)
    : schemaPath;
  if (!existsSync(schemaPath)) {
    if (required) {
      throw new Error(`Tool schema registry not found: ${displayPath}`);
    }
    console.warn(`  \u26a0 ${displayPath} not found`);
    console.warn('    Run: npm run extensions:extract-schemas');
    return new Map();
  }
  const { tools } = loadJson(schemaPath);
  const map = new Map();
  for (const [name, { description, inputSchema }] of Object.entries(tools)) {
    map.set(name, { description, parameters: inputSchema });
  }
  console.log(`  \u2713 Loaded ${map.size} tool schema(s) from ${displayPath}`);
  return map;
}

// ── Persona adapters ──────────────────────────────────────────────────────
// Persona = instruction-first outputs. Claude gets a SKILL.md with the
// persona instructions. Gemini gets both a Gem guide (.md) and a Gem (.yaml).

function buildPersonaClaudeSkill(manifest, dir, adaptersDir) {
  const id = manifest.id;
  const skillName = manifest.adapters?.claude?.skill_name;
  if (!skillName) return null;

  const instructions = loadInstructionsText(manifest, dir);
  const frontmatter = buildClaudeSkillFrontmatter(skillName, manifest.summary);

  const content = [
    frontmatter,
    generatedBanner('persona', id),
    commentedRefs('Shared Context (from extensions/shared/context/)', manifest.instructions?.shared_context),
    commentedRefs('Policies (from extensions/shared/policies/)', manifest.instructions?.policies),
    instructions,
  ].join('');

  return { path: join(adaptersDir, 'claude', 'skills', skillName, 'SKILL.md'), content };
}

function buildPersonaGeminiGem(manifest, dir, adaptersDir) {
  const id = manifest.id;
  const gemName = manifest.adapters?.gemini?.gem_name || manifest.adapters?.gemini?.guide_name;
  if (!gemName) return null;

  const instructions = loadInstructionsText(manifest, dir);
  const inlinedContext = loadInlineRefs(manifest.instructions?.shared_context, dir);
  const inlinedPolicies = loadInlineRefs(manifest.instructions?.policies, dir);

  const content = [
    generatedBanner('persona', id),
    `# ${manifest.title}\n\n`,
    `> **Kind:** Persona (Gemini Gem)\n\n`,
    `${manifest.summary}\n\n`,
    `## Instructions\n\n`,
    instructions,
    inlinedContext ? `\n## FDIC Data Context\n\n${inlinedContext}\n` : '',
    inlinedPolicies ? `\n## Operating Policies\n\n${inlinedPolicies}\n` : '',
  ].join('');

  return { path: join(adaptersDir, 'gemini', 'gems', `${gemName}.md`), content };
}

/**
 * Generates a Gemini Gem YAML for a persona extension.
 * The YAML format is machine-readable and can be imported directly into
 * Gemini as a Gem definition.
 */
function buildPersonaGeminiGemYaml(manifest, dir, adaptersDir) {
  const id = manifest.id;
  const gemName = manifest.adapters?.gemini?.gem_name || manifest.adapters?.gemini?.guide_name;
  if (!gemName) return null;

  const prompt = buildGemPromptText(manifest, dir);
  const source = relativeSource('persona', id);

  const obj = {
    title: manifest.title,
    summary: manifest.summary,
    version: manifest.version,
    source,
    recommended_first_prompt: deriveRecommendedFirstPrompt(manifest),
    prompt,
  };

  const banner = [
    `# \u26a0\ufe0f GENERATED FILE \u2014 DO NOT EDIT MANUALLY`,
    `# Source: ${source}`,
    `# Generator: scripts/extensions/build-adapters.mjs`,
    `# Edit the canonical extension definition and re-run: npm run extensions:build`,
    '',
  ].join('\n');

  return {
    path: join(adaptersDir, 'gemini', 'gems', `${gemName}.yaml`),
    content: banner + '\n' + yamlStringify(obj),
  };
}

// ── Tool adapters ─────────────────────────────────────────────────────────
// Tool = integration/tool-bundle outputs.

function buildToolClaudeConnector(manifest, dir, adaptersDir) {
  const id = manifest.id;
  const connectorName = manifest.adapters?.claude?.connector_name || manifest.adapters?.claude?.extension_name;
  if (!connectorName) return null;

  const usagePath = manifest.usage ? resolve(dir, manifest.usage) : null;
  const usageText = usagePath && existsSync(usagePath) ? loadText(usagePath) : '';

  const toolList = (manifest.tools?.mcp?.preferred || []).map(t => `- \`${t}\``).join('\n');

  const content = [
    generatedBanner('tool', id),
    `# ${manifest.title}\n\n`,
    `> **Kind:** Tool (Claude Connector / Desktop Extension)\n\n`,
    `${manifest.summary}\n\n`,
    `## Transport\n\n`,
    `\`${manifest.transport || 'stdio'}\`\n\n`,
    `## Tools Exposed\n\n`,
    toolList + '\n\n',
    usageText ? `## Usage\n\n${usageText}\n` : '',
  ].join('');

  return { path: join(adaptersDir, 'claude', 'connectors', `${connectorName}.md`), content };
}

/**
 * Generates an OpenAI Connector spec for a tool extension.
 * Includes OpenAI function-calling JSON Schema definitions for each exposed
 * tool, transpiled from the MCP server's Zod input schemas.
 */
function buildToolOpenAIConnector(manifest, toolSchemaMap, adaptersDir) {
  const id = manifest.id;
  const connectorName = manifest.adapters?.openai?.connector_name || manifest.adapters?.openai?.app_name;
  if (!connectorName) return null;

  const preferredTools = manifest.tools?.mcp?.preferred || [];
  const toolList = preferredTools.map(t => `- \`${t}\``).join('\n');

  let functionDefsSection = '';
  if (toolSchemaMap.size > 0) {
    const defs = preferredTools
      .filter(name => toolSchemaMap.has(name))
      .map(name => {
        const { description, parameters } = toolSchemaMap.get(name);
        const fn = { type: 'function', function: { name, description, parameters } };
        return '```json\n' + JSON.stringify(fn, null, 2) + '\n```';
      });
    if (defs.length > 0) {
      functionDefsSection = `## Function Definitions\n\n${defs.join('\n\n')}\n`;
    }
  }

  const content = [
    generatedBanner('tool', id),
    `# ${manifest.title}\n\n`,
    `> **Kind:** Tool (OpenAI Connector)\n\n`,
    `${manifest.summary}\n\n`,
    `## Tools Exposed\n\n`,
    toolList + '\n\n',
    functionDefsSection,
  ].join('');

  return { path: join(adaptersDir, 'openai', 'connectors', `${connectorName}.md`), content };
}

function buildToolGeminiIntegration(manifest, adaptersDir) {
  const id = manifest.id;
  const integName = manifest.adapters?.gemini?.integration_name;
  if (!integName) return null;

  const content = generatedBanner('tool', id)
    + `# ${manifest.title}\n\n`
    + `> **Kind:** Tool (Gemini Integration) \u2014 stub. Full generation TBD.\n\n`
    + `${manifest.summary}\n`;

  return { path: join(adaptersDir, 'gemini', 'integrations', `${integName}.md`), content };
}

// ── Workflow adapters ─────────────────────────────────────────────────────
// Workflow = multi-step task guide. Claude/Codex get SKILL.md. OpenAI gets a
// prompt pack with inlined shared context. Gemini gets an agent guide with
// inlined shared context, plus a Gem YAML.

function buildWorkflowClaudeSkill(manifest, dir, adaptersDir) {
  const id = manifest.id;
  const skillName = manifest.adapters?.claude?.skill_name;
  if (!skillName) return null;

  const instructions = loadInstructionsText(manifest, dir);
  const compositionNote = buildCompositionNote(manifest);
  const frontmatter = buildClaudeSkillFrontmatter(skillName, manifest.summary);

  const content = [
    frontmatter,
    generatedBanner('workflow', id),
    commentedRefs('Shared Context (from extensions/shared/context/)', manifest.instructions?.shared_context),
    commentedRefs('Policies (from extensions/shared/policies/)', manifest.instructions?.policies),
    compositionNote,
    instructions,
  ].join('');

  return { path: join(adaptersDir, 'claude', 'skills', skillName, 'SKILL.md'), content };
}

function buildWorkflowCodexSkill(manifest, dir, adaptersDir) {
  const id = manifest.id;
  const skillName = manifest.adapters?.codex?.skill_name;
  if (!skillName) return null;

  const instructions = loadInstructionsText(manifest, dir);

  const content = [
    buildClaudeSkillFrontmatter(skillName, manifest.summary),
    generatedBanner('workflow', id),
    `# ${manifest.title}\n\n`,
    `> **Kind:** Workflow (Codex Skill)\n\n`,
    `${manifest.summary}\n\n`,
    instructions,
  ].join('');

  return { path: join(adaptersDir, 'codex', 'skills', skillName, 'SKILL.md'), content };
}

/**
 * Generates an OpenAI Prompt Pack for a workflow extension.
 * Inlines shared context and policy files so the full content is available
 * without requiring separate file reads.
 */
function buildWorkflowOpenAIPromptPack(manifest, dir, adaptersDir) {
  const id = manifest.id;
  const packName = manifest.adapters?.openai?.prompt_pack;
  if (!packName) return null;

  const instructions = loadInstructionsText(manifest, dir);
  const inlinedContext = loadInlineRefs(manifest.instructions?.shared_context, dir);
  const inlinedPolicies = loadInlineRefs(manifest.instructions?.policies, dir);

  const content = [
    generatedBanner('workflow', id),
    `# ${manifest.title}\n\n`,
    `> **Kind:** Workflow (OpenAI Prompt Pack)\n\n`,
    `${manifest.summary}\n\n`,
    instructions,
    inlinedContext ? `\n## FDIC Data Context\n\n${inlinedContext}\n` : '',
    inlinedPolicies ? `\n## Operating Policies\n\n${inlinedPolicies}\n` : '',
  ].join('');

  return { path: join(adaptersDir, 'openai', 'prompt-packs', `${packName}.md`), content };
}

/**
 * Generates a Gemini Agent Guide for a workflow extension.
 * Inlines shared context and policy files so the full content is available.
 */
function buildWorkflowGeminiAgentGuide(manifest, dir, adaptersDir) {
  const id = manifest.id;
  const guideName = manifest.adapters?.gemini?.guide_name;
  if (!guideName) return null;

  const instructions = loadInstructionsText(manifest, dir);
  const inlinedContext = loadInlineRefs(manifest.instructions?.shared_context, dir);
  const inlinedPolicies = loadInlineRefs(manifest.instructions?.policies, dir);

  const content = [
    generatedBanner('workflow', id),
    `# ${manifest.title}\n\n`,
    `> **Kind:** Workflow (Gemini Agent Guide)\n\n`,
    `${manifest.summary}\n\n`,
    instructions,
    inlinedContext ? `\n## FDIC Data Context\n\n${inlinedContext}\n` : '',
    inlinedPolicies ? `\n## Operating Policies\n\n${inlinedPolicies}\n` : '',
  ].join('');

  return { path: join(adaptersDir, 'gemini', 'agent-guides', `${guideName}.md`), content };
}

/**
 * Generates a Gemini Gem YAML for a workflow extension.
 * The YAML format is machine-readable and can be imported directly into
 * Gemini as a Gem definition. Coexists with the agent-guide .md output.
 */
function buildWorkflowGeminiGemYaml(manifest, dir, adaptersDir) {
  const id = manifest.id;
  const guideName = manifest.adapters?.gemini?.guide_name;
  if (!guideName) return null;

  const prompt = buildGemPromptText(manifest, dir);
  const source = relativeSource('workflow', id);

  const obj = {
    title: manifest.title,
    summary: manifest.summary,
    version: manifest.version,
    source,
    recommended_first_prompt: deriveRecommendedFirstPrompt(manifest),
    prompt,
  };

  const banner = [
    `# \u26a0\ufe0f GENERATED FILE \u2014 DO NOT EDIT MANUALLY`,
    `# Source: ${source}`,
    `# Generator: scripts/extensions/build-adapters.mjs`,
    `# Edit the canonical extension definition and re-run: npm run extensions:build`,
    '',
  ].join('\n');

  return {
    path: join(adaptersDir, 'gemini', 'gems', `${guideName}.yaml`),
    content: banner + '\n' + yamlStringify(obj),
  };
}

function buildCompositionNote(manifest) {
  const personas = manifest.composition?.personas || [];
  const tools = manifest.composition?.tools || [];
  if (!personas.length && !tools.length) return '';
  const lines = [
    '<!-- Composition: this workflow references the following canonical definitions -->',
  ];
  if (personas.length) lines.push(`<!-- Personas: ${personas.join(', ')} -->`);
  if (tools.length)    lines.push(`<!-- Tools: ${tools.join(', ')} -->`);
  return lines.join('\n') + '\n\n';
}

function loadClaudePluginMcpNamespace() {
  const pluginPath = join(ROOT, '.claude-plugin', 'plugin.json');
  if (!existsSync(pluginPath)) {
    return { pluginName: 'fdic-mcp-server', serverName: 'fdic' };
  }
  const plugin = loadJson(pluginPath);
  const pluginName = plugin.name || 'fdic-mcp-server';
  const serverName = Object.keys(plugin.mcpServers || {})[0] || 'fdic';
  return { pluginName, serverName };
}

/**
 * Generates the plugin's copy of a workflow, read by both Claude Code and Codex.
 * It has no $ARGUMENTS placeholder: Claude Code appends arguments itself, and
 * Codex would show the placeholder as literal text.
 */
function buildWorkflowPluginSkill(manifest, dir, mcpNamespace, pluginSkillsDir) {
  const id = manifest.id;
  const skillName = manifest.adapters?.claude?.skill_name;
  if (!skillName) return null;

  const instructions = loadInstructionsText(manifest, dir).trim();
  const inlinedContext = loadInlineRefs(manifest.instructions?.shared_context, dir).trim();
  const inlinedPolicies = loadInlineRefs(manifest.instructions?.policies, dir).trim();

  const seenTools = new Set();
  const workflowTools = [];
  for (const step of manifest.workflow?.steps || []) {
    for (const tool of step.tools || []) {
      if (!seenTools.has(tool)) {
        seenTools.add(tool);
        workflowTools.push(tool);
      }
    }
  }

  const allowedToolLines = [];
  for (const tool of workflowTools) {
    allowedToolLines.push(
      `  - mcp__plugin_${mcpNamespace.pluginName}_${mcpNamespace.serverName}__${tool}`,
    );
    allowedToolLines.push(`  - mcp__${mcpNamespace.serverName}__${tool}`);
  }

  const frontmatter = buildClaudeSkillFrontmatter(
    skillName,
    manifest.summary,
    allowedToolLines.length ? ['allowed-tools:', ...allowedToolLines] : [],
  );

  const bodyParts = [instructions];
  if (inlinedContext) bodyParts.push(`## FDIC Data Context\n\n${inlinedContext}`);
  if (inlinedPolicies) bodyParts.push(`## Operating Policies\n\n${inlinedPolicies}`);

  const content = [
    frontmatter,
    generatedBanner('workflow', id),
    bodyParts.join('\n\n'),
    '\n',
  ].join('');

  return { path: join(pluginSkillsDir, skillName, 'SKILL.md'), content };
}

// ── Write output helper ───────────────────────────────────────────────────

function writeOutput(result, description, displayRoot) {
  if (!result) return 0;
  ensureDir(dirname(result.path));
  writeFileSync(result.path, result.content, 'utf-8');
  const relPath = relative(displayRoot, result.path);
  console.log(`  \u2192 ${relPath}${description ? ` (${description})` : ''}`);
  return 1;
}

// ── Main ──────────────────────────────────────────────────────────────────

export function buildAdapters({
  outDir = ROOT,
  schemasPath = join(ROOT, 'extensions', 'shared', 'tool-schemas.json'),
  schemasExplicit = false,
} = {}) {
  const adaptersDir = join(outDir, 'adapters');
  const pluginSkillsDir = join(outDir, 'skills');

  console.log('Building adapters from canonical extensions...\n');
  let total = 0;

  // ── 1. Personas (canonical)
  const personaFiles = listSubdirFiles(join(ROOT, 'extensions', 'personas'), 'persona.json');
  if (personaFiles.length > 0) {
    console.log('\nPersonas (canonical):');
    for (const mf of personaFiles) {
      const manifest = loadJson(mf);
      const dir = dirname(mf);
      console.log(`  ${manifest.id}`);
      total += writeOutput(buildPersonaClaudeSkill(manifest, dir, adaptersDir), 'Claude skill', outDir);
      total += writeOutput(buildPersonaGeminiGem(manifest, dir, adaptersDir), 'Gemini Gem', outDir);
      total += writeOutput(buildPersonaGeminiGemYaml(manifest, dir, adaptersDir), 'Gemini Gem YAML', outDir);
    }
  }

  // ── 2. Tools (schemas from pre-generated registry, no dist dependency)
  console.log('\nLoading tool schema registry...');
  const toolSchemaMap = loadToolSchemas(schemasPath, schemasExplicit);

  const toolFiles = listSubdirFiles(join(ROOT, 'extensions', 'tools'), 'tool.json');
  if (toolFiles.length > 0) {
    console.log('\nTools (canonical):');
    for (const mf of toolFiles) {
      const manifest = loadJson(mf);
      const dir = dirname(mf);
      console.log(`  ${manifest.id}`);
      total += writeOutput(buildToolClaudeConnector(manifest, dir, adaptersDir), 'Claude connector', outDir);
      total += writeOutput(buildToolOpenAIConnector(manifest, toolSchemaMap, adaptersDir), 'OpenAI connector', outDir);
      total += writeOutput(buildToolGeminiIntegration(manifest, adaptersDir), 'Gemini integration', outDir);
    }
  }

  // ── 3. Workflows (canonical)
  const mcpNamespace = loadClaudePluginMcpNamespace();
  const workflowFiles = listSubdirFiles(join(ROOT, 'extensions', 'workflows'), 'workflow.json');
  if (workflowFiles.length > 0) {
    console.log('\nWorkflows (canonical):');
    for (const mf of workflowFiles) {
      const manifest = loadJson(mf);
      const dir = dirname(mf);
      console.log(`  ${manifest.id}`);
      total += writeOutput(buildWorkflowClaudeSkill(manifest, dir, adaptersDir), 'Claude skill', outDir);
      total += writeOutput(buildWorkflowPluginSkill(manifest, dir, mcpNamespace, pluginSkillsDir), 'Plugin skill', outDir);
      total += writeOutput(buildWorkflowCodexSkill(manifest, dir, adaptersDir), 'Codex skill', outDir);
      total += writeOutput(buildWorkflowOpenAIPromptPack(manifest, dir, adaptersDir), 'OpenAI prompt pack', outDir);
      total += writeOutput(buildWorkflowGeminiAgentGuide(manifest, dir, adaptersDir), 'Gemini agent guide', outDir);
      total += writeOutput(buildWorkflowGeminiGemYaml(manifest, dir, adaptersDir), 'Gemini Gem YAML', outDir);
    }
  }

  const sources = personaFiles.length + toolFiles.length + workflowFiles.length;
  console.log(`\n\u2713 Generated ${total} adapter output(s) from ${sources} extension(s).`);
  return { total, sources };
}

const isDirectRun = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  try {
    const options = parseCliArgs(process.argv.slice(2));
    buildAdapters(options);
  } catch (err) {
    console.error(`\u2717 Adapter build failed: ${err.message}`);
    process.exit(1);
  }
}
