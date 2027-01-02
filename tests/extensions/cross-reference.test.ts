import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(__dirname, '..', '..');
const EXT_DIR = resolve(ROOT, 'extensions');

function loadJson(path: string) {
  return JSON.parse(readFileSync(path, 'utf-8'));
}

function loadWorkflow(id: string) {
  return loadJson(resolve(EXT_DIR, 'workflows', id, 'workflow.json'));
}

function loadPersona(id: string) {
  return loadJson(resolve(EXT_DIR, 'personas', id, 'persona.json'));
}

function loadTool(id: string) {
  return loadJson(resolve(EXT_DIR, 'tools', id, 'tool.json'));
}

const personaDir = resolve(EXT_DIR, 'personas');
const toolDir = resolve(EXT_DIR, 'tools');

describe('Cross-reference validation', () => {
  const personaIds = ['fdic-skill-builder'];
  const toolIds = ['fdic-core-mcp', 'fdic-analysis-mcp'];
  const workflowIds = ['fdic-failure-forensics', 'fdic-portfolio-surveillance'];

  describe('Workflow composition references', () => {
    for (const id of workflowIds) {
      describe(id, () => {
        it('all referenced personas exist as canonical definitions', () => {
          const workflow = loadWorkflow(id);
          for (const personaId of workflow.composition?.personas || []) {
            const personaPath = resolve(personaDir, personaId, 'persona.json');
            expect(existsSync(personaPath), `Persona not found: ${personaId}`).toBe(true);
            const persona = loadJson(personaPath);
            expect(persona.kind).toBe('persona');
            expect(persona.id).toBe(personaId);
          }
        });

        it('all referenced tools exist as canonical definitions', () => {
          const workflow = loadWorkflow(id);
          for (const toolId of workflow.composition?.tools || []) {
            const toolPath = resolve(toolDir, toolId, 'tool.json');
            expect(existsSync(toolPath), `Tool not found: ${toolId}`).toBe(true);
            const tool = loadJson(toolPath);
            expect(tool.kind).toBe('tool');
            expect(tool.id).toBe(toolId);
          }
        });

        it('composition includes fdic-skill-builder persona', () => {
          const workflow = loadWorkflow(id);
          expect(workflow.composition?.personas).toContain('fdic-skill-builder');
        });

        it('composition includes both MCP tool bundles', () => {
          const workflow = loadWorkflow(id);
          expect(workflow.composition?.tools).toContain('fdic-core-mcp');
          expect(workflow.composition?.tools).toContain('fdic-analysis-mcp');
        });
      });
    }
  });

  describe('Kind consistency and ID uniqueness', () => {
    it('all personas have kind=persona and unique ids', () => {
      const ids = personaIds.map(id => {
        const persona = loadPersona(id);
        expect(persona.kind).toBe('persona');
        return persona.id;
      });
      expect(new Set(ids).size).toBe(ids.length);
    });

    it('all tools have kind=tool and unique ids', () => {
      const ids = toolIds.map(id => {
        const tool = loadTool(id);
        expect(tool.kind).toBe('tool');
        return tool.id;
      });
      expect(new Set(ids).size).toBe(ids.length);
    });

    it('all workflows have kind=workflow and unique ids', () => {
      const ids = workflowIds.map(id => {
        const workflow = loadWorkflow(id);
        expect(workflow.kind).toBe('workflow');
        return workflow.id;
      });
      expect(new Set(ids).size).toBe(ids.length);
    });

    it('has no remaining legacy capabilities directory', () => {
      expect(existsSync(resolve(EXT_DIR, 'capabilities'))).toBe(false);
    });
  });

  describe('Invalid cross-reference rejection', () => {
    it('detects a missing persona reference', () => {
      const fakePersonaId = 'non-existent-persona-xyz';
      const fakePath = resolve(personaDir, fakePersonaId, 'persona.json');
      expect(existsSync(fakePath)).toBe(false);
    });

    it('detects a missing tool reference', () => {
      const fakeToolId = 'non-existent-tool-xyz';
      const fakePath = resolve(toolDir, fakeToolId, 'tool.json');
      expect(existsSync(fakePath)).toBe(false);
    });
  });
});
