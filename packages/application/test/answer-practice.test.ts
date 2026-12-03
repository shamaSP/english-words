/**
 * answerPractice на справжньому PostgreSQL (PGlite) з baseline-схемою.
 * Канонічні вектори ТЗ v1.2 §20.20: TV-01, TV-08, TV-09, TV-18, TV-19, TV-26 + межі доступу й строку дії.
 */
import type { PGlite } from '@electric-sql/pglite';
import { createBaselineDb } from '@ew/db';
import type { SqlClient } from '@ew/db/sql';
import { FSRS6_BASELINE, initMemoryState } from '@ew/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type AnswerPracticeInput, type Deps, answerPractice } from '../src';

const H = 3_600_000;
const D = 24 * H;
const T0 = Date.UTC(2026, 10, 5, 9, 0, 0);

let pg: PGlite;
let sql: SqlClient;
const deps = (now = T0): Deps => ({ sql, now: () => now, newId: () => crypto.randomUUID() });

beforeAll(async () => {
  pg = await createBaselineDb();
  sql = { query: async (text, params) => (await pg.query(text, params)).rows as never[] };
});
afterAll(() => pg.close());

const count = async (q: string, p: unknown[]) =>
  Number((await pg.query<{ n: number }>(q, p)).rows[0].n);

interface Fx {
  userId: string;
  contextId: string;
  itemId: string;
  reviewId: string;
}

/** Синтетична фікстура: GREEN слово з MemoryState і активним PracticeReview (state_version = 1). */
async function fixture(now = T0, reviewTtl = H): Promise<Fx> {
  const id = () => crypto.randomUUID();
  const f = { userId: id(), contextId: id(), itemId: id(), reviewId: id() };
  const versionId = id();
  const ts = new Date(now).toISOString();
  const mem = initMemoryState(now - 2 * D, now - D - 1, FSRS6_BASELINE);
  await pg.transaction(async (tx) => {
    await tx.query(
      `INSERT INTO user_profiles (user_id, auth_subject, username, username_norm, role, profile_timezone, created_at, updated_at)
       VALUES ($1, $2, $3, $3, 'student', 'Europe/Kyiv', $4, $4)`,
      [f.userId, `test|${f.userId}`, `u_${f.userId.slice(0, 12)}`, ts],
    );
    await tx.query(
      `INSERT INTO learning_contexts (context_id, student_id, context_type, literacy_mode, created_at, updated_at)
       VALUES ($1, $2, 'self', 'independent_reader', $3, $3)`,
      [f.contextId, f.userId, ts],
    );
    await tx.query(
      `INSERT INTO learning_items (learning_item_id, item_type, created_at) VALUES ($1, 'phrase', $2)`,
      [f.itemId, ts],
    );
    await tx.query(
      `INSERT INTO learning_item_versions (content_version_id, learning_item_id, version_no, content_status, english_form,
         ukrainian_meaning, learning_stage_required, difficulty_level, created_at)
       VALUES ($1, $2, 1, 'published', 'good morning', 'доброго ранку', 1, 1, $3)`,
      [versionId, f.itemId, ts],
    );
    await tx.query(
      `INSERT INTO student_word_states (context_id, learning_item_id, current_state, learned_at, correct_count)
       VALUES ($1, $2, 'green', $3, 3)`,
      [f.contextId, f.itemId, new Date(now - 2 * D).toISOString()],
    );
    await tx.query(
      `INSERT INTO memory_states (context_id, learning_item_id, fsrs_state, difficulty, stability, due_at, last_review_at,
         scheduler_version, parameter_set_version)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        f.contextId,
        f.itemId,
        JSON.stringify(mem.fsrs),
        mem.fsrs.difficulty,
        mem.fsrs.stability,
        new Date(mem.dueAt).toISOString(),
        new Date(mem.lastReviewAt!).toISOString(),
        mem.schedulerVersion,
        mem.parameterSetVersion,
      ],
    );
    await tx.query(
      `INSERT INTO practice_reviews (practice_review_id, context_id, learning_item_id, content_version_id, review_kind, state,
         activity_snapshot, started_at, expires_at)
       VALUES ($1, $2, $3, $4, 'due_review', 'active', '{}'::jsonb, $5, $6)`,
      [f.reviewId, f.contextId, f.itemId, versionId, ts, new Date(now + reviewTtl).toISOString()],
    );
  });
  return f;
}

const input = (f: Fx, over: Partial<AnswerPracticeInput> = {}): AnswerPracticeInput => ({
  actor: { userId: f.userId, subject: `test|${f.userId}` },
  idempotencyKey: crypto.randomUUID(),
  practiceReviewId: f.reviewId,
  contextId: f.contextId,
  questionToken: crypto.randomUUID(),
  expectedStateVersion: 1,
  evaluated: { outcome: 'incorrect' },
  timerMode: 'untimed',
  exerciseType: 'en_to_ua_choice',
  ...over,
});

const effects = async (f: Fx) => ({
  answers: await count(`SELECT count(*)::int n FROM answer_events WHERE context_id = $1`, [
    f.contextId,
  ]),
  events: await count(`SELECT count(*)::int n FROM domain_events WHERE context_id = $1`, [
    f.contextId,
  ]),
  version: await count(
    `SELECT state_version::int n FROM student_word_states WHERE context_id = $1`,
    [f.contextId],
  ),
});

describe('answerPractice (Arch v1.4 F.1, ADR-0003)', () => {
  it('TV-01: GREEN + incorrect → SUSPECT, one AnswerEvent, event, outbox and idempotency record', async () => {
    const f = await fixture();
    const r = await answerPractice(deps(), input(f));
    expect(r).toMatchObject({
      ok: true,
      replayed: false,
      body: { word_state: 'suspect', state_version: 2, correctness: 'incorrect' },
    });
    expect(await effects(f)).toEqual({ answers: 1, events: 1, version: 2 });
    expect(
      await count(
        `SELECT count(*)::int n FROM outbox_jobs WHERE job_type = 'projection.practice_answered' AND payload->>'event_id' IN (SELECT event_id::text FROM domain_events WHERE context_id = $1)`,
        [f.contextId],
      ),
    ).toBe(1);
  });

  it('TV-08: same Idempotency-Key and payload → same response, no second effect', async () => {
    const f = await fixture();
    const i = input(f);
    const first = await answerPractice(deps(), i);
    const again = await answerPractice(deps(T0 + 5_000), i);
    expect(again).toEqual({ ...first, replayed: true });
    expect(await effects(f)).toEqual({ answers: 1, events: 1, version: 2 });
  });

  it('TV-18: same Idempotency-Key with a different payload → 409, no mutation', async () => {
    const f = await fixture();
    const i = input(f);
    await answerPractice(deps(), i);
    const r = await answerPractice(deps(), { ...i, evaluated: { outcome: 'correct' } });
    expect(r).toEqual({ ok: false, code: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD' });
    expect(await effects(f)).toEqual({ answers: 1, events: 1, version: 2 });
  });

  it('TV-09: stale expected_state_version → STATE_VERSION_CONFLICT, no mutation', async () => {
    const f = await fixture();
    const r = await answerPractice(deps(), input(f, { expectedStateVersion: 0 }));
    expect(r).toEqual({ ok: false, code: 'STATE_VERSION_CONFLICT', currentStateVersion: 1 });
    expect(await effects(f)).toEqual({ answers: 0, events: 0, version: 1 });
  });

  it('TV-19: same question_token after idempotency retention (8 days, new key) → duplicate, no new effect', async () => {
    const f = await fixture();
    const token = crypto.randomUUID();
    await answerPractice(deps(), input(f, { questionToken: token }));
    const r = await answerPractice(
      deps(T0 + 8 * D),
      input(f, { questionToken: token, expectedStateVersion: 2 }),
    );
    expect(r).toEqual({ ok: true, status: 200, body: { duplicate: true }, replayed: false });
    expect(await effects(f)).toEqual({ answers: 1, events: 1, version: 2 });
  });

  it('TV-26: two simultaneous deliveries of the same command → exactly one effect, both get the same answer', async () => {
    const f = await fixture();
    const i = input(f);
    const [a, b] = await Promise.all([answerPractice(deps(), i), answerPractice(deps(), i)]);
    expect([a.ok, b.ok]).toEqual([true, true]);
    expect(a.ok && b.ok && a.body).toEqual(b.ok && b.body);
    expect(await effects(f)).toEqual({ answers: 1, events: 1, version: 2 });
  });

  it('expired PracticeReview → ACTIVITY_EXPIRED, no mutation', async () => {
    const f = await fixture(T0, H);
    const r = await answerPractice(deps(T0 + 2 * H), input(f));
    expect(r).toEqual({ ok: false, code: 'ACTIVITY_EXPIRED' });
    expect(await effects(f)).toEqual({ answers: 0, events: 0, version: 1 });
  });

  it("another student's context → RESOURCE_NOT_FOUND (existence not revealed)", async () => {
    const f = await fixture();
    const other = await fixture();
    const r = await answerPractice(
      deps(),
      input(f, { actor: { userId: other.userId, subject: `test|${other.userId}` } }),
    );
    expect(r).toEqual({ ok: false, code: 'RESOURCE_NOT_FOUND' });
    expect(await effects(f)).toEqual({ answers: 0, events: 0, version: 1 });
  });

  it('soft_error correct answer maps to Hard and keeps GREEN', async () => {
    const f = await fixture();
    const r = await answerPractice(
      deps(),
      input(f, { evaluated: { outcome: 'correct', softError: true } }),
    );
    expect(r).toMatchObject({ ok: true, body: { word_state: 'green', correctness: 'soft_error' } });
  });
});
