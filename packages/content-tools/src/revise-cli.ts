#!/usr/bin/env node
// node --experimental-strip-types revise-cli.ts --target production --manifest content/revisions/<file>.json > revise.sql
// Нова версія опублікованих слів із виправленим перекладом (див. revise.ts). Лише друкує SQL; до БД підключається той,
// хто запускає (workflow «Content revise» / psql) — рядок підключення сюди не передається і в git не потрапляє.
import { readFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import type { EnrichedItem } from './enrich.ts';
import { reviseStatements, type RevisionManifest } from './revise.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const { values } = parseArgs({
  options: {
    manifest: { type: 'string' },
    target: { type: 'string' },
    at: { type: 'string' },
  },
});
if (!values.manifest || !values.target) {
  console.error(
    'usage: revise-cli --target <test-branch|production> --manifest content/revisions/<file>.json',
  );
  process.exit(2);
}
const dir = join(root, 'content/enrichment/stage1');
const files = (await readdir(dir)).filter((f) => /^batch-\d+\.enriched\.json$/.test(f)).sort();
const all: EnrichedItem[] = [];
for (const f of files)
  all.push(...(JSON.parse(await readFile(join(dir, f), 'utf8')) as EnrichedItem[]));
const manifest = JSON.parse(
  await readFile(join(root, values.manifest), 'utf8'),
) as RevisionManifest;
const { statements, items } = reviseStatements(all, manifest, {
  at: values.at ?? new Date().toISOString(),
  target: values.target,
});
console.error(`revision: ${items.length} item(s) in manifest`);
process.stdout.write(`BEGIN;\n${statements.join(';\n\n')};\nCOMMIT;\n`);
