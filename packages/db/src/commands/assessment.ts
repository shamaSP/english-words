import { contextWordFilterSql, ITEM_MEDIA_SQL, type BlockMedia } from '../queries/learning';
import type { SqlClient } from '../sql';

/**
 * Репозиторій вхідного контролю (ТЗ v1.2 §10, Arch v1.4 App E `assessment_sessions` / `assessment_answers`,
 * ADR-0003: одна команда = один атомарний оператор, ADR-0010). Лише SQL — рішення ухвалює домен (`assessment.ts`).
 */

export interface AssessmentContextRow {
  context_id: string;
  student_id: string;
  status: string;
  literacy_mode: 'pre_reader' | 'emerging_reader' | 'independent_reader';
  opened_stage: number;
  state_version: string | number;
  birth_year: number | null;
  profile_timezone: string;
  /** Рік серверного годинника в profile_timezone (вік — ТЗ §3.1: зберігаємо лише рік народження). */
  current_year: number;
  /** Початок наступного learning day у profile_timezone — consolidation review (ТЗ §9.9, §10.2 п. 9). */
  next_learning_day_at: string | Date;
  completed: boolean;
  active_session_id: string | null;
  active_heartbeat_at: string | Date | null;
}

/** Контекст належить актору; разом — стан контролю. `null` → RESOURCE_NOT_FOUND без розкриття існування. */
export async function readAssessmentContext(
  sql: SqlClient,
  authSubject: string,
  contextId: string,
  now: string,
): Promise<AssessmentContextRow | null> {
  const rows = await sql.query<AssessmentContextRow>(
    `SELECT c.context_id, c.student_id, c.status, c.literacy_mode, c.opened_stage, c.state_version, p.birth_year,
            p.profile_timezone,
            extract(year FROM ($3::timestamptz AT TIME ZONE p.profile_timezone))::int AS current_year,
            ((($3::timestamptz AT TIME ZONE p.profile_timezone)::date + 1)::timestamp AT TIME ZONE p.profile_timezone)
              AS next_learning_day_at,
            EXISTS (SELECT 1 FROM assessment_sessions s WHERE s.context_id = c.context_id AND s.state = 'completed')
              AS completed,
            a.assessment_session_id AS active_session_id, a.heartbeat_at AS active_heartbeat_at
       FROM learning_contexts c
       JOIN user_profiles p ON p.user_id = c.student_id
       LEFT JOIN assessment_sessions a ON a.context_id = c.context_id AND a.state = 'active'
      WHERE c.context_id = $1 AND p.auth_subject = $2
        AND p.deleted_at IS NULL AND p.anonymized_at IS NULL AND p.account_status = 'active'`,
    [contextId, authSubject, now],
  );
  return rows[0] ?? null;
}

/** Чи завершено вхідний контроль у контексті (EC-ASMT-001: інакше словниковий прогрес закритий). */
export async function readAssessmentCompleted(sql: SqlClient, contextId: string): Promise<boolean> {
  const rows = await sql.query<{ done: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM assessment_sessions WHERE context_id = $1 AND state = 'completed') AS done`,
    [contextId],
  );
  return Boolean(rows[0]?.done);
}

export interface AssessmentPoolRow {
  learning_item_id: string;
  content_version_id: string;
  english_form: string;
  ukrainian_meaning: string;
  difficulty_level: number;
  cefr_level: string | null;
  semantic_group: string | null;
  part_of_speech: string | null;
  media: BlockMedia;
}

/**
 * Candidate pool (ТЗ §10.2 п. 1): Published, `assessment_eligible`, `single_word` з `sense_id` (C-09), Stage не вище
 * відкритого; без item, що вже мають стан у цьому контексті (assessment не переписує навчальну історію).
 * pre_reader — лише з піктограмою й англійською озвучкою (oral/visual варіант, ТЗ §9.11).
 *
 * ADR-0010 §4 (v4.2): зі словника на 1 600+ слів сесія бере детерміновану вибірку — до `perLevel` слів кожного
 * `difficulty_level`, порядок за md5(seed ‖ id). Так snapshot сесії лишається ~300 слів (ліміт CPU Worker'а), а рідкі
 * рівні 3–4 потрапляють цілком. `perLevel = null` — увесь пул.
 */
const POOL_BASE = `
         FROM learning_item_versions v
         JOIN learning_items i ON i.learning_item_id = v.learning_item_id AND i.active
         JOIN senses se ON se.sense_id = i.sense_id
        WHERE v.content_status = 'published' AND v.assessment_eligible AND i.item_type = 'single_word'
          AND v.learning_stage_required <= $2
          AND ${contextWordFilterSql('$1::uuid')}
          AND NOT EXISTS (SELECT 1 FROM student_word_states s WHERE s.context_id = $1 AND s.learning_item_id = i.learning_item_id)
          AND ($3 <> 'pre_reader' OR (
                EXISTS (SELECT 1 FROM learning_item_version_assets la
                         WHERE la.content_version_id = v.content_version_id AND la.role = 'image_primary')
            AND EXISTS (SELECT 1 FROM learning_item_version_assets la JOIN content_assets ca ON ca.asset_id = la.asset_id
                         WHERE la.content_version_id = v.content_version_id AND la.role = 'audio' AND ca.locale = 'en-GB')))`;

export async function readAssessmentPool(
  sql: SqlClient,
  contextId: string,
  openedStage: number,
  literacyMode: AssessmentContextRow['literacy_mode'],
  sample: { readonly seed: string; readonly perLevel: number | null } = {
    seed: '',
    perLevel: null,
  },
): Promise<AssessmentPoolRow[]> {
  return sql.query<AssessmentPoolRow>(
    `WITH r AS (
       SELECT v.content_version_id, i.learning_item_id,
              row_number() OVER (PARTITION BY v.difficulty_level ORDER BY md5($4 || i.learning_item_id::text)) AS rn
       ${POOL_BASE})
     SELECT i.learning_item_id, v.content_version_id, v.english_form, v.ukrainian_meaning, v.difficulty_level,
            v.cefr_level, g.code AS semantic_group, se.part_of_speech, ${ITEM_MEDIA_SQL} AS media
       FROM r
       JOIN learning_item_versions v ON v.content_version_id = r.content_version_id
       JOIN learning_items i ON i.learning_item_id = r.learning_item_id
       JOIN senses se ON se.sense_id = i.sense_id
       LEFT JOIN semantic_groups g ON g.semantic_group_id = v.semantic_group_id
      WHERE $5::int IS NULL OR r.rn <= $5::int
      ORDER BY i.learning_item_id`,
    [contextId, openedStage, literacyMode, sample.seed, sample.perLevel],
  );
}

/** Розмір пулу без читання слів — для шлюзу EC-ASMT-001 на кожному next-activity. */
export async function countAssessmentPool(
  sql: SqlClient,
  contextId: string,
  openedStage: number,
  literacyMode: AssessmentContextRow['literacy_mode'],
): Promise<number> {
  const rows = await sql.query<{ n: number }>(`SELECT count(*)::int AS n ${POOL_BASE}`, [
    contextId,
    openedStage,
    literacyMode,
  ]);
  return Number(rows[0]?.n ?? 0);
}

export interface AssessmentSessionRow {
  assessment_session_id: string;
  context_id: string;
  student_id: string;
  state: 'active' | 'completed' | 'aborted' | 'expired';
  state_version: string | number;
  heartbeat_at: string | Date;
  snapshot: unknown;
  next_learning_day_at: string | Date;
}

/** Сесія належить актору (через контекст). */
export async function readAssessmentSession(
  sql: SqlClient,
  authSubject: string,
  sessionId: string,
  now: string,
): Promise<AssessmentSessionRow | null> {
  const rows = await sql.query<AssessmentSessionRow>(
    `SELECT a.assessment_session_id, a.context_id, c.student_id, a.state, a.state_version, a.heartbeat_at, a.snapshot,
            ((($3::timestamptz AT TIME ZONE p.profile_timezone)::date + 1)::timestamp AT TIME ZONE p.profile_timezone)
              AS next_learning_day_at
       FROM assessment_sessions a
       JOIN learning_contexts c ON c.context_id = a.context_id
       JOIN user_profiles p ON p.user_id = c.student_id
      WHERE a.assessment_session_id = $1 AND p.auth_subject = $2
        AND p.deleted_at IS NULL AND p.anonymized_at IS NULL AND p.account_status = 'active'`,
    [sessionId, authSubject, now],
  );
  return rows[0] ?? null;
}

export interface IdempotencyWrite {
  readonly actorSubject: string;
  readonly key: string;
  readonly routeFingerprint: string;
  readonly requestHash: string;
  readonly responseStatus: number;
  readonly responseBody: unknown;
  readonly expiresAt: string;
}

const IDEM_UPSERT = `ON CONFLICT (actor_subject, idempotency_key) DO UPDATE SET route_fingerprint = EXCLUDED.route_fingerprint,
         request_hash = EXCLUDED.request_hash, response_status = EXCLUDED.response_status,
         response_body = EXCLUDED.response_body, created_at = EXCLUDED.created_at, expires_at = EXCLUDED.expires_at
         WHERE idempotency_records.expires_at <= EXCLUDED.created_at`;

export interface StartAssessmentCommit {
  readonly sessionId: string;
  readonly contextId: string;
  readonly studentId: string;
  readonly literacyMode: string;
  readonly currentDifficulty: number;
  readonly snapshot: unknown;
  readonly now: string;
  /** Активна сесія без heartbeat > 10 хв (ТЗ §10.3, Arch: assessment_expiry) — переводиться в expired у тому ж операторі. */
  readonly expireSessionId: string | null;
  readonly eventId: string;
  readonly eventPayload: unknown;
  readonly idempotency: IdempotencyWrite;
}

/**
 * Один оператор: (expire застарілої) → INSERT сесії → ASSESSMENT_STARTED → idempotency. Partial UNIQUE
 * `uq_context_active_assessment` гарантує одну активну сесію (EC-ASMT-010): друга паралельна вставка падає 23505.
 */
export async function insertAssessmentSession(
  sql: SqlClient,
  c: StartAssessmentCommit,
): Promise<void> {
  await sql.query(
    `WITH x AS (
       UPDATE assessment_sessions SET state = 'expired', ended_at = $6, state_version = state_version + 1
        WHERE assessment_session_id = $10 AND state = 'active'
       RETURNING assessment_session_id),
     xd AS (DELETE FROM assessment_answers WHERE assessment_session_id IN (SELECT assessment_session_id FROM x) RETURNING 1),
     s AS (
       INSERT INTO assessment_sessions (assessment_session_id, context_id, state, literacy_mode, current_difficulty,
         heartbeat_at, snapshot, started_at)
       SELECT $1, $2, 'active', $4, $5, $6, $7::jsonb, $6
        WHERE (SELECT count(*) FROM x) = (CASE WHEN $10::uuid IS NULL THEN 0 ELSE 1 END)
       RETURNING assessment_session_id),
     e AS (
       INSERT INTO domain_events (event_id, event_type, schema_version, occurred_at, actor_kind, actor_user_id, context_id,
         idempotency_key, aggregate_type, aggregate_id, state_version_after, payload)
       SELECT $8, 'ASSESSMENT_STARTED', 1, $6, 'user', $3, $2, $11, 'assessment_session', assessment_session_id, 1, $9::jsonb
         FROM s RETURNING 1),
     i AS (
       INSERT INTO idempotency_records (actor_subject, idempotency_key, route_fingerprint, request_hash, response_status,
         response_body, created_at, expires_at)
       SELECT $12, $11, $13, $14, $15, $16::jsonb, $6, $17 FROM e
       ${IDEM_UPSERT}
       RETURNING 1)
     SELECT 1 / (SELECT count(*) FROM i)::int AS done`,
    [
      c.sessionId,
      c.contextId,
      c.studentId,
      c.literacyMode,
      c.currentDifficulty,
      c.now,
      JSON.stringify(c.snapshot),
      c.eventId,
      JSON.stringify(c.eventPayload),
      c.expireSessionId,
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

export interface AnswerAssessmentCommit {
  readonly sessionId: string;
  readonly contextId: string;
  readonly studentId: string;
  readonly expectedStateVersion: number;
  readonly questionToken: string;
  readonly now: string;
  readonly answer: {
    readonly answerId: string;
    readonly learningItemId: string;
    readonly contentVersionId: string;
    readonly exerciseType: string;
    readonly rawAnswer: unknown;
    readonly correct: boolean;
    readonly timeout: boolean;
    readonly responseTimeMs: number | null;
  };
  readonly columns: {
    readonly currentDifficulty: number;
    readonly confirmedDifficulty: number;
    readonly consecutiveCorrect: number;
    readonly totalErrors: number;
    readonly shownCount: number;
  };
  readonly snapshot: unknown;
  /** Є лише коли відповідь завершує контроль: атомарний commit (ТЗ §10.2 п. 8–9, §10.3). */
  readonly completion: null | {
    readonly placementDifficulty: number;
    readonly masteryScope: 'oral' | 'written';
    /** GREEN-слова з ініціалізованим MemoryState (consolidation на наступний learning day). */
    readonly items: readonly {
      readonly learningItemId: string;
      readonly fsrsState: unknown;
      readonly difficulty: number;
      readonly stability: number;
      readonly dueAt: string;
      readonly schedulerVersion: string;
      readonly parameterSetVersion: string;
    }[];
    readonly eventId: string;
    readonly eventPayload: unknown;
    readonly outboxJobId: string;
  };
  readonly idempotency: IdempotencyWrite;
}

/**
 * Один оператор: сесія (умова: active, state_version = expected, той самий question_token у snapshot) → тимчасова
 * відповідь → [completion: StudentWordState GREEN + MemoryState + placement у контексті + ASSESSMENT_COMPLETED + outbox]
 * → idempotency. Якщо сесію не оновлено — нічого не записано (`applied=false`). Обрив ланцюжка після оновлення сесії
 * (напр. чинний idempotency-запис) — ділення на нуль відкочує ВЕСЬ оператор. UNIQUE(question_token) — захист від дублів.
 */
export async function commitAssessmentAnswer(
  sql: SqlClient,
  c: AnswerAssessmentCommit,
): Promise<{ applied: boolean }> {
  const done = c.completion;
  const items = done?.items ?? [];
  const rows = await sql.query<{ s: number }>(
    `WITH s AS (
       UPDATE assessment_sessions SET snapshot = $5::jsonb, heartbeat_at = $4, state_version = state_version + 1,
         current_difficulty = $6, confirmed_difficulty = $7, consecutive_correct = $8, total_errors = $9, shown_count = $10,
         state = CASE WHEN $20::boolean THEN 'completed' ELSE 'active' END,
         ended_at = CASE WHEN $20::boolean THEN $4::timestamptz ELSE NULL END
        WHERE assessment_session_id = $1::uuid AND state = 'active' AND state_version = $3
          AND snapshot->>'question_token' = $11::text
       RETURNING assessment_session_id),
     a AS (
       INSERT INTO assessment_answers (assessment_answer_id, assessment_session_id, question_token, learning_item_id,
         content_version_id, exercise_type, raw_answer, correct, timeout, response_time_ms, created_at)
       SELECT $12, assessment_session_id, $11::uuid, $13, $14, $15, $16::jsonb, $17, $18, $19, $4 FROM s
       RETURNING 1),
     g AS (
       SELECT * FROM jsonb_to_recordset($21::jsonb) AS t(learning_item_id uuid, fsrs_state jsonb, difficulty float8,
         stability float8, due_at timestamptz, scheduler_version text, parameter_set_version text)
        WHERE $20::boolean AND EXISTS (SELECT 1 FROM a)),
     w AS (
       -- introduced_at = NULL: слово не вводилось через LEARN і не витрачає денну ціль нових слів (ТЗ §8.4, ADR-0010 §4).
       INSERT INTO student_word_states (context_id, learning_item_id, current_state, mastery_scope, correct_count,
         learned_at, last_seen, last_correct)
       SELECT $2, g.learning_item_id, 'green', $22, 1, $4, $4, $4 FROM g
       ON CONFLICT (context_id, learning_item_id) DO NOTHING
       RETURNING learning_item_id),
     m AS (
       INSERT INTO memory_states (context_id, learning_item_id, fsrs_state, difficulty, stability, due_at, last_review_at,
         scheduler_version, parameter_set_version)
       SELECT $2, g.learning_item_id, g.fsrs_state, g.difficulty, g.stability, g.due_at, $4, g.scheduler_version,
              g.parameter_set_version
         FROM g JOIN w ON w.learning_item_id = g.learning_item_id
       RETURNING 1),
     c AS (
       UPDATE learning_contexts SET placement_difficulty = $23, state_version = state_version + 1, updated_at = $4
        WHERE context_id = $2 AND $20::boolean AND EXISTS (SELECT 1 FROM a)
          AND (SELECT count(*) FROM m) = (SELECT count(*) FROM g)
       RETURNING state_version),
     e AS (
       INSERT INTO domain_events (event_id, event_type, schema_version, occurred_at, actor_kind, actor_user_id, context_id,
         idempotency_key, aggregate_type, aggregate_id, state_version_before, state_version_after, payload)
       SELECT $24, 'ASSESSMENT_COMPLETED', 1, $4, 'user', $25, $2, $26, 'assessment_session', $1::uuid, c.state_version - 1,
              c.state_version, $27::jsonb
         FROM c RETURNING event_id),
     o AS (
       INSERT INTO outbox_jobs (job_id, job_type, dedupe_key, status, payload, scheduled_at, created_at, updated_at)
       SELECT $28, 'projection.assessment_completed', 'assessment:' || $1::text, 'pending',
              jsonb_build_object('event_id', e.event_id), $4, $4, $4 FROM e
       RETURNING 1),
     ok AS (
       SELECT 1 FROM a WHERE NOT $20::boolean OR EXISTS (SELECT 1 FROM o)),
     i AS (
       INSERT INTO idempotency_records (actor_subject, idempotency_key, route_fingerprint, request_hash, response_status,
         response_body, created_at, expires_at)
       SELECT $29, $26, $30, $31, $32, $33::jsonb, $4, $34 FROM ok
       ${IDEM_UPSERT}
       RETURNING 1)
     SELECT (SELECT count(*) FROM s)::int AS s,
            CASE WHEN (SELECT count(*) FROM s) = 1 THEN 1 / (SELECT count(*) FROM i)::int END AS done`,
    [
      c.sessionId,
      c.contextId,
      c.expectedStateVersion,
      c.now,
      JSON.stringify(c.snapshot),
      c.columns.currentDifficulty,
      c.columns.confirmedDifficulty,
      c.columns.consecutiveCorrect,
      c.columns.totalErrors,
      c.columns.shownCount,
      c.questionToken,
      c.answer.answerId,
      c.answer.learningItemId,
      c.answer.contentVersionId,
      c.answer.exerciseType,
      JSON.stringify(c.answer.rawAnswer),
      c.answer.correct,
      c.answer.timeout,
      c.answer.responseTimeMs,
      done !== null,
      JSON.stringify(
        items.map((x) => ({
          learning_item_id: x.learningItemId,
          fsrs_state: x.fsrsState,
          difficulty: x.difficulty,
          stability: x.stability,
          due_at: x.dueAt,
          scheduler_version: x.schedulerVersion,
          parameter_set_version: x.parameterSetVersion,
        })),
      ),
      done?.masteryScope ?? 'written',
      done?.placementDifficulty ?? 1,
      done?.eventId ?? null,
      c.studentId,
      c.idempotency.key,
      JSON.stringify(done?.eventPayload ?? null),
      done?.outboxJobId ?? null,
      c.idempotency.actorSubject,
      c.idempotency.routeFingerprint,
      c.idempotency.requestHash,
      c.idempotency.responseStatus,
      JSON.stringify(c.idempotency.responseBody),
      c.idempotency.expiresAt,
    ],
  );
  return { applied: rows[0]?.s === 1 };
}

export interface EndAssessmentCommit {
  readonly sessionId: string;
  readonly contextId: string;
  readonly studentId: string;
  readonly expectedStateVersion: number | null;
  readonly state: 'aborted' | 'expired';
  readonly now: string;
  readonly eventId: string;
  readonly eventPayload: unknown;
  readonly idempotency: IdempotencyWrite | null;
}

/**
 * Abort / expire (ТЗ §10.3): сесія → aborted|expired, тимчасові відповіді видаляються (Arch v1.4: raw payload
 * aborted/expired session не входить у durable history), ASSESSMENT_ABORTED без списку відповідей (App G).
 */
export async function endAssessmentSession(
  sql: SqlClient,
  c: EndAssessmentCommit,
): Promise<{ applied: boolean }> {
  const rows = await sql.query<{ s: number }>(
    `WITH s AS (
       UPDATE assessment_sessions SET state = $4, ended_at = $5, state_version = state_version + 1
        WHERE assessment_session_id = $1 AND state = 'active' AND ($3::bigint IS NULL OR state_version = $3)
       RETURNING assessment_session_id, state_version),
     d AS (DELETE FROM assessment_answers WHERE assessment_session_id IN (SELECT assessment_session_id FROM s) RETURNING 1),
     e AS (
       INSERT INTO domain_events (event_id, event_type, schema_version, occurred_at, actor_kind, actor_user_id, context_id,
         idempotency_key, aggregate_type, aggregate_id, state_version_before, state_version_after, payload)
       SELECT $6, 'ASSESSMENT_ABORTED', 1, $5, 'user', $7, $2, $8, 'assessment_session', $1, s.state_version - 1,
              s.state_version, $9::jsonb FROM s RETURNING 1),
     i AS (
       INSERT INTO idempotency_records (actor_subject, idempotency_key, route_fingerprint, request_hash, response_status,
         response_body, created_at, expires_at)
       SELECT $10, $8, $11, $12, $13, $14::jsonb, $5, $15 FROM e WHERE $8::text IS NOT NULL
       ${IDEM_UPSERT}
       RETURNING 1)
     SELECT (SELECT count(*) FROM s)::int AS s,
            CASE WHEN (SELECT count(*) FROM s) = 1 AND $8::text IS NOT NULL THEN 1 / (SELECT count(*) FROM i)::int END
              AS done`,
    [
      c.sessionId,
      c.contextId,
      c.expectedStateVersion,
      c.state,
      c.now,
      c.eventId,
      c.studentId,
      c.idempotency?.key ?? null,
      JSON.stringify(c.eventPayload),
      c.idempotency?.actorSubject ?? null,
      c.idempotency?.routeFingerprint ?? null,
      c.idempotency?.requestHash ?? null,
      c.idempotency?.responseStatus ?? null,
      JSON.stringify(c.idempotency?.responseBody ?? null),
      c.idempotency?.expiresAt ?? null,
    ],
  );
  return { applied: rows[0]?.s === 1 };
}
