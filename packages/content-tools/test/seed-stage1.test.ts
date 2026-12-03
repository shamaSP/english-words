/** Службове завантаження Stage 1 на baseline DDL (PGlite): застосовується, ідемпотентне, з audit. */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PGlite } from '@electric-sql/pglite';
import { createBaselineDb } from '@ew/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { EnrichedItem, Taxonomy } from '../src/enrich.ts';
import { seedIds, seedStatements, uuidV5 } from '../src/seed-stage1.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const items = JSON.parse(
  readFileSync(join(root, 'content/enrichment/stage1/batch-001.enriched.json'), 'utf8'),
) as EnrichedItem[];
const taxonomy = JSON.parse(
  readFileSync(join(root, 'content/taxonomy/categories.v1.json'), 'utf8'),
) as Taxonomy;
const opt = { publishedAt: '2026-11-11T20:00:00Z', reason: 'test seed', target: 'test-branch' };

let pg: PGlite;
beforeAll(async () => {
  pg = await createBaselineDb();
});
afterAll(() => pg.close());

const count = async (t: string) =>
  Number((await pg.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n);

describe('seedStatements', () => {
  it('uuidV5 is deterministic and well-formed', () => {
    expect(uuidV5('x')).toBe(uuidV5('x'));
    expect(uuidV5('x')).not.toBe(uuidV5('y'));
    expect(uuidV5('x')).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it('requires an audit reason', () => {
    expect(() => seedStatements(items, taxonomy, { ...opt, reason: ' ' })).toThrow(/reason/);
  });

  it('applies to the baseline DDL: 185 published Stage 1 items with categories and one audit row', async () => {
    for (const s of seedStatements(items, taxonomy, opt)) await pg.exec(s);
    expect(await count('learning_items')).toBe(185);
    expect(
      Number(
        (
          await pg.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM learning_item_versions WHERE content_status = 'published' AND learning_stage_required = 1`,
          )
        ).rows[0].n,
      ),
    ).toBe(185);
    expect(await count('learning_item_categories')).toBeGreaterThanOrEqual(185);
    const audit = await pg.query<{
      action: string;
      reason_code: string;
      metadata: { items: number };
    }>(`SELECT action, reason_code, metadata FROM audit_events`);
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]).toMatchObject({
      action: 'content.ops_seed_published',
      reason_code: 'OPS_SEED_BEFORE_PUBLISHER_TOTP',
      metadata: { items: 185 },
    });
    const cat = await pg.query<{ english_form: string; ukrainian_meaning: string }>(
      `SELECT english_form, ukrainian_meaning FROM learning_item_versions WHERE content_version_id = $1`,
      [seedIds({ candidate_key: 'ew:stage1-pilot-batch-001:cat.noun.animal' }).contentVersionId],
    );
    expect(cat.rows[0]).toEqual({ english_form: 'cat', ukrainian_meaning: 'кіт' });
  });

  it('is idempotent: a second run changes nothing', async () => {
    for (const s of seedStatements(items, taxonomy, opt)) await pg.exec(s);
    expect(await count('learning_items')).toBe(185);
    expect(await count('audit_events')).toBe(1);
  });
});
