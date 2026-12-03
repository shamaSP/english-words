import type { SqlClient } from '../sql';

export interface LearningContextRow {
  context_id: string;
  context_type: 'self' | 'class';
  class_id: string | null;
  status: 'active' | 'archived' | 'consent_limited';
  literacy_mode: 'pre_reader' | 'emerging_reader' | 'independent_reader';
  placement_difficulty: number;
  opened_stage: number;
  state_version: string | number;
}

const COLS = `context_id, context_type, class_id, status, literacy_mode, placement_difficulty, opened_stage, state_version`;

export async function readSelfContext(
  sql: SqlClient,
  studentId: string,
): Promise<LearningContextRow | null> {
  const rows = await sql.query<LearningContextRow>(
    `SELECT ${COLS} FROM learning_contexts WHERE student_id = $1 AND context_type = 'self'`,
    [studentId],
  );
  return rows[0] ?? null;
}

export interface CreateSelfContextCommand {
  readonly contextId: string;
  readonly studentId: string;
  readonly literacyMode: LearningContextRow['literacy_mode'];
  readonly now: string;
  readonly contextEventId: string;
  readonly literacyEventId: string;
  /** Payload LITERACY_MODE_SET (Arch App G): mode, source + method/version/evidence (ТЗ §7.6.1). */
  readonly literacyPayload: unknown;
  readonly idempotency: {
    readonly actorSubject: string;
    readonly key: string;
    readonly routeFingerprint: string;
    readonly requestHash: string;
    readonly expiresAt: string;
    readonly responseBody: unknown;
  };
}

/**
 * Один атомарний оператор (ADR-0003): контекст → CONTEXT_CREATED → LITERACY_MODE_SET → last_active_context_id
 * (якщо ще не задано) → idempotency-запис. Partial UNIQUE `uq_student_self_context` гарантує один Self-контекст:
 * при конфлікті нічого не пишеться, викликач перечитує стан. Повертає `true`, якщо контекст створено.
 */
export async function insertSelfContext(
  sql: SqlClient,
  c: CreateSelfContextCommand,
): Promise<boolean> {
  const rows = await sql.query<{ created: number }>(
    `WITH x AS (
       INSERT INTO learning_contexts (context_id, student_id, context_type, literacy_mode, created_at, updated_at)
       VALUES ($1, $2, 'self', $3, $4, $4)
       ON CONFLICT DO NOTHING
       RETURNING context_id),
     e1 AS (
       INSERT INTO domain_events (event_id, event_type, schema_version, occurred_at, actor_kind, actor_user_id, context_id,
         idempotency_key, aggregate_type, aggregate_id, state_version_after, payload)
       SELECT $5, 'CONTEXT_CREATED', 1, $4, 'user', $2, context_id, $8, 'learning_context', context_id, 1,
         jsonb_build_object('context_id', context_id, 'student_id', $2::uuid, 'context_type', 'self')
       FROM x RETURNING 1),
     e2 AS (
       INSERT INTO domain_events (event_id, event_type, schema_version, occurred_at, actor_kind, actor_user_id, context_id,
         idempotency_key, aggregate_type, aggregate_id, state_version_after, payload)
       SELECT $6, 'LITERACY_MODE_SET', 1, $4, 'user', $2, context_id, $8, 'learning_context', context_id, 1, $7::jsonb
       FROM x RETURNING 1),
     u AS (
       UPDATE user_profiles SET last_active_context_id = x.context_id, state_version = state_version + 1, updated_at = $4
       FROM x WHERE user_id = $2 AND last_active_context_id IS NULL
       RETURNING 1),
     i AS (
       INSERT INTO idempotency_records (actor_subject, idempotency_key, route_fingerprint, request_hash, response_status,
         response_body, created_at, expires_at)
       SELECT $9, $8, $10, $11, 201, $12::jsonb, $4, $13 FROM x
       ON CONFLICT (actor_subject, idempotency_key) DO UPDATE SET route_fingerprint = EXCLUDED.route_fingerprint,
         request_hash = EXCLUDED.request_hash, response_status = EXCLUDED.response_status,
         response_body = EXCLUDED.response_body, created_at = EXCLUDED.created_at, expires_at = EXCLUDED.expires_at
         WHERE idempotency_records.expires_at <= $4::timestamptz
       RETURNING 1)
     SELECT (SELECT count(*) FROM x)::int AS created`,
    [
      c.contextId,
      c.studentId,
      c.literacyMode,
      c.now,
      c.contextEventId,
      c.literacyEventId,
      JSON.stringify(c.literacyPayload),
      c.idempotency.key,
      c.idempotency.actorSubject,
      c.idempotency.routeFingerprint,
      c.idempotency.requestHash,
      JSON.stringify(c.idempotency.responseBody),
      c.idempotency.expiresAt,
    ],
  );
  return Number(rows[0]?.created ?? 0) === 1;
}
