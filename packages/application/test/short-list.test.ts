/**
 * Кінець короткого списку слів (docs/CLASS_WORD_LISTS_PLAN.md B2, PR-2). Ігри будуються рівно на 5 словах блоку (D-41):
 * - коли нових слів лишилось менше п'яти, блок доповнюється знайомими словами (`BLOCK_PADDING_V1`), їхній стан не
 *   змінюється, у денну ціль вони не рахуються;
 * - коли нових слів немає зовсім, учень іде на перевірку того, що чекає (навіть < 10 слів), а не застрягає на
 *   «нові слова ще готуються» (а коли робити зовсім нічого — як і раніше, ця відповідь).
 * PGlite + Stage 1; «вичерпану базу» моделюємо станами слів. Лише синтетичні акаунти.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PGlite } from '@electric-sql/pglite';
import type { EnrichedItem, Taxonomy } from '@ew/content-tools/enrich';
import { seedStatements } from '@ew/content-tools/seed-stage1';
import { createBaselineDb } from '@ew/db';
import { countBlockItemsToday } from '@ew/db/queries/learning';
import type { SqlClient } from '@ew/db/sql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BLOCK_PADDING_V1,
  createLearningBlock,
  createProfile,
  ensureSelfContext,
  getNextActivity,
  uuidv7,
} from '../src';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const T0 = Date.UTC(2026, 11, 21, 10);
let clock = T0;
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
  now: () => clock,
  newId: () => uuidv7(clock),
};

const iso = (ms: number) => new Date(ms).toISOString();

describe('short word list: padding and check at the end (PR-2)', () => {
  let subject = '';
  let contextId = '';
  let first: string[] = [];

  it('setup: the first block, then the base runs out except two of its words', async () => {
    subject = 'short_list_user';
    const p = await createProfile(
      { ...deps, providerUsername: async () => 'short_list' },
      {
        authSubject: subject,
        idempotencyKey: 'sl-p',
        body: { role: 'student', birth_year: 2005, profile_timezone: 'Europe/Kyiv' },
      },
    );
    if (!p.ok) throw new Error(p.code);
    const c = await ensureSelfContext(deps, {
      authSubject: subject,
      idempotencyKey: 'sl-c',
      body: { literacy_check: { step_a: [true, true, true], step_b: [true, true, true] } },
    });
    if (!c.ok) throw new Error(c.code);
    contextId = c.context.context_id;
    const b = await createLearningBlock(deps, {
      authSubject: subject,
      contextId,
      idempotencyKey: 'sl-b1',
      body: { expected_state_version: c.context.state_version },
    });
    if (!b.ok) throw new Error(b.code);
    first = b.body.items.map((i) => i.learning_item_id);
    expect(first).toHaveLength(5);

    // Перший блок зіграно й перевірено: 3 слова вивчено; 2 — знову нові (лишились у «списку»).
    // Усі інші слова бази вивчено раніше: нових слів у черзі — лише ці два.
    clock += 3_600_000;
    await pg.query(
      `UPDATE learning_blocks SET state = 'completed', completed_at = $2 WHERE context_id = $1`,
      [contextId, iso(clock)],
    );
    await pg.query(
      `UPDATE student_word_states SET current_state = 'green', learned_at = $3
        WHERE context_id = $1 AND learning_item_id = ANY($2::uuid[])`,
      [contextId, first.slice(0, 3), iso(clock - 60_000)],
    );
    await pg.query(
      `DELETE FROM student_word_states WHERE context_id = $1 AND learning_item_id = ANY($2::uuid[])`,
      [contextId, first.slice(3)],
    );
    await pg.query(
      `INSERT INTO student_word_states (context_id, learning_item_id, current_state, introduced_at, learned_at)
       SELECT $1, i.learning_item_id, 'green', $3, $3 FROM learning_items i
        WHERE NOT (i.learning_item_id = ANY($2::uuid[]))
       ON CONFLICT DO NOTHING`,
      [contextId, first, iso(T0 - 86_400_000)],
    );
  });

  it('two new words left: the block still has 5 words — 2 new + 3 familiar, padding is not new', async () => {
    const na = await getNextActivity(deps, { authSubject: subject, contextId });
    if (!na.ok) throw new Error(na.code);
    expect(na.body.activity_type).toBe('new_block');
    expect(na.body.payload).toMatchObject({ new_words_left: 2, carried_words: 0 });
    const before = await countBlockItemsToday(sql, contextId, 'Europe/Kyiv', iso(clock));
    const b = await createLearningBlock(deps, {
      authSubject: subject,
      contextId,
      idempotencyKey: 'sl-b2',
      body: { expected_state_version: na.body.state_version },
    });
    if (!b.ok) throw new Error(b.code);
    const ids = b.body.items.map((i) => i.learning_item_id);
    expect(ids).toHaveLength(5);
    expect(b.body.shortfall).toBeNull();
    expect(ids.slice(0, 2).sort()).toEqual(first.slice(3).sort());
    const padding = ids.slice(2);
    // Найновіші вивчені — перші три слова першого блоку.
    expect([...padding].sort()).toEqual(first.slice(0, 3).sort());

    const snap = await pg.query<{ s: { padding_item_ids: string[]; padding_version: string } }>(
      `SELECT selection_snapshot AS s FROM learning_blocks WHERE block_id = $1`,
      [b.body.block_id],
    );
    expect(snap.rows[0].s.padding_version).toBe(BLOCK_PADDING_V1);
    expect([...snap.rows[0].s.padding_item_ids].sort()).toEqual([...padding].sort());
    // Стан знайомих слів не змінився; нові — LEARNING; подія «введено» — лише для двох нових.
    const states = await pg.query<{ learning_item_id: string; current_state: string }>(
      `SELECT learning_item_id, current_state FROM student_word_states
        WHERE context_id = $1 AND learning_item_id = ANY($2::uuid[])`,
      [contextId, ids],
    );
    const st = new Map(states.rows.map((r) => [r.learning_item_id, r.current_state]));
    expect(padding.map((id) => st.get(id))).toEqual(['green', 'green', 'green']);
    expect(ids.slice(0, 2).map((id) => st.get(id))).toEqual(['learning', 'learning']);
    const intro = await pg.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM domain_events
        WHERE event_type = 'LEARNING_ITEM_INTRODUCED' AND payload->>'block_id' = $1`,
      [b.body.block_id],
    );
    expect(intro.rows[0].n).toBe(2);
    // У денну ціль ідуть лише нові слова: два нові вже рахувались у першому блоці — лічильник не росте.
    expect(await countBlockItemsToday(sql, contextId, 'Europe/Kyiv', iso(clock))).toBe(before);
    // Підписи: у відкритому блоці вчаться лише 2 слова, поза ним нових немає.
    const open = await getNextActivity(deps, { authSubject: subject, contextId });
    if (!open.ok) throw new Error(open.code);
    expect(open.body.payload).toMatchObject({ new_words_left: 0, block_words_left: 2 });
  });

  it('no new words at all: the waiting words go to the check, even fewer than 10', async () => {
    // Другий блок зіграно: обидва нові слова чекають перевірки.
    clock += 600_000;
    await pg.query(
      `UPDATE student_word_states SET current_state = 'ready_for_test', queue_entered_at = $3
        WHERE context_id = $1 AND learning_item_id = ANY($2::uuid[])`,
      [contextId, first.slice(3), iso(clock)],
    );
    const na = await getNextActivity(deps, { authSubject: subject, contextId });
    if (!na.ok) throw new Error(na.code);
    expect(na.body.activity_type).toBe('test');
    expect(na.body.payload).toMatchObject({ new_words_left: 0 });

    // Перевірено: нових слів і слів на перевірку немає — як і раніше, «нові слова ще готуються» (ITEM_NOT_ELIGIBLE).
    await pg.query(
      `UPDATE student_word_states SET current_state = 'green', learned_at = $3
        WHERE context_id = $1 AND learning_item_id = ANY($2::uuid[])`,
      [contextId, first.slice(3), iso(clock)],
    );
    const done = await getNextActivity(deps, { authSubject: subject, contextId });
    if (!done.ok) throw new Error(done.code);
    expect(done.body.activity_type).toBe('new_block');
    expect(done.body.payload).toMatchObject({ new_words_left: 0, carried_words: 0 });
    expect(
      await createLearningBlock(deps, {
        authSubject: subject,
        contextId,
        idempotencyKey: 'sl-b3',
        body: { expected_state_version: done.body.state_version },
      }),
    ).toMatchObject({ ok: false, code: 'ITEM_NOT_ELIGIBLE' });
  });
});
