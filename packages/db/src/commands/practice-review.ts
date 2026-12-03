import type { SqlClient } from '../sql';
import type { IdempotencyWrite } from './assessment';

/**
 * Репозиторій видачі PRACTICE review (ТЗ v1.2 §9.8–9.9, §20.12; Arch v1.4 F.1 startPracticeReview, App E
 * `practice_reviews`; ADR-0003; ADR-0012). Відповідь пише `practice-answer.ts` (commitPracticeAnswer).
 */

/** Слово контексту з даними для вибору й перевірки review. */
export interface PracticeWordRow {
  learning_item_id: string;
  current_state: string;
  state_version: string | number;
  correct_count: string | number;
  error_count: string | number;
  due_at: string | Date | null;
  /** Скільки інших item отримали формальну відповідь після останньої помилки цього слова (ТЗ §9.8, EC-WORD-002). */
  other_items_since_error: string | number;
}

const OTHER_SINCE_ERROR = `(SELECT count(DISTINCT a.learning_item_id) FROM answer_events a
          WHERE a.context_id = w.context_id AND a.learning_item_id <> w.learning_item_id
            AND w.last_error IS NOT NULL AND a.created_at > w.last_error)`;

export async function readPracticeWord(
  sql: SqlClient,
  contextId: string,
  itemId: string,
): Promise<PracticeWordRow | null> {
  const rows = await sql.query<PracticeWordRow>(
    `SELECT w.learning_item_id, w.current_state, w.state_version, w.correct_count, w.error_count, m.due_at,
            ${OTHER_SINCE_ERROR} AS other_items_since_error
       FROM student_word_states w
       LEFT JOIN memory_states m ON m.context_id = w.context_id AND m.learning_item_id = w.learning_item_id
      WHERE w.context_id = $1 AND w.learning_item_id = $2`,
    [contextId, itemId],
  );
  return rows[0] ?? null;
}

/** SUSPECT-слова контексту з лічильником «інших item після помилки» — для черги scheduler'а (§20.8 крок 3). */
export async function readSuspectProgress(
  sql: SqlClient,
  contextId: string,
): Promise<{ learning_item_id: string; other_items_since_error: number }[]> {
  const rows = await sql.query<{
    learning_item_id: string;
    other_items_since_error: string | number;
  }>(
    `SELECT w.learning_item_id, ${OTHER_SINCE_ERROR} AS other_items_since_error
       FROM student_word_states w WHERE w.context_id = $1 AND w.current_state = 'suspect'`,
    [contextId],
  );
  return rows.map((r) => ({
    learning_item_id: r.learning_item_id,
    other_items_since_error: Number(r.other_items_since_error),
  }));
}

export interface PracticeReviewRow {
  practice_review_id: string;
  context_id: string;
  learning_item_id: string;
  content_version_id: string;
  review_kind: 'due_review' | 'suspect_confirmation' | 'yellow_check';
  state: 'active' | 'completed' | 'expired' | 'cancelled';
  activity_snapshot: unknown;
  started_at: string | Date;
  expires_at: string | Date;
}

const REVIEW_SELECT = `SELECT r.practice_review_id, r.context_id, r.learning_item_id, r.content_version_id, r.review_kind,
         r.state, r.activity_snapshot, r.started_at, r.expires_at FROM practice_reviews r`;

/** Активний review контексту (UNIQUE: один active на контекст — App E `uq_context_active_practice_review`). */
export async function readActivePracticeReview(
  sql: SqlClient,
  contextId: string,
): Promise<PracticeReviewRow | null> {
  const rows = await sql.query<PracticeReviewRow>(
    `${REVIEW_SELECT} WHERE r.context_id = $1 AND r.state = 'active'`,
    [contextId],
  );
  return rows[0] ?? null;
}

/** Review, що належить актору (чужий — як відсутній, Arch F.3 RESOURCE_NOT_FOUND). */
export async function readOwnedPracticeReview(
  sql: SqlClient,
  authSubject: string,
  reviewId: string,
): Promise<PracticeReviewRow | null> {
  const rows = await sql.query<PracticeReviewRow>(
    `${REVIEW_SELECT}
       JOIN learning_contexts c ON c.context_id = r.context_id
       JOIN user_profiles p ON p.user_id = c.student_id
      WHERE r.practice_review_id = $1 AND p.auth_subject = $2 AND p.deleted_at IS NULL`,
    [reviewId, authSubject],
  );
  return rows[0] ?? null;
}

export interface StartPracticeCommit {
  readonly reviewId: string;
  readonly contextId: string;
  readonly studentId: string;
  readonly learningItemId: string;
  readonly contentVersionId: string;
  readonly reviewKind: PracticeReviewRow['review_kind'];
  readonly snapshot: unknown;
  readonly now: string;
  readonly expiresAt: string;
  /** Активний review, який замінюємо (прострочений або для іншого слова); null — немає. */
  readonly replaceReviewId: string | null;
  readonly eventId: string;
  readonly eventPayload: unknown;
  readonly idempotency: IdempotencyWrite;
}

const IDEM_UPSERT = `ON CONFLICT (actor_subject, idempotency_key) DO UPDATE SET route_fingerprint = EXCLUDED.route_fingerprint,
         request_hash = EXCLUDED.request_hash, response_status = EXCLUDED.response_status,
         response_body = EXCLUDED.response_body, created_at = EXCLUDED.created_at, expires_at = EXCLUDED.expires_at
         WHERE idempotency_records.expires_at <= EXCLUDED.created_at`;

/**
 * Один атомарний оператор (ADR-0003): попередній активний review → expired, новий review (snapshot питання),
 * подія PRACTICE_REVIEW_STARTED, idempotency-запис. Обрив ланцюжка (ключ уже чинний) → ділення на нуль відкочує все.
 */
export async function insertPracticeReview(sql: SqlClient, c: StartPracticeCommit): Promise<void> {
  await sql.query(
    `WITH x AS (
       UPDATE practice_reviews SET state = 'expired', completed_at = $8, state_version = state_version + 1
        WHERE practice_review_id = $10 AND state = 'active'
       RETURNING 1),
     r AS (
       INSERT INTO practice_reviews (practice_review_id, context_id, learning_item_id, content_version_id, review_kind,
         state, activity_snapshot, started_at, expires_at)
       SELECT $1, $2, $4, $5, $6, 'active', $7::jsonb, $8, $9
        WHERE (SELECT count(*) FROM x) = (CASE WHEN $10::uuid IS NULL THEN 0 ELSE 1 END)
       RETURNING practice_review_id),
     e AS (
       INSERT INTO domain_events (event_id, event_type, schema_version, occurred_at, actor_kind, actor_user_id, context_id,
         idempotency_key, aggregate_type, aggregate_id, content_version_id, state_version_after, payload)
       SELECT $11, 'PRACTICE_REVIEW_STARTED', 1, $8, 'user', $3, $2, $13, 'practice_review', practice_review_id, $5, 1,
              $12::jsonb
         FROM r RETURNING 1),
     i AS (
       INSERT INTO idempotency_records (actor_subject, idempotency_key, route_fingerprint, request_hash, response_status,
         response_body, created_at, expires_at)
       SELECT $14, $13, $15, $16, $17, $18::jsonb, $8, $19 FROM e
       ${IDEM_UPSERT}
       RETURNING 1)
     SELECT 1 / (SELECT count(*) FROM i)::int AS done`,
    [
      c.reviewId,
      c.contextId,
      c.studentId,
      c.learningItemId,
      c.contentVersionId,
      c.reviewKind,
      JSON.stringify(c.snapshot),
      c.now,
      c.expiresAt,
      c.replaceReviewId,
      c.eventId,
      JSON.stringify(c.eventPayload),
      c.idempotency.key,
      c.idempotency.actorSubject,
      c.idempotency.routeFingerprint,
      c.idempotency.requestHash,
      c.idempotency.responseStatus,
      JSON.stringify(c.idempotency.responseBody),
      c.idempotency.expiresAt,
    ],
  );
}

/** Lazy-expire (ТЗ §20.19): прострочений активний review закривається без доменного ефекту. */
export async function expirePracticeReview(
  sql: SqlClient,
  reviewId: string,
  now: string,
): Promise<void> {
  await sql.query(
    `UPDATE practice_reviews SET state = 'expired', completed_at = $2, state_version = state_version + 1
      WHERE practice_review_id = $1 AND state = 'active'`,
    [reviewId, now],
  );
}
