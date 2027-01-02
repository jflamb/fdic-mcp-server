import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(__dirname, '..', '..');
const EXT_DIR = resolve(ROOT, 'extensions');
const SCHEMA_DIR = resolve(EXT_DIR, 'schema');

describe('Extension schema and validator integrity', () => {
  it('retires legacy extensions/capabilities/ and extension.schema.json', () => {
    expect(existsSync(resolve(EXT_DIR, 'capabilities'))).toBe(false);
    expect(existsSync(resolve(SCHEMA_DIR, 'extension.schema.json'))).toBe(false);
  });

  const canonicalSchemas = [
    'persona.schema.json',
    'tool.schema.json',
    'workflow.schema.json',
    'eval.schema.json',
    'toolset.schema.json',
  ];

  for (const filename of canonicalSchemas) {
    it(`keeps valid canonical JSON schema: ${filename}`, () => {
      const schemaPath = resolve(SCHEMA_DIR, filename);
      expect(existsSync(schemaPath)).toBe(true);
      const parsed = JSON.parse(readFileSync(schemaPath, 'utf-8')) as Record<string, unknown>;
      expect(parsed.$id).toBe(filename);
      expect(parsed.type).toBe('object');
    });
  }

  it('passes validate-extensions.mjs across all canonical extensions', () => {
    const output = execFileSync(
      process.execPath,
      ['scripts/extensions/validate-extensions.mjs'],
      { cwd: ROOT, encoding: 'utf-8' },
    );
    expect(output).toContain('All extensions valid.');
  });
});
