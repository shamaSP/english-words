import type { SqlClient } from '../sql';

/**
 * Репозиторій формальної PRACTICE-відповіді (ADR-0003; доведено Spike A на Neon).
 * Лише SQL — без доменних рішень: їх ухвалює application/domain між read і commit.
 */

export interface PracticeAnswerKey {
  actorUserId: string;
  contextId: string;
  practiceReviewId: string;
  questionToken: string;
  now: string; // ISO, server time
}

export interface PracticeAnswerState {
  learning_item_id: string;
  content_version_id: string;
  review_state: string;
  review_expired: boolean;
  current_state: string;
  state_version: number;
  correct_count: number;
  error_count: number;
  fall_count: number;
  learned_at: string | Date | null;
  fsrs_state: unknown;
  due_at: string | Date;
  last_review_at: string | Date | null;
  scheduler_version: string;
  parameter_set_version: string;
  token_used: boolean;
  /** Інші item з формальною відповіддю після останньої помилки (SUSPECT confirmation, ТЗ §9.8, EC-WORD-002). */
  other_items_since_error: number;
}

/**
 * Одне читання: стан слова, MemoryState, PracticeReview і чи використано token.
 * Контекст має належати актору (ТЗ v1.2 §13: context owner); інакше — порожньо (RESOURCE_NOT_FOUND без розкриття).
 */
export async function readPracticeAnswerState(
  sql: SqlClient,
  k: PracticeAnswerKey,
): Promise<PracticeAnswerState | null> {
  const rows = await sql.query<PracticeAnswerState>(
    `SELECT pr.learning_item_id, pr.content_version_id, pr.state AS review_state, pr.expires_at <= $5::timestamptz AS review_expired,
            w.current_state, w.state_version::int AS state_version, w.correct_count, w.error_count, w.fall_count, w.learned_at,
            m.fsrs_state, m.due_at, m.last_review_at, m.scheduler_version, m.parameter_set_version,
            EXISTS (SELECT 1 FROM answer_events WHERE question_token = $4) AS token_used,
            (SELECT count(DISTINCT a.learning_item_id)::int FROM answer_events a
              WHERE a.context_id = w.context_id AND a.learning_item_id <> w.learning_item_id
                AND w.last_error IS NOT NULL AND a.created_at > w.last_error) AS other_items_since_error
     FROM practice_reviews pr
     JOIN learning_contexts lc ON lc.context_id = pr.context_id AND lc.student_id = $1
     JOIN student_word_states w ON w.context_id = pr.context_id AND w.learning_item_id = pr.learning_item_id
     JOIN memory_states m ON m.context_id = pr.context_id AND m.learning_item_id = pr.learning_item_id
     WHERE pr.practice_review_id = $3 AND pr.context_id = $2`,
    [k.actorUserId, k.contextId, k.practiceReviewId, k.questionToken, k.now],
  );
  return rows[0] ?? null;
}

export interface PracticeAnswerCommit extends PracticeAnswerKey {
  learningItemId: string;
  contentVersionId: string;
  expectedStateVersion: number;
  next: { state: string; correctCount: number; errorCount: number; fallCount: number };
  memory: {
    fsrsState: unknown;
    difficulty: number;
    stability: number;
    dueAt: string;
    schedulerVersion: string;
    parameterSetVersion: string;
  };
  correctness: 'correct' | 'incorrect' | 'soft_error' | 'timeout';
  timerMode: 'adaptive' | 'extended_x2' | 'untimed';
  responseTimeMs: number | null;
  exerciseType: string;
  /** answer_events.source_kind: `practice` або `confirmation` (SUSPECT, ТЗ §9.8). */
  sourceKind?: 'practice' | 'confirmation';
  evidenceChannel?: string | null;
  rawAnswer?: unknown;
  normalizedAnswer?: unknown;
  validatorVersion?: number | null;
  eventPayload: Record<string, unknown>;
  ids: { answerEventId: string; eventId: string; outboxJobId: string };
  idempotency: {
    actorSubject: string;
    key: string;
    routeFingerprint: string;
    requestHash: string;
    responseStatus: number;
    responseBody: Record<string, unknown>;
    expiresAt: string;
  };
}

/**
 * ОДИН атомарний оператор (ланцюжок data-modifying CTE):
 * StudentWordState (умова state_version = expected) → PracticeReview (лише active і не прострочений) → MemoryState →
 * AnswerEvent → domain event → outbox → idempotency record. Кожен крок — лише якщо попередній змінив рядок.
 * guard: якщо StudentWordState оновлено, а ланцюжок не дійшов до кінця, ділення на нуль відкочує ВЕСЬ оператор.
 * UNIQUE(question_token) і PK(idempotency_records) — остання лінія захисту від дублів (TV-19, TV-26).
 * Повертає applied=true, якщо записано; false — версія змінилась між читанням і записом (конфлікт).
 * Помилка SQLSTATE 22012 (guard) — ланцюжок обірвався (review уже не active / чинний idempotency-запис): нічого не записано.
 */
export async function commitPracticeAnswer(
  sql: SqlClient,
  c: PracticeAnswerCommit,
): Promise<{ applied: boolean }> {
  const rows = await sql.query<{ w: number; done: number }>(
    `WITH w AS (
       UPDATE student_word_states SET current_state = $6, correct_count = $7, error_count = $8, fall_count = $9,
         last_seen = $5,
         -- D-54: забуте слово повертається до невивчених — у чергу невгаданих з цього моменту.
         queue_entered_at = CASE WHEN $6 = 'learning' AND current_state <> 'learning' THEN $5::timestamptz
                                 ELSE queue_entered_at END,
         last_correct = CASE WHEN $10 IN ('correct', 'soft_error') THEN $5::timestamptz ELSE last_correct END,
         last_error = CASE WHEN $10 IN ('incorrect', 'timeout') THEN $5::timestamptz ELSE last_error END,
         state_version = state_version + 1
       WHERE context_id = $2 AND learning_item_id = $11 AND state_version = $12
       RETURNING 1),
     r AS (
       UPDATE practice_reviews SET state = 'completed', completed_at = $5, state_version = state_version + 1
       WHERE practice_review_id = $3 AND state = 'active' AND expires_at > $5::timestamptz AND EXISTS (SELECT 1 FROM w)
       RETURNING 1),
     m AS (
       UPDATE memory_states SET fsrs_state = $13, difficulty = $14, stability = $15, due_at = $16, last_review_at = $5,
         scheduler_version = $17, parameter_set_version = $18, state_version = state_version + 1
       WHERE context_id = $2 AND learning_item_id = $11 AND EXISTS (SELECT 1 FROM r)
       RETURNING 1),
     a AS (
       INSERT INTO answer_events (answer_event_id, context_id, learning_item_id, content_version_id, practice_review_id,
         source_kind, question_token, exercise_type, correctness, timer_mode, response_time_ms,
         scheduler_version, parameter_set_version, created_at, evidence_channel, raw_answer, normalized_answer,
         validator_version)
       SELECT $19, $2, $11, $20, $3, $34, $4, $21, $10, $22, $23, $17, $18, $5, $35, $36::jsonb, $37::jsonb, $38
        WHERE EXISTS (SELECT 1 FROM m)
       RETURNING 1),
     e AS (
       INSERT INTO domain_events (event_id, event_type, schema_version, occurred_at, actor_kind, actor_user_id, context_id,
         idempotency_key, aggregate_type, content_version_id, state_version_before, state_version_after, payload)
       SELECT $24, 'PRACTICE_ANSWERED', 1, $5, 'user', $1, $2, $25, 'student_word_state', $20, $12, $12 + 1, $26
       WHERE EXISTS (SELECT 1 FROM a)
       RETURNING event_id),
     o AS (
       INSERT INTO outbox_jobs (job_id, job_type, dedupe_key, status, payload, scheduled_at, created_at, updated_at)
       SELECT $27, 'projection.practice_answered', 'answer:' || $4, 'pending', jsonb_build_object('event_id', e.event_id), $5, $5, $5
       FROM e
       RETURNING 1),
     i AS (
       INSERT INTO idempotency_records (actor_subject, idempotency_key, route_fingerprint, request_hash, response_status,
         response_body, created_at, expires_at)
       SELECT $28, $25, $29, $30, $31, $32, $5, $33 WHERE EXISTS (SELECT 1 FROM o)
       -- Прострочений запис з тим самим ключем перезаписується; чинний — ні: тоді i порожній і guard відкочує все.
       ON CONFLICT (actor_subject, idempotency_key) DO UPDATE SET route_fingerprint = EXCLUDED.route_fingerprint,
         request_hash = EXCLUDED.request_hash, response_status = EXCLUDED.response_status,
         response_body = EXCLUDED.response_body, created_at = EXCLUDED.created_at, expires_at = EXCLUDED.expires_at
         WHERE idempotency_records.expires_at <= $5::timestamptz
       RETURNING 1)
     SELECT (SELECT count(*) FROM w)::int AS w,
            CASE WHEN (SELECT count(*) FROM w) = 1 THEN 1 / (SELECT count(*) FROM i)::int END AS done`,
    [
      c.actorUserId,
      c.contextId,
      c.practiceReviewId,
      c.questionToken,
      c.now,
      c.next.state,
      c.next.correctCount,
      c.next.errorCount,
      c.next.fallCount,
      c.correctness,
      c.learningItemId,
      c.expectedStateVersion,
      JSON.stringify(c.memory.fsrsState),
      c.memory.difficulty,
      c.memory.stability,
      c.memory.dueAt,
      c.memory.schedulerVersion,
      c.memory.parameterSetVersion,
      c.ids.answerEventId,
      c.contentVersionId,
      c.exerciseType,
      c.timerMode,
      c.responseTimeMs,
      c.ids.eventId,
      c.idempotency.key,
      JSON.stringify(c.eventPayload),
      c.ids.outboxJobId,
      c.idempotency.actorSubject,
      c.idempotency.routeFingerprint,
      c.idempotency.requestHash,
      c.idempotency.responseStatus,
      JSON.stringify(c.idempotency.responseBody),
      c.idempotency.expiresAt,
      c.sourceKind ?? 'practice',
      c.evidenceChannel ?? null,
      c.rawAnswer === undefined ? null : JSON.stringify(c.rawAnswer),
      c.normalizedAnswer === undefined ? null : JSON.stringify(c.normalizedAnswer),
      c.validatorVersion ?? null,
    ],
  );
  return { applied: rows[0].w === 1 };
}

export interface IdempotencyRecord {
  route_fingerprint: string;
  request_hash: string;
  response_status: number;
  response_body: unknown;
}

/** Чинний (не прострочений) idempotency-запис актора (ТЗ v1.2 §20.15: 7 днів). */
export async function readIdempotency(
  sql: SqlClient,
  actorSubject: string,
  key: string,
  now: string,
): Promise<IdempotencyRecord | null> {
  const rows = await sql.query<IdempotencyRecord>(
    `SELECT route_fingerprint, request_hash, response_status, response_body FROM idempotency_records
     WHERE actor_subject = $1 AND idempotency_key = $2 AND expires_at > $3::timestamptz`,
    [actorSubject, key, now],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    ...r,
    response_body:
      typeof r.response_body === 'string' ? JSON.parse(r.response_body) : r.response_body,
  };
}
