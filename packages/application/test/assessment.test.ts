/**
 * Вхідний контроль на PGlite з тим самим службовим завантаженням Stage 1 + медіа + assessment_eligible (D-31),
 * що й у production. ТЗ v1.2 §10.2–10.3, EC-ASMT-001/008/010, TV-10 (за ERRATA E-15), TV-14; ADR-0010.
 * Лише синтетичні акаунти.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PGlite } from '@electric-sql/pglite';
import { assessmentEligibilityStatements } from '@ew/content-tools/assessment-eligibility';
import type { EnrichedItem, Taxonomy } from '@ew/content-tools/enrich';
import {
  mediaSeedStatements,
  type ManifestAsset,
  type MediaLink,
} from '@ew/content-tools/media-seed';
import { seedStatements } from '@ew/content-tools/seed-stage1';
import { AssessmentSession, AssessmentStep } from '@ew/contracts/assessment';
import { createBaselineDb } from '@ew/db';
import type { SqlClient } from '@ew/db/sql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  abortAssessment,
  answerAssessment,
  createLearningBlock,
  createProfile,
  ensureSelfContext,
  getCheckPlan,
  getContextProgress,
  getNextActivity,
  answerPracticeReview,
  startAssessment,
  startPractice,
  uuidv7,
} from '../src';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const T0 = Date.UTC(2026, 10, 16, 18); // 20:00 у Києві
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
  for (const s of assessmentEligibilityStatements(opt)) await pg.exec(s);
  // Ідемпотентність службового SQL (D-31).
  for (const s of assessmentEligibilityStatements(opt)) await pg.exec(s);
});
afterAll(() => pg.close());

const deps = {
  get sql() {
    return sql;
  },
  now: () => now,
  newId: () => uuidv7(now),
};

let seq = 0;
async function student(literacy: 'independent' | 'pre_reader' = 'independent', birthYear = 2015) {
  const s = `asmt_user_${++seq}`;
  const p = await createProfile(
    { ...deps, providerUsername: async () => `asmt_${seq}` },
    {
      authSubject: s,
      idempotencyKey: `p-${seq}`,
      body: { role: 'student', birth_year: birthYear, profile_timezone: 'Europe/Kyiv' },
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
  return { subject: s, contextId: c.context.context_id };
}

let k = 0;
const key = () => `k-${++k}`;

async function start(u: { subject: string; contextId: string }) {
  const r = await startAssessment(deps, {
    authSubject: u.subject,
    contextId: u.contextId,
    idempotencyKey: key(),
    body: {},
  });
  if (!r.ok) throw new Error(r.code);
  return AssessmentSession.parse(r.body);
}

/** Відповідає правильно, поки `knows(index)`; повертає останній крок. */
async function play(
  u: { subject: string },
  s0: AssessmentSession,
  knows: (index: number) => boolean,
): Promise<AssessmentStep> {
  let s: AssessmentSession = s0;
  let last: AssessmentStep | null = null;
  const truth = async (token: string) =>
    (
      await pg.query<{ id: string }>(
        `SELECT snapshot->'state'->'current'->>'learningItemId' AS id FROM assessment_sessions
          WHERE assessment_session_id = $1 AND snapshot->>'question_token' = $2`,
        [s.assessment_session_id, token],
      )
    ).rows[0]!.id;
  while (s.state === 'active') {
    const q = s.question!;
    const right = await truth(q.question_token);
    const pick = knows(q.index) ? right : q.options.find((o) => o.option_id !== right)!.option_id;
    const r = await answerAssessment(deps, {
      authSubject: u.subject,
      sessionId: s.assessment_session_id,
      idempotencyKey: key(),
      body: {
        question_token: q.question_token,
        expected_state_version: s.state_version,
        selected_option_id: pick,
      },
    });
    if (!r.ok) throw new Error(r.code);
    last = AssessmentStep.parse(r.body);
    expect(last.answer.correct).toBe(knows(q.index));
    s = last;
  }
  return last!;
}

describe('gate (EC-ASMT-001)', () => {
  it('new context: next activity is assessment; LEARN block is refused until it is completed', async () => {
    const u = await student();
    const na = await getNextActivity(deps, { authSubject: u.subject, contextId: u.contextId });
    expect(na.ok && na.body.activity_type).toBe('assessment');
    const b = await createLearningBlock(deps, {
      authSubject: u.subject,
      contextId: u.contextId,
      idempotencyKey: key(),
      body: { expected_state_version: 1 },
    });
    expect(b).toMatchObject({
      ok: false,
      code: 'STATE_TRANSITION_NOT_ALLOWED',
      details: { next_activity: 'assessment' },
    });
  });
});

describe('full assessment (ТЗ §10.2, prototype v4)', () => {
  it('question shape: 4 options with text, no correct answer leaked', async () => {
    const u = await student();
    const s = await start(u);
    expect(s.state).toBe('active');
    expect(s.algorithm_version).toBe('entrance-assessment-v4.2');
    const q = s.question!;
    expect(q.index).toBe(1);
    expect(['EX-01', 'EX-02']).toContain(q.exercise_type);
    expect(q.options).toHaveLength(4);
    for (const o of q.options) expect(o.text).toBeTruthy();
    expect(JSON.stringify(s)).not.toMatch(/learningItemId|correct_option/);
  });

  it('commit: correct items → GREEN leaves, placement set, memory due next learning day; LEARN opens', async () => {
    const u = await student();
    const end = await play(u, await start(u), (i) => i <= 10 || i === 12);
    expect(end.state).toBe('completed');
    expect(end.question).toBeNull();
    const res = end.result!;
    expect(res.green_count).toBe(11);
    expect(res.green_items).toHaveLength(11);
    const rows = (
      await pg.query<{ current_state: string; mastery_scope: string; due: string }>(
        `SELECT s.current_state, s.mastery_scope, to_char(m.due_at AT TIME ZONE 'Europe/Kyiv', 'YYYY-MM-DD HH24:MI') AS due
           FROM student_word_states s JOIN memory_states m USING (context_id, learning_item_id) WHERE s.context_id = $1`,
        [u.contextId],
      )
    ).rows;
    expect(rows).toHaveLength(11);
    for (const r of rows)
      expect(r).toEqual({
        current_state: 'green',
        mastery_scope: 'written',
        due: '2026-11-17 00:00',
      });
    const ctx = (
      await pg.query<{ placement_difficulty: number }>(
        `SELECT placement_difficulty FROM learning_contexts WHERE context_id = $1`,
        [u.contextId],
      )
    ).rows[0]!;
    expect(ctx.placement_difficulty).toBe(res.placement_difficulty);
    const pr = await getContextProgress(deps, { authSubject: u.subject, contextId: u.contextId });
    expect(pr.ok && pr.body.leaves.green).toBe(11);
    const ev = (
      await pg.query<{ event_type: string }>(
        `SELECT event_type FROM domain_events WHERE context_id = $1 AND event_type LIKE 'ASSESSMENT_%' ORDER BY occurred_at, event_type`,
        [u.contextId],
      )
    ).rows.map((r) => r.event_type);
    expect(ev.sort()).toEqual(['ASSESSMENT_COMPLETED', 'ASSESSMENT_STARTED']);
    const na = await getNextActivity(deps, { authSubject: u.subject, contextId: u.contextId });
    expect(na.ok && na.body.activity_type).toBe('new_block');
    // Повторний контроль у тому ж контексті заборонений (ТЗ §10.1).
    const again = await startAssessment(deps, {
      authSubject: u.subject,
      contextId: u.contextId,
      idempotencyKey: key(),
      body: {},
    });
    expect(again).toMatchObject({ ok: false, code: 'STATE_TRANSITION_NOT_ALLOWED' });
  });

  it('words credited by the assessment are reviewed via PRACTICE on the next learning day before new words (D-46, ADR-0012)', async () => {
    now = T0;
    const u = await student();
    const end = await play(u, await start(u), (i) => i <= 10 || i === 12);
    expect(end.result!.green_count).toBe(11);
    const credited = new Set(end.result!.green_items.map((g) => g.learning_item_id));
    now = Date.UTC(2026, 10, 17, 6); // наступний learning day, 08:00 у Києві
    try {
      // D-46 (власник 27.11): «спершу повторення, потім нові» — зараховані слова прострочені, тож спершу PRACTICE.
      const na = await getNextActivity(deps, { authSubject: u.subject, contextId: u.contextId });
      expect(na.ok && na.body.activity_type).toBe('practice');
      const cp = await getCheckPlan(deps, { authSubject: u.subject, contextId: u.contextId });
      // «Перевірити» — повторення цих слів (нових слів у плані немає).
      expect(cp.ok && cp.body.new_item_ids).toEqual([]);
      expect(cp.ok && [...cp.body.review_item_ids].sort()).toEqual([...credited].sort());
      // Зараховані слова повторюють через PRACTICE (due наступного дня).
      for (const id of credited) {
        const rv = await startPractice(deps, {
          authSubject: u.subject,
          contextId: u.contextId,
          idempotencyKey: key(),
          body: { learning_item_id: id },
        });
        if (!rv.ok) throw new Error(rv.code);
        const q = rv.body.question;
        const v = (
          await pg.query<{ e: string }>(
            `SELECT english_form AS e FROM learning_item_versions WHERE learning_item_id = $1 AND content_status = 'published'`,
            [id],
          )
        ).rows[0]!.e;
        const r = await answerPracticeReview(deps, {
          authSubject: u.subject,
          reviewId: rv.body.practice_review_id,
          idempotencyKey: key(),
          body: {
            question_token: q.question_token,
            expected_state_version: rv.body.state_version,
            response_time_ms: 1200,
            ...(q.input !== 'choice' ? { typed_text: v } : { selected_option_id: id }),
          },
        });
        expect(r).toMatchObject({
          ok: true,
          body: { correctness: 'correct', word_state: 'green' },
        });
        now += 3_000;
      }
      const after = await getNextActivity(deps, { authSubject: u.subject, contextId: u.contextId });
      expect(after.ok && after.body.activity_type).toBe('new_block');
    } finally {
      now = T0;
    }
  });

  it('knows nothing: 3 errors → completed with 0 green, placement 1 (TV-10 per E-15)', async () => {
    const u = await student();
    const end = await play(u, await start(u), () => false);
    expect(end.result).toEqual({ placement_difficulty: 1, green_count: 0, green_items: [] });
    const n = (
      await pg.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM student_word_states WHERE context_id = $1`,
        [u.contextId],
      )
    ).rows[0]!.n;
    expect(n).toBe(0);
  });

  it('pre_reader: oral/visual questions (audio → 4 pictures), GREEN with mastery_scope=oral (TV-14)', async () => {
    const u = await student('pre_reader', 2021);
    const s = await start(u);
    const q = s.question!;
    expect(q.exercise_type).toBe('AUDIO-IMAGE');
    expect(q.prompt_text).toBeNull();
    expect(q.prompt_audio_url).toMatch(/^\/media\//);
    for (const o of q.options) {
      expect(o.text).toBeNull();
      expect(o.image_url).toMatch(/^\/media\//);
    }
    await play(u, s, (i) => i <= 2);
    const scopes = (
      await pg.query<{ mastery_scope: string }>(
        `SELECT DISTINCT mastery_scope FROM student_word_states WHERE context_id = $1`,
        [u.contextId],
      )
    ).rows;
    expect(scopes).toEqual([{ mastery_scope: 'oral' }]);
  });
});

describe('unfinished assessment writes nothing (ТЗ §10.3)', () => {
  it('abort: no word states, temporary answers deleted, new attempt starts from scratch (EC-ASMT-008)', async () => {
    const u = await student();
    const s = await start(u);
    const step = await answerAssessment(deps, {
      authSubject: u.subject,
      sessionId: s.assessment_session_id,
      idempotencyKey: key(),
      body: {
        question_token: s.question!.question_token,
        expected_state_version: 1,
        selected_option_id: s.question!.options[0]!.option_id,
      },
    });
    expect(step.ok).toBe(true);
    const a = await abortAssessment(deps, {
      authSubject: u.subject,
      sessionId: s.assessment_session_id,
      idempotencyKey: key(),
      body: { expected_state_version: 2, reason: 'page_reload' },
    });
    expect(a).toMatchObject({ ok: true, body: { state: 'aborted' } });
    const cnt = (
      await pg.query<{ w: number; a: number }>(
        `SELECT (SELECT count(*)::int FROM student_word_states WHERE context_id = $1) AS w,
              (SELECT count(*)::int FROM assessment_answers WHERE assessment_session_id = $2) AS a`,
        [u.contextId, s.assessment_session_id],
      )
    ).rows[0]!;
    expect(cnt).toEqual({ w: 0, a: 0 });
    const s2 = await start(u);
    expect(s2.question!.index).toBe(1);
  });

  it('second tab is blocked while the first is alive; stale session (>10 min) expires on next start (EC-ASMT-010)', async () => {
    const u = await student();
    const s = await start(u);
    const second = await startAssessment(deps, {
      authSubject: u.subject,
      contextId: u.contextId,
      idempotencyKey: key(),
      body: {},
    });
    expect(second).toMatchObject({ ok: false, code: 'ACTIVE_ASSESSMENT_EXISTS' });
    now += 11 * 60 * 1000;
    try {
      const late = await answerAssessment(deps, {
        authSubject: u.subject,
        sessionId: s.assessment_session_id,
        idempotencyKey: key(),
        body: {
          question_token: s.question!.question_token,
          expected_state_version: 1,
          selected_option_id: s.question!.options[0]!.option_id,
        },
      });
      expect(late).toMatchObject({ ok: false, code: 'ACTIVITY_EXPIRED' });
      const fresh = await start(u);
      expect(fresh.state).toBe('active');
    } finally {
      now = T0;
    }
  });
});

describe('command contract (ТЗ §20.15, INV)', () => {
  it('same Idempotency-Key + same body → same response; stale token / version → rejected', async () => {
    const u = await student();
    const s = await start(u);
    const body = {
      question_token: s.question!.question_token,
      expected_state_version: 1,
      selected_option_id: s.question!.options[1]!.option_id,
    };
    const kk = key();
    const r1 = await answerAssessment(deps, {
      authSubject: u.subject,
      sessionId: s.assessment_session_id,
      idempotencyKey: kk,
      body,
    });
    const r2 = await answerAssessment(deps, {
      authSubject: u.subject,
      sessionId: s.assessment_session_id,
      idempotencyKey: kk,
      body,
    });
    expect(r1.ok && r2.ok).toBe(true);
    if (!r1.ok || !r2.ok) return;
    expect(r2.replayed).toBe(true);
    expect(r2.body).toEqual(r1.body);
    // Той самий token з новим ключем: версія вже інша.
    const r3 = await answerAssessment(deps, {
      authSubject: u.subject,
      sessionId: s.assessment_session_id,
      idempotencyKey: key(),
      body,
    });
    expect(r3).toMatchObject({ ok: false, code: 'STATE_VERSION_CONFLICT' });
    const r4 = await answerAssessment(deps, {
      authSubject: u.subject,
      sessionId: s.assessment_session_id,
      idempotencyKey: key(),
      body: { ...body, expected_state_version: 2 },
    });
    expect(r4).toMatchObject({ ok: false, code: 'COMMAND_STALE_OR_EXPIRED' });
    const other = await student();
    const r5 = await answerAssessment(deps, {
      authSubject: other.subject,
      sessionId: s.assessment_session_id,
      idempotencyKey: key(),
      body,
    });
    expect(r5).toEqual({ ok: false, code: 'RESOURCE_NOT_FOUND' });
  });

  it('an option outside the question is a validation error', async () => {
    const u = await student();
    const s = await start(u);
    const r = await answerAssessment(deps, {
      authSubject: u.subject,
      sessionId: s.assessment_session_id,
      idempotencyKey: key(),
      body: {
        question_token: s.question!.question_token,
        expected_state_version: 1,
        selected_option_id: uuidv7(),
      },
    });
    expect(r).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' });
  });
});
