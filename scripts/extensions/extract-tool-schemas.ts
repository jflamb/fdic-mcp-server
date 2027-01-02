#!/usr/bin/env tsx
/**
 * Extracts MCP tool schemas from the TypeScript source and writes them to
 * extensions/shared/tool-schemas.json (or a custom path via --output <file>)
 * for use by build-adapters.mjs.
 *
 * Uses the official MCP public API (InMemoryTransport + client.listTools())
 * rather than inspecting built artifacts or private server internals. The
 * schemas are emitted as JSON Schema objects (the wire format returned by
 * listTools) and require no additional schema conversion step.
 *
 * Run: npm run extensions:extract-schemas
 *      npm run extensions:extract-schemas -- --output /tmp/tool-schemas.json
 *
 * When to re-run:
 *   - After adding, removing, or changing any MCP tool's inputSchema
 *   - Before committing changes to extensions/shared/tool-schemas.json
 */

import { createServer } from '../../src/index.js';
import { InMemoryTransport } from "@modelcontextprotocol/server";

import { Client } from '@modelcontextprotocol/client';
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..', '..');
const DEFAULT_OUTPUT = resolve(ROOT, 'extensions', 'shared', 'tool-schemas.json');

function parseOutputPath(argv: string[]): string {
  let outputPath = DEFAULT_OUTPUT;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--output') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        throw new Error('Missing value for --output');
      }
      outputPath = resolve(process.cwd(), next);
      i++;
    } else if (arg.startsWith('--output=')) {
      const val = arg.slice('--output='.length);
      if (!val) {
        throw new Error('Missing value for --output');
      }
      outputPath = resolve(process.cwd(), val);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return outputPath;
}

async function main(): Promise<void> {
  const outPath = parseOutputPath(process.argv.slice(2));
  const server = createServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);

  const client = new Client({ name: 'schema-extractor', version: '1.0.0' });
  await client.connect(clientTransport);

  const { tools } = await client.listTools();

  await client.close();
  await server.close();

  const schemas: Record<string, {
    description: string;
    inputSchema: object;
    outputSchema?: object;
  }> = {};
  for (const tool of tools) {
    // Strip $schema — OpenAI function-calling format does not use it,
    // and its presence causes interoperability issues.
    const inputSchema = { ...tool.inputSchema } as Record<string, unknown>;
    delete inputSchema['$schema'];
    const outputSchema = tool.outputSchema
      ? ({ ...tool.outputSchema } as Record<string, unknown>)
      : undefined;
    if (outputSchema) delete outputSchema['$schema'];
    schemas[tool.name] = {
      description: tool.description ?? '',
      inputSchema,
      ...(outputSchema ? { outputSchema } : {}),
    };
  }

  const output = {
    _generated_by: 'scripts/extensions/extract-tool-schemas.ts',
    _regenerate_with: 'npm run extensions:extract-schemas',
    tools: schemas,
  };

  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(output, null, 2) + '\n');
  const displayPath = outPath.startsWith(ROOT + '/') || outPath.startsWith(ROOT + '\\')
    ? relative(ROOT, outPath)
    : outPath;
  console.log(`\u2713 Extracted ${Object.keys(schemas).length} tool schema(s) \u2192 ${displayPath}`);
}

main().catch(err => {
  console.error('\u2717 Schema extraction failed:', err.message);
  process.exit(1);
});
