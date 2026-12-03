#!/usr/bin/env node
// node --experimental-strip-types media-seed-cli.ts --target <test-branch|production> --reason "…" [--include-unapproved] > media.sql
// Службове прив'язування медіа до завантажених версій слів (див. media-seed.ts). Лише друкує SQL; до БД підключається
// той, хто запускає (Neon SQL editor / MCP / psql) — рядок підключення сюди не передається і в git не потрапляє.
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import type { EnrichedItem } from './enrich.ts';
import { assessmentEligibilityStatements } from './assessment-eligibility.ts';
import { mediaSeedStatements, type ManifestAsset, type MediaLink } from './media-seed.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const { values } = parseArgs({
  options: {
    batch: { type: 'string', default: 'content/enrichment/stage1/batch-001.enriched.json' },
    target: { type: 'string' },
    reason: { type: 'string' },
    at: { type: 'string' },
    'include-unapproved': { type: 'boolean', default: false },
  },
});
if (!values.target || !values.reason) {
  console.error(
    'usage: media-seed-cli --target <test-branch|production> --reason "<why>" [--include-unapproved] [--at ISO]',
  );
  process.exit(2);
}
if (values['include-unapproved'] && values.target === 'production') {
  console.error('media-seed: неперевірене медіа в production заборонено (Dictionary §8, §13)');
  process.exit(2);
}
const readJson = async <T>(p: string): Promise<T> =>
  JSON.parse(await readFile(join(root, p), 'utf8')) as T;
const base = values.batch!.replace(/\.enriched\.json$/, '');
const { statements, summary } = mediaSeedStatements(
  await readJson<EnrichedItem[]>(values.batch!),
  (await readJson<{ items: MediaLink[] }>(`${base}.media.json`)).items,
  (await readJson<{ assets: ManifestAsset[] }>(`${base}.assets.json`)).assets,
  {
    at: values.at ?? new Date().toISOString(),
    reason: values.reason,
    target: values.target,
    includeUnapproved: values['include-unapproved'],
  },
);
// D-31: після прив'язки піктограм — позначка assessment_eligible (вхідний контроль, ADR-0010).
statements.push(
  ...assessmentEligibilityStatements({
    at: values.at ?? new Date().toISOString(),
    reason: values.reason,
    target: values.target,
  }),
);
console.error(JSON.stringify(summary));
process.stdout.write(`BEGIN;\n${statements.join(';\n\n')};\nCOMMIT;\n`);
