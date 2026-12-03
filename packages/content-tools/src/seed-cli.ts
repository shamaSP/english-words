#!/usr/bin/env node
// node --experimental-strip-types seed-cli.ts --target test-branch --reason "…" [--batch …enriched.json] > seed.sql
// Службове завантаження Stage 1 (див. seed-stage1.ts). Лише друкує SQL; до БД підключається той, хто запускає
// (Neon SQL editor / MCP / psql) — рядок підключення сюди не передається і в git не потрапляє.
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import type { EnrichedItem, Taxonomy } from './enrich.ts';
import { seedStatements } from './seed-stage1.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const { values } = parseArgs({
  options: {
    batch: { type: 'string', default: 'content/enrichment/stage1/batch-001.enriched.json' },
    taxonomy: { type: 'string', default: 'content/taxonomy/categories.v1.json' },
    target: { type: 'string' },
    reason: { type: 'string' },
    at: { type: 'string' },
  },
});
if (!values.target || !values.reason) {
  console.error('usage: seed-cli --target <test-branch|production> --reason "<why>" [--at ISO]');
  process.exit(2);
}
const items = JSON.parse(await readFile(join(root, values.batch!), 'utf8')) as EnrichedItem[];
const taxonomy = JSON.parse(await readFile(join(root, values.taxonomy!), 'utf8')) as Taxonomy;
const sql = seedStatements(items, taxonomy, {
  publishedAt: values.at ?? new Date().toISOString(),
  reason: values.reason,
  target: values.target,
});
process.stdout.write(`BEGIN;\n${sql.join(';\n\n')};\nCOMMIT;\n`);
