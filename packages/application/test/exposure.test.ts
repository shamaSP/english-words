/**
 * Картки знайомства: факт контакту → qualified exposure (ТЗ §8.5, §9.2; ADR-0009 §1, §3; INV-020, INV-022).
 * PGlite + службове завантаження Stage 1. Лише синтетичні акаунти.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PGlite } from '@electric-sql/pglite';
import type { EnrichedItem, Taxonomy } from '@ew/content-tools/enrich';
import { seedStatements } from '@ew/content-tools/seed-stage1';
import { ExposureResult, NextActivitySnapshot } from '@ew/contracts/learning';
import { createBaselineDb } from '@ew/db';
import type { SqlClient } from '@ew/db/sql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  cardInteractionToken,
  createLearningBlock,
  createProfile,
  ensureSelfContext,
  getNextActivity,
  recordExposure,
  uuidv7,
} from '../src';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const T0 = Date.UTC(2026, 10, 12, 15);
let pg: PGlite;
let sql: SqlClient;
beforeAll(async () => {
  pg = await createBaselineDb();
  sql = { query: async (text, params) => (await pg.query(text, params)).rows as never[] };
  const items = JSON.parse(
    readFileSync(join(root, 'content/enrichment/stage1/batch-001.enriched.json'), 'utf8'),
  ) as EnrichedItem[];
  const taxonomy = JSON.parse(
    readFileSync(join(root, 'content/taxonomy/categories.v1.json'), 'utf8'),
  ) as Taxonomy;
  for (const s of seedStatements(items, taxonomy, {
    publishedAt: new Date(T0).toISOString(),
    reason: 'test',
    target: 'test',
  }))
    await pg.exec(s);
});
afterAll(() => pg.close());

const deps = {
  get sql() {
    return sql;
  },
  now: () => T0,
  newId: () => uuidv7(T0),
};

let seq = 0;
async function blockOf5() {
  const s = `card_user_${++seq}`;
  const p = await createProfile(
    { ...deps, providerUsername: async () => `card_${seq}` },
    {
      authSubject: s,
      idempotencyKey: `p-${seq}`,
      body: { role: 'student', birth_year: 2015, profile_timezone: 'Europe/Kyiv' },
    },
  );
  if (!p.ok) throw new Error(p.code);
  const c = await ensureSelfContext(deps, {
    authSubject: s,
    idempotencyKey: `c-${seq}`,
    body: { literacy_check: { step_a: [true, true, true], step_b: [true, true, true] } },
  });
  if (!c.ok) throw new Error(c.code);
  const b = await createLearningBlock(deps, {
    authSubject: s,
    contextId: c.context.context_id,
    idempotencyKey: `b-${seq}`,
    body: { expected_state_version: c.context.state_version },
  });
  if (!b.ok) throw new Error(b.code);
  return { subject: s, contextId: c.context.context_id, block: b.body };
}

const fact = (item: { learning_item_id: string; card_interaction_token: string }, over = {}) => ({
  source: 'card' as const,
  learning_item_id: item.learning_item_id,
  interaction_token: item.card_interaction_token,
  representation: ['text' as const, 'pictogram' as const],
  assets_loaded: true,
  visible_throughout: true,
  ...over,
});

async function wordState(contextId: string, itemId: string) {
  const [r] = await sql.query<{ exposure_count: number; exposure_by_mode: Record<string, number> }>(
    `SELECT exposure_count, exposure_by_mode FROM student_word_states WHERE context_id = $1 AND learning_item_id = $2`,
    [contextId, itemId],
  );
  return r!;
}

describe('card interaction tokens', () => {
  it('block items carry server-issued tokens; next-activity resumes with the same tokens', async () => {
    const u = await blockOf5();
    const tokens = u.block.items.map((i) => i.card_interaction_token);
    expect(new Set(tokens).size).toBe(5);
    for (const i of u.block.items)
      expect(i.card_interaction_token).toBe(
        await cardInteractionToken(u.block.block_id, i.learning_item_id),
      );
    const na = await getNextActivity(deps, { authSubject: u.subject, contextId: u.contextId });
    expect(na.ok).toBe(true);
    if (!na.ok) return;
    const snap = NextActivitySnapshot.parse(na.body);
    expect(snap.active_block?.items.map((i) => i.card_interaction_token)).toEqual(tokens);
  });
});

describe('recordExposure (card)', () => {
  it('visible + loaded card → 1 qualified exposure, counters, event; text-only item does not count image', async () => {
    const u = await blockOf5();
    const item = u.block.items[0]!;
    const r = await recordExposure(deps, {
      authSubject: u.subject,
      blockId: u.block.block_id,
      idempotencyKey: 'e-1',
      body: fact(item),
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(ExposureResult.parse(r.body)).toMatchObject({
      qualified: true,
      rejection_reason: null,
      exposure_count: 1,
    });
    // Пікто ще не опубліковані (content_assets порожні) → лише режим `card` (ADR-0009 §1).
    expect(await wordState(u.contextId, item.learning_item_id)).toEqual({
      exposure_count: 1,
      exposure_by_mode: { card: 1 },
    });
    const ev = await sql.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM domain_events WHERE event_type = 'EXPOSURE_RECORDED' AND aggregate_id = $1
          AND context_id = $2`,
      [item.learning_item_id, u.contextId],
    );
    expect(ev[0]!.n).toBe(1);
  });

  it('same Idempotency-Key replays; a new key with the same token is a duplicate, not a 2nd exposure', async () => {
    const u = await blockOf5();
    const item = u.block.items[1]!;
    const args = { authSubject: u.subject, blockId: u.block.block_id, body: fact(item) };
    const a = await recordExposure(deps, { ...args, idempotencyKey: 'k-1' });
    const b = await recordExposure(deps, { ...args, idempotencyKey: 'k-1' });
    expect(b).toMatchObject({ ok: true, replayed: true });
    if (a.ok && b.ok) expect(b.body).toEqual(a.body);
    const c = await recordExposure(deps, { ...args, idempotencyKey: 'k-2' });
    expect(c).toMatchObject({
      ok: true,
      body: { qualified: false, rejection_reason: 'duplicate_interaction', exposure_count: 1 },
    });
    const d = await recordExposure(deps, {
      ...args,
      idempotencyKey: 'k-1',
      body: fact(item, { visible_throughout: false }),
    });
    expect(d).toEqual({ ok: false, code: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD' });
    expect((await wordState(u.contextId, item.learning_item_id)).exposure_count).toBe(1);
  });

  it('hidden tab or unloaded stimulus → not qualified, nothing written, token stays usable', async () => {
    const u = await blockOf5();
    const item = u.block.items[2]!;
    const base = { authSubject: u.subject, blockId: u.block.block_id };
    const h = await recordExposure(deps, {
      ...base,
      idempotencyKey: 'h-1',
      body: fact(item, { visible_throughout: false }),
    });
    expect(h).toMatchObject({
      ok: true,
      body: { qualified: false, rejection_reason: 'not_visible' },
    });
    const l = await recordExposure(deps, {
      ...base,
      idempotencyKey: 'h-2',
      body: fact(item, { assets_loaded: false }),
    });
    expect(l).toMatchObject({
      ok: true,
      body: { qualified: false, rejection_reason: 'assets_not_loaded' },
    });
    expect((await wordState(u.contextId, item.learning_item_id)).exposure_count).toBe(0);
    const ok = await recordExposure(deps, { ...base, idempotencyKey: 'h-3', body: fact(item) });
    expect(ok).toMatchObject({ ok: true, body: { qualified: true, exposure_count: 1 } });
  });

  it('forged token → VALIDATION_ERROR; other student / foreign item → 404', async () => {
    const u = await blockOf5();
    const v = await blockOf5();
    const item = u.block.items[3]!;
    expect(
      await recordExposure(deps, {
        authSubject: u.subject,
        blockId: u.block.block_id,
        idempotencyKey: 'f-1',
        body: fact(item, { interaction_token: uuidv7(T0) }),
      }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' });
    expect(
      await recordExposure(deps, {
        authSubject: v.subject,
        blockId: u.block.block_id,
        idempotencyKey: 'f-2',
        body: fact(item),
      }),
    ).toEqual({ ok: false, code: 'RESOURCE_NOT_FOUND' });
    expect(
      await recordExposure(deps, {
        authSubject: u.subject,
        blockId: u.block.block_id,
        idempotencyKey: 'f-3',
        body: fact(item, { learning_item_id: uuidv7(T0) }),
      }),
    ).toEqual({ ok: false, code: 'RESOURCE_NOT_FOUND' });
  });

  it('two concurrent submits of one card → exactly one qualified exposure', async () => {
    const u = await blockOf5();
    const item = u.block.items[4]!;
    const rs = await Promise.all(
      ['c-1', 'c-2'].map((k) =>
        recordExposure(deps, {
          authSubject: u.subject,
          blockId: u.block.block_id,
          idempotencyKey: k,
          body: fact(item),
        }),
      ),
    );
    expect(rs.filter((r) => r.ok && r.body.qualified)).toHaveLength(1);
    expect((await wordState(u.contextId, item.learning_item_id)).exposure_count).toBe(1);
  });

  it('malformed body → VALIDATION_ERROR', async () => {
    const u = await blockOf5();
    const r = await recordExposure(deps, {
      authSubject: u.subject,
      blockId: u.block.block_id,
      idempotencyKey: 'm-1',
      body: { source: 'game', learning_item_id: u.block.items[0]!.learning_item_id },
    });
    expect(r).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' });
  });
});
