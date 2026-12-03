/**
 * PRACTICE на PGlite з production-seed Stage 1 + медіа: ТЗ v1.2 §9.8–9.10, §20.4, §20.12; ADR-0012.
 * Слова стають GREEN справжнім TEST (ADR-0011); READY_FOR_TEST — фікстурою. Лише синтетичні акаунти.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PGlite } from '@electric-sql/pglite';
import type { EnrichedItem, Taxonomy } from '@ew/content-tools/enrich';
import {
  mediaSeedStatements,
  type ManifestAsset,
  type MediaLink,
} from '@ew/content-tools/media-seed';
import { seedStatements } from '@ew/content-tools/seed-stage1';
import { PracticeResult, PracticeReview } from '@ew/contracts/practice';
import { TestCycle, TestStepResult } from '@ew/contracts/test';
import { createBaselineDb } from '@ew/db';
import type { SqlClient } from '@ew/db/sql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  answerPracticeReview,
  answerTest,
  createLearningBlock,
  createProfile,
  ensureSelfContext,
  getNextActivity,
  startPractice,
  startTest,
  uuidv7,
} from '../src';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const T0 = Date.UTC(2026, 10, 17, 15); // 17:00 у Києві
const DAY = 86_400_000;
let now = T0;
let pg: PGlite;
let sql: SqlClient;
const read = (p: string) => readFileSync(join(root, p), 'utf8');
beforeAll(async () => {
  pg = await createBaselineDb();
  sql = { query: async (text, params) => (await pg.query(text, params)).rows as never[] };
  const items = JSON.parse(
    read('content/enrichment/stage1/batch-001.enriched.json'),
  ) as EnrichedItem[];
  const taxonomy = JSON.parse(read('content/taxonomy/categories.v1.json')) as Taxonomy;
  const opt = { at: new Date(T0).toISOString(), reason: 'test', target: 'test' };
  for (const s of seedStatements(items, taxonomy, {
    publishedAt: opt.at,
    reason: 'test',
    target: 'test',
  }))
    await pg.exec(s);
  const base = 'content/enrichment/stage1/batch-001';
  const media = mediaSeedStatements(
    items,
    (JSON.parse(read(`${base}.media.json`)) as { items: MediaLink[] }).items,
    (JSON.parse(read(`${base}.assets.json`)) as { assets: ManifestAsset[] }).assets,
    opt,
  );
  for (const s of media.statements) await pg.exec(s);
});
afterAll(() => pg.close());

const deps = {
  get sql() {
    return sql;
  },
  now: () => now,
  newId: () => uuidv7(now),
};
let k = 0;
const key = () => `pr-${++k}`;
let seq = 0;

/** Учень + блок із 5 слів; перші `ready` слів — у READY_FOR_TEST (фікстура замість ігрових фактів). */
async function setup(literacy: 'independent' | 'pre_reader' = 'independent', ready = 3) {
  const s = `test_user_${++seq}`;
  const p = await createProfile(
    { ...deps, providerUsername: async () => `t_${seq}` },
    {
      authSubject: s,
      idempotencyKey: `p-${seq}`,
      body: { role: 'student', birth_year: 2016, profile_timezone: 'Europe/Kyiv' },
    },
  );
  if (!p.ok) throw new Error(p.code);
  const c = await ensureSelfContext(deps, {
    authSubject: s,
    idempotencyKey: `c-${seq}`,
    body: {
      literacy_check:
        literacy === 'independent'
          ? { step_a: [true, true, true], step_b: [true, true, true] }
          : { step_a: [false, false, false] },
    },
  });
  if (!c.ok) throw new Error(c.code);
  const ctx = c.context.context_id;
  const b = await createLearningBlock(deps, {
    authSubject: s,
    contextId: ctx,
    idempotencyKey: `b-${seq}`,
    body: { expected_state_version: Number(c.context.state_version) },
  });
  if (!b.ok) throw new Error(b.code);
  const ids = b.body.items.map((i) => i.learning_item_id);
  for (const [n, id] of ids.slice(0, ready).entries())
    await pg.query(
      `UPDATE student_word_states SET current_state = 'ready_for_test', queue_entered_at = $3
        WHERE context_id = $1 AND learning_item_id = $2`,
      [ctx, id, new Date(T0 + n * 1000).toISOString()],
    );
  return { subject: s, contextId: ctx, ids };
}

async function start(u: { subject: string; contextId: string }, itemId: string) {
  const r = await startTest(deps, {
    authSubject: u.subject,
    contextId: u.contextId,
    idempotencyKey: key(),
    body: { learning_item_id: itemId },
  });
  if (!r.ok) throw new Error(r.code);
  return TestCycle.parse(r.body);
}
async function english(id: string) {
  return (
    await pg.query<{ e: string }>(
      `SELECT english_form AS e FROM learning_item_versions WHERE learning_item_id = $1 AND content_status = 'published'`,
      [id],
    )
  ).rows[0]!.e;
}
/** Відповідає на питання циклу; `right(channel)` — чи правильно. */
async function answerAll(u: { subject: string }, cyc: TestCycle, right: (ch: string) => boolean) {
  let version = cyc.state_version;
  let last: TestStepResult | null = null;
  for (const q of cyc.questions) {
    const good = right(q.evidence_channel);
    const body =
      q.input !== 'choice'
        ? { typed_text: good ? ` ${(await english(cyc.learning_item_id)).toUpperCase()} ` : 'zzzz' }
        : {
            selected_option_id: good
              ? cyc.learning_item_id
              : q.options!.find((o) => o.option_id !== cyc.learning_item_id)!.option_id,
          };
    const r = await answerTest(deps, {
      authSubject: u.subject,
      cycleId: cyc.test_cycle_id,
      idempotencyKey: key(),
      body: {
        question_token: q.question_token,
        expected_state_version: version,
        response_time_ms: 2000,
        ...body,
      },
    });
    if (!r.ok) throw new Error(r.code);
    last = TestStepResult.parse(r.body);
    expect(last.answer.correctness).toBe(good ? 'correct' : 'incorrect');
    version = last.state_version;
  }
  return last!;
}

const stateOf = async (ctx: string, id: string) =>
  (
    await pg.query<{ current_state: string; state_version: number }>(
      `SELECT current_state, state_version::int AS state_version FROM student_word_states
        WHERE context_id = $1 AND learning_item_id = $2`,
      [ctx, id],
    )
  ).rows[0]!;

/** Учень із п'ятьма GREEN-словами: блок перевірено повністю (D-41), блок закрито. */
async function greenStudent() {
  now = T0;
  const u = await setup('independent', 5);
  for (const id of u.ids) await answerAll(u, await start(u, id), () => true);
  return u;
}

async function next(u: { subject: string; contextId: string }) {
  const r = await getNextActivity(deps, { authSubject: u.subject, contextId: u.contextId });
  if (!r.ok) throw new Error(r.code);
  return r.body;
}

async function practice(
  u: { subject: string; contextId: string },
  itemId: string,
  inCheck = false,
) {
  const r = await startPractice(deps, {
    authSubject: u.subject,
    contextId: u.contextId,
    idempotencyKey: key(),
    body: { learning_item_id: itemId, ...(inCheck ? { in_check: true } : {}) },
  });
  if (!r.ok) throw new Error(r.code);
  return PracticeReview.parse(r.body);
}

async function reply(u: { subject: string }, rv: PracticeReview, good: boolean, extra = {}) {
  const q = rv.question;
  const body =
    q.input !== 'choice'
      ? { typed_text: good ? (await english(rv.learning_item_id)).toUpperCase() : 'zzzz' }
      : {
          selected_option_id: good
            ? rv.learning_item_id
            : q.options!.find((o) => o.option_id !== rv.learning_item_id)!.option_id,
        };
  const r = await answerPracticeReview(deps, {
    authSubject: u.subject,
    reviewId: rv.practice_review_id,
    idempotencyKey: key(),
    body: {
      question_token: q.question_token,
      expected_state_version: rv.state_version,
      response_time_ms: 1500,
      ...body,
      ...extra,
    },
  });
  if (!r.ok) throw new Error(r.code);
  return PracticeResult.parse(r.body);
}

describe('PRACTICE (ТЗ §9.8–9.9, §20.12; ADR-0012)', () => {
  it('до due_at повторення поза перевіркою немає; у перевірці (in_check) — рання review; due-слова — першими в плані', async () => {
    const u = await greenStudent();
    expect((await next(u)).activity_type).toBe('new_block');
    await expect(
      startPractice(deps, {
        authSubject: u.subject,
        contextId: u.contextId,
        idempotencyKey: key(),
        body: { learning_item_id: u.ids[0] },
      }),
    ).resolves.toMatchObject({ ok: false, code: 'STATE_TRANSITION_NOT_ALLOWED' });
    // D-41: у перевірці (in_check) вивчене слово можна повторити раніше за due_at.
    const early = await practice(u, u.ids[0]!, true);
    expect(early.review_kind).toBe('due_review');
    const r0 = await reply(u, early, true);
    expect(r0).toMatchObject({ correctness: 'correct', word_state: 'green', leaf: 'green' });

    now = T0 + 2 * DAY;
    const id = u.ids[1]!;
    const rv = await practice(u, id);
    expect(rv.review_kind).toBe('due_review');
    expect(rv.question.options?.some((o) => 'correct' in o)).toBeFalsy();
    const res = await reply(u, rv, true);
    expect(res).toMatchObject({ correctness: 'correct', word_state: 'green', leaf: 'green' });
    expect(new Date(res.due_at).getTime()).toBeGreaterThan(now);
  });

  it('оновлена сторінка — той самий review; канал чергується між повтореннями', async () => {
    const u = await greenStudent();
    now = T0 + 2 * DAY;
    const a = await practice(u, u.ids[0]!);
    const b = await practice(u, u.ids[0]!);
    expect(b.practice_review_id).toBe(a.practice_review_id);
    expect(b.question.question_token).toBe(a.question.question_token);
    await reply(u, a, true);
    now += 30 * DAY;
    const c = await practice(u, u.ids[0]!);
    expect(c.question.evidence_channel).not.toBe(a.question.evidence_channel);
  });

  it('GREEN → помилка → SUSPECT (листок ще зелений); confirmation лише після 2 інших слів; помилка → YELLOW', async () => {
    const u = await greenStudent();
    now = T0 + 2 * DAY;
    const [x, y, z] = u.ids as [string, string, string];
    const wrong = await reply(u, await practice(u, x), false);
    expect(wrong).toMatchObject({ correctness: 'incorrect', word_state: 'suspect', leaf: 'green' });
    expect(wrong.correct_text.length).toBeGreaterThan(0);
    // §9.8 / EC-WORD-002: до 2 інших item confirmation не видається.
    await expect(
      startPractice(deps, {
        authSubject: u.subject,
        contextId: u.contextId,
        idempotencyKey: key(),
        body: { learning_item_id: x },
      }),
    ).resolves.toMatchObject({ ok: false, code: 'STATE_TRANSITION_NOT_ALLOWED' });
    now += 5_000;
    await reply(u, await practice(u, y), true);
    now += 5_000;
    await reply(u, await practice(u, z), true);
    // Після 2 інших слів — confirmation (ТЗ §9.8).
    const cf = await practice(u, x);
    expect(cf.review_kind).toBe('suspect_confirmation');
    const res = await reply(u, cf, false);
    expect(res).toMatchObject({ word_state: 'yellow', leaf: 'yellow' });
    const ev = await pg.query<{ source_kind: string }>(
      `SELECT source_kind FROM answer_events WHERE practice_review_id = $1`,
      [cf.practice_review_id],
    );
    expect(ev.rows[0]!.source_kind).toBe('confirmation');
  });

  it('D-54: YELLOW → помилка → слово знову невивчене (LEARNING), листок опав; наступний блок починається з нього', async () => {
    const u = await greenStudent();
    now = T0 + 2 * DAY;
    const [x, y, z] = u.ids as [string, string, string];
    await reply(u, await practice(u, x), false);
    now += 5_000;
    await reply(u, await practice(u, y), true);
    now += 5_000;
    await reply(u, await practice(u, z), true);
    expect(await reply(u, await practice(u, x), false)).toMatchObject({ word_state: 'yellow' });
    // Жовте слово, коли настав due_at: помилка → забуто.
    now += 30 * DAY;
    const yc = await practice(u, x);
    expect(yc.review_kind).toBe('yellow_check');
    const fell = await reply(u, yc, false);
    expect(fell).toMatchObject({ correctness: 'incorrect', word_state: 'learning' });
    expect(fell.leaf).not.toBe('green');
    expect(fell.leaf).not.toBe('yellow');
    const st = await pg.query<{ current_state: string; fall_count: number }>(
      `SELECT current_state, fall_count::int AS fall_count FROM student_word_states
        WHERE context_id = $1 AND learning_item_id = $2`,
      [u.contextId, x],
    );
    expect(st.rows[0]).toMatchObject({ current_state: 'learning', fall_count: 1 });
    const ev = await pg.query<{ payload: Record<string, unknown> }>(
      `SELECT payload FROM domain_events WHERE event_type = 'PRACTICE_ANSWERED' AND context_id = $1
        ORDER BY occurred_at DESC LIMIT 1`,
      [u.contextId],
    );
    expect(ev.rows[0]!.payload).toMatchObject({ from: 'yellow', to: 'learning', fell: true });

    // Слово, що лежало в FALLEN до D-54, — теж невивчене: іде в наступний блок і стає LEARNING.
    await pg.query(
      `UPDATE student_word_states SET current_state = 'fallen' WHERE context_id = $1 AND learning_item_id = $2`,
      [u.contextId, y],
    );
    // Повторення, яким настав час, ідуть перед новими словами (D-46) — тут їх відкладаємо, щоб дивитися на забуті.
    await pg.query(`UPDATE memory_states SET due_at = $2 WHERE context_id = $1`, [
      u.contextId,
      new Date(now + 10 * DAY).toISOString(),
    ]);
    // 2 забуті (≤ 3, D-52) — не блок повторення, а новий блок, що починається з них.
    const na = await next(u);
    expect(na.activity_type).toBe('new_block');
    const b = await createLearningBlock(deps, {
      authSubject: u.subject,
      contextId: u.contextId,
      idempotencyKey: key(),
      body: { expected_state_version: na.state_version },
    });
    if (!b.ok) throw new Error(b.code);
    const ids = b.body.items.map((i) => i.learning_item_id);
    expect(ids).toHaveLength(5);
    expect(ids.slice(0, 2).sort()).toEqual([x, y].sort());
    expect((await stateOf(u.contextId, y)).current_state).toBe('learning');
    const changed = await pg.query<{ payload: Record<string, unknown> }>(
      `SELECT payload FROM domain_events WHERE event_type = 'WORD_STATE_CHANGED' AND context_id = $1
          AND payload->>'reason' = 'forgotten_returned'`,
      [u.contextId],
    );
    expect(changed.rows.map((r) => r.payload)).toEqual([
      expect.objectContaining({ item_id: y, from_state: 'fallen', to_state: 'learning' }),
    ]);
    // Перенесені слова не «вводяться» вдруге.
    const intro = await pg.query<{ item: string }>(
      `SELECT payload->>'item_id' AS item FROM domain_events
        WHERE event_type = 'LEARNING_ITEM_INTRODUCED' AND payload->>'block_id' = $1`,
      [b.body.block_id],
    );
    expect(intro.rows.map((r) => r.item)).not.toContain(x);
    expect(intro.rows.map((r) => r.item)).not.toContain(y);
  });

  it('timeout і пізня відповідь — Again; чужий review — 404; той самий ключ — та сама відповідь', async () => {
    const u = await greenStudent();
    const other = await greenStudent();
    now = T0 + 2 * DAY;
    const rv = await practice(u, u.ids[1]!);
    await expect(
      answerPracticeReview(deps, {
        authSubject: other.subject,
        reviewId: rv.practice_review_id,
        idempotencyKey: key(),
        body: {
          question_token: rv.question.question_token,
          expected_state_version: 1,
          timeout: true,
        },
      }),
    ).resolves.toMatchObject({ ok: false, code: 'RESOURCE_NOT_FOUND' });
    const body = {
      question_token: rv.question.question_token,
      expected_state_version: rv.state_version,
      selected_option_id: rv.learning_item_id,
      // правильний вибір, але пізніше за ліміт + запас → timeout (§9.10)
      response_time_ms: (rv.question.time_limit_ms ?? 0) + 60_000,
    };
    const kk = key();
    const r1 = await answerPracticeReview(deps, {
      authSubject: u.subject,
      reviewId: rv.practice_review_id,
      idempotencyKey: kk,
      body:
        rv.question.input !== 'choice'
          ? { ...body, selected_option_id: null, typed_text: 'x' }
          : body,
    });
    expect(r1).toMatchObject({ ok: true, body: { word_state: 'suspect' } });
    if (rv.question.input === 'choice') expect(r1.ok && r1.body.correctness).toBe('timeout');
    const r2 = await answerPracticeReview(deps, {
      authSubject: u.subject,
      reviewId: rv.practice_review_id,
      idempotencyKey: kk,
      body:
        rv.question.input !== 'choice'
          ? { ...body, selected_option_id: null, typed_text: 'x' }
          : body,
    });
    expect(r2).toMatchObject({ ok: true, replayed: true });
    expect((await stateOf(u.contextId, u.ids[1]!)).current_state).toBe('suspect');
  });
});
