/** Прив'язування медіа до службово завантажених версій (PGlite + baseline DDL): лише схвалене, ідемпотентно, з audit. */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PGlite } from '@electric-sql/pglite';
import { createBaselineDb } from '@ew/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { EnrichedItem, Taxonomy } from '../src/enrich.ts';
import { mediaSeedStatements, type ManifestAsset, type MediaLink } from '../src/media-seed.ts';
import { seedStatements } from '../src/seed-stage1.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const read = <T>(p: string) => JSON.parse(readFileSync(join(root, p), 'utf8')) as T;
const items = read<EnrichedItem[]>('content/enrichment/stage1/batch-001.enriched.json');
const taxonomy = read<Taxonomy>('content/taxonomy/categories.v1.json');
const media = read<{ items: MediaLink[] }>('content/enrichment/stage1/batch-001.media.json').items;
const assets = read<{ assets: ManifestAsset[] }>(
  'content/enrichment/stage1/batch-001.assets.json',
).assets;
const opt = { at: '2026-11-12T20:00:00Z', reason: 'test', target: 'test-branch' };

let pg: PGlite;
beforeAll(async () => {
  pg = await createBaselineDb();
  await pg.exec(
    seedStatements(items, taxonomy, {
      publishedAt: opt.at,
      reason: 'words',
      target: 'test-branch',
    }).join(';\n') + ';',
  );
});
afterAll(() => pg.close());
const n = async (sql: string) => Number((await pg.query<{ n: number }>(sql)).rows[0]!.n);
const run = (s: string[]) => pg.exec(`BEGIN;\n${s.join(';\n')};\nCOMMIT;`);

describe('mediaSeedStatements', () => {
  it('links nothing that a human has not approved', async () => {
    const pending = assets.map((a) => ({ ...a, approval_status: 'qa_required' }));
    const { statements, summary } = mediaSeedStatements(items, media, pending, opt);
    expect(summary.assets).toBe(0);
    expect(summary.skipped_unapproved).toBeGreaterThan(0);
    await run(statements);
    expect(await n('SELECT count(*)::int AS n FROM learning_item_version_assets')).toBe(0);
  });

  it('links approved media to the seeded versions, idempotently and with audit', async () => {
    const approved = assets.map((a) => ({ ...a, approval_status: 'approved' }));
    const { statements, summary } = mediaSeedStatements(items, media, approved, opt);
    await run(statements);
    await run(statements);
    expect(
      await n(
        "SELECT count(DISTINCT content_version_id)::int AS n FROM learning_item_version_assets WHERE role = 'image_primary'",
      ),
    ).toBe(185);
    expect(await n('SELECT count(*)::int AS n FROM learning_item_version_assets')).toBe(
      summary.links.image_primary + summary.links.audio + summary.links.ukrainian_audio,
    );
    expect(
      await n(
        "SELECT count(*)::int AS n FROM content_assets ca JOIN learning_item_version_assets l USING (asset_id) WHERE l.role = 'ukrainian_audio' AND ca.locale <> 'uk-UA'",
      ),
    ).toBe(0);
    expect(
      await n(
        "SELECT count(*)::int AS n FROM audit_events WHERE action = 'content.ops_seed_media'",
      ),
    ).toBe(2); // по одному на кожен різний вміст (тест вище + цей); повтор не дублює
  });

  it('requires an audit reason', () => {
    expect(() => mediaSeedStatements(items, media, assets, { ...opt, reason: ' ' })).toThrow(
      /reason/,
    );
  });
});
