import {
  type FsrsSnapshot,
  type MemoryState,
  type WordProgress,
  type WordState,
  FSRS6_BASELINE,
  applyWordEvent,
  reviewMemory,
} from '@ew/domain';
import type { NeonQueryFunction } from '@neondatabase/serverless';
import type { AnswerPracticeCommand, AnswerPracticeResult } from './answer-practice';
import { pgCode } from './db';

type Sql = NeonQueryFunction<false, false>;
const ms = (v: string | Date | null) => (v == null ? null : new Date(v).getTime());

/**
 * Той самий командний контракт, що й answerPractice, але через Neon HTTP: 2 звернення до БД.
 *  1) читання стану (без блокувань);
 *  2) ОДИН SQL-оператор із ланцюжком data-modifying CTE: оновлення StudentWordState з умовою
 *     `state_version = expected` (оптимістичне блокування) → PracticeReview → MemoryState → AnswerEvent →
 *     domain event → outbox. Кожен наступний крок виконується лише якщо попередній щось змінив; оператор
 *     атомарний (одна неявна транзакція); guard відкочує його, якщо ланцюжок обірвався після першого UPDATE.
 *     Конкурентний запис чекає row lock і після повторної перевірки WHERE отримує 0 рядків.
 * Дублікат token відхиляє UNIQUE(question_token) — весь оператор відкочується.
 */
export async function answerPracticeHttp(
  sql: Sql,
  c: AnswerPracticeCommand,
): Promise<AnswerPracticeResult> {
  const rows = (await sql.query(
    `SELECT w.current_state, w.state_version::int AS state_version, w.correct_count, w.error_count, w.fall_count, w.learned_at,
            m.fsrs_state, m.due_at, m.last_review_at, m.scheduler_version, m.parameter_set_version,
            pr.state AS review_state,
            EXISTS (SELECT 1 FROM answer_events WHERE question_token = $4) AS token_used
     FROM student_word_states w
     JOIN memory_states m USING (context_id, learning_item_id)
     JOIN practice_reviews pr ON pr.practice_review_id = $3 AND pr.context_id = w.context_id
     WHERE w.context_id = $1 AND w.learning_item_id = $2`,
    [c.contextId, c.itemId, c.reviewId, c.questionToken],
  )) as Array<Record<string, unknown>>;
  const r = rows[0];
  if (!r) return { kind: 'not_active' };
  if (r.token_used) return { kind: 'duplicate' };
  if (r.review_state !== 'active') return { kind: 'not_active' };
  const currentVersion = Number(r.state_version);
  if (currentVersion !== c.expectedStateVersion)
    return { kind: 'conflict', currentStateVersion: currentVersion };

  const progress: WordProgress = {
    state: r.current_state as WordState,
    weakChannels: [],
    correctCount: Number(r.correct_count),
    errorCount: Number(r.error_count),
    fallCount: Number(r.fall_count),
    learnedAt: ms(r.learned_at as string | null),
    suspectAt: null,
  };
  const t = applyWordEvent(progress, { type: 'PRACTICE_ANSWER', answer: c.answer, at: c.now });
  if (!t.ok || !t.grade)
    throw new Error(`domain rejected transition: ${t.ok ? 'no grade' : t.error}`);
  const memory: MemoryState = {
    fsrs: (typeof r.fsrs_state === 'string'
      ? JSON.parse(r.fsrs_state)
      : r.fsrs_state) as FsrsSnapshot,
    dueAt: ms(r.due_at as string)!,
    lastReviewAt: ms(r.last_review_at as string | null),
    schedulerVersion: String(r.scheduler_version),
    parameterSetVersion: String(r.parameter_set_version),
  };
  const next = reviewMemory(memory, t.grade, c.now, FSRS6_BASELINE);
  const ts = new Date(c.now).toISOString();
  const eventId = crypto.randomUUID();

  try {
    const out = (await sql.query(
      `WITH w AS (
         UPDATE student_word_states SET current_state = $5, correct_count = $6, error_count = $7, fall_count = $8,
           last_seen = $9, state_version = state_version + 1
         WHERE context_id = $1 AND learning_item_id = $2 AND state_version = $10
         RETURNING state_version),
       r AS (
         UPDATE practice_reviews SET state = 'completed', completed_at = $9, state_version = state_version + 1
         WHERE practice_review_id = $3 AND state = 'active' AND EXISTS (SELECT 1 FROM w)
         RETURNING 1),
       m AS (
         UPDATE memory_states SET fsrs_state = $11, difficulty = $12, stability = $13, due_at = $14, last_review_at = $9,
           state_version = state_version + 1
         WHERE context_id = $1 AND learning_item_id = $2 AND EXISTS (SELECT 1 FROM r)
         RETURNING 1),
       a AS (
         INSERT INTO answer_events (answer_event_id, context_id, learning_item_id, content_version_id, practice_review_id,
           source_kind, question_token, exercise_type, correctness, timer_mode, scheduler_version, parameter_set_version, created_at)
         SELECT $15, $1, $2, $16, $3, 'practice', $4, 'spike_a', $17, 'untimed', $18, $19, $9 WHERE EXISTS (SELECT 1 FROM m)
         RETURNING 1),
       e AS (
         INSERT INTO domain_events (event_id, event_type, schema_version, occurred_at, actor_kind, actor_user_id, context_id,
           aggregate_type, state_version_before, state_version_after, payload)
         SELECT $20, 'PRACTICE_ANSWERED', 1, $9, 'user', $21, $1, 'student_word_state', $10, $10 + 1, $22 WHERE EXISTS (SELECT 1 FROM a)
         RETURNING event_id),
       o AS (
         INSERT INTO outbox_jobs (job_id, job_type, dedupe_key, status, payload, scheduled_at, created_at, updated_at)
         SELECT $23, 'projection.practice_answered', 'answer:' || $4, 'pending', jsonb_build_object('event_id', e.event_id), $9, $9, $9
         FROM e
         RETURNING 1)
       SELECT (SELECT count(*) FROM w)::int AS w, (SELECT count(*) FROM o)::int AS o,
              -- Захист атомарності: якщо StudentWordState оновлено, а ланцюжок не дійшов до outbox,
              -- ділення на нуль під час виконання відкочує ВЕСЬ оператор (без часткових записів).
              CASE WHEN (SELECT count(*) FROM w) = 1 THEN 1 / (SELECT count(*) FROM o)::int END AS guard
              ${c.failAfterWrites ? ', 1 / ((SELECT count(*) FROM o)::int - 1) AS injected_failure' : ''}`,
      [
        c.contextId,
        c.itemId,
        c.reviewId,
        c.questionToken,
        t.next.state,
        t.next.correctCount,
        t.next.errorCount,
        t.next.fallCount,
        ts,
        currentVersion,
        JSON.stringify(next.fsrs),
        next.fsrs.difficulty,
        next.fsrs.stability,
        new Date(next.dueAt).toISOString(),
        crypto.randomUUID(),
        c.contentVersionId,
        c.answer.outcome,
        next.schedulerVersion,
        next.parameterSetVersion,
        eventId,
        c.userId,
        JSON.stringify({
          learning_item_id: c.itemId,
          grade: t.grade,
          from: r.current_state,
          to: t.next.state,
        }),
        crypto.randomUUID(),
      ],
    )) as Array<{ w: number; o: number }>;
    if (out[0].w === 1) {
      return {
        kind: 'committed',
        wordState: t.next.state,
        stateVersion: currentVersion + 1,
        dueAt: new Date(next.dueAt).toISOString(),
      };
    }
    // Нічого не записано: між читанням і записом хтось змінив версію стану.
    return { kind: 'conflict', currentStateVersion: currentVersion + 1 };
  } catch (e) {
    if (pgCode(e) === '23505') return { kind: 'duplicate' };
    // guard спрацював (ланцюжок обірвався, напр. PracticeReview уже не active) — нічого не записано.
    if (pgCode(e) === '22012' && !c.failAfterWrites) return { kind: 'not_active' };
    throw e;
  }
}
