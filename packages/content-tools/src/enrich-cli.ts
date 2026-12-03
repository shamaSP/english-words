#!/usr/bin/env node
// node --experimental-strip-types enrich-cli.ts [--batch content/enrichment/stage1/batch-001.authored.json] [--check]
// Крок 5 + 8 + 9 pipeline (Dictionary §9): авторський пакет → staging DTO, звіт і черга перегляду поруч із пакетом.
// --check: нічого не пише, падає, якщо згенеровані файли застаріли (детермінованість у CI, Dictionary §11.1).
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { importCefrj } from './cefrj.ts';
import { type AuthoredBatch, enrichBatch, reviewQueueMarkdown, type Taxonomy } from './enrich.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const { values } = parseArgs({
  options: {
    batch: { type: 'string', default: 'content/enrichment/stage1/batch-001.authored.json' },
    check: { type: 'boolean', default: false },
  },
});

const srcDir = join(root, 'content/sources/cefrj-1.5');
const meta = JSON.parse(await readFile(join(srcDir, 'SOURCE.json'), 'utf8')) as {
  file: string;
  sha256: string;
};
const bytes = await readFile(join(srcDir, meta.file));
if (createHash('sha256').update(bytes).digest('hex') !== meta.sha256) {
  console.error(`SHA-256 mismatch for ${meta.file}`);
  process.exit(2);
}
const { records } = importCefrj(bytes.toString('utf8'));

const batchPath = join(root, values.batch!);
const batch = JSON.parse(await readFile(batchPath, 'utf8')) as AuthoredBatch;
const taxonomy = JSON.parse(
  await readFile(
    join(
      root,
      `content/taxonomy/${batch.taxonomy_version.replace('categories-', 'categories.')}.json`,
    ),
    'utf8',
  ),
) as Taxonomy;

const result = enrichBatch(batch, taxonomy, records);
const base = batchPath.replace(/\.authored\.json$/, '');
const outputs: [string, string][] = [
  [`${base}.enriched.json`, JSON.stringify(result.items, null, 2) + '\n'],
  [`${base}.report.json`, JSON.stringify(result.report, null, 2) + '\n'],
  [`${base}.review.md`, reviewQueueMarkdown(result, taxonomy)],
];

let stale = 0;
for (const [path, text] of outputs) {
  if (values.check) {
    const current = await readFile(path, 'utf8').catch(() => null);
    if (current !== text) {
      stale++;
      console.error(`stale: ${relative(root, path)} — run pnpm --filter @ew/content-tools enrich`);
    }
  } else await writeFile(path, text);
}
const { report } = result;
console.log(
  JSON.stringify(
    {
      batch: report.batch_id,
      items_total: report.items_total,
      needs_review: report.needs_review,
      blocked: report.blocked,
      issues: report.issues_by_code,
      launchable_categories: Object.entries(report.coverage.by_category)
        .filter(([, v]) => v.launchable)
        .map(([k]) => k),
    },
    null,
    2,
  ),
);
process.exit(stale > 0 || report.blocked > 0 ? 2 : 0);
