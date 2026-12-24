import { ITEM_MEDIA_SQL, visibleWordSql, type BlockMedia } from '../queries/learning';
import type { SqlClient } from '../sql';
import type { IdempotencyWrite } from './assessment';

/**
 * Репозиторій TEST (ТЗ v1.2 §9.4–9.8, §20.11; Arch v1.4 F.1 startTestCycle / answerTestQuestion, App E `test_cycles`,
 * `test_channel_results`, `answer_events`; ADR-0003: одна команда = один атомарний оператор; ADR-0011).
 */

export interface TestContextRow {
  context_id: string;
  student_id: string;
  status: string;
  literacy_mode: 'pre_reader' | 'emerging_reader' | 'independent_reader';
  opened_stage: number;
  birth_year: number | null;
  current_year: number;
  next_learning_day_at: string | Date;
}

export async function readTestContext(
  sql: SqlClient,
  authSubject: string,
  contextId: string,
  now: string,
): Promise<TestContextRow | null> {
  const rows = await sql.query<TestContextRow>(
    `SELECT c.context_id, c.student_id, c.status, c.literacy_mode, c.opened_stage, p.birth_year,
            extract(year FROM ($3::timestamptz AT TIME ZONE p.profile_timezone))::int AS current_year,
            ((($3::timestamptz AT TIME ZONE p.profile_timezone)::date + 1)::timestamp AT TIME ZONE p.profile_timezone)
              AS next_learning_day_at
       FROM learning_contexts c JOIN user_profiles p ON p.user_id = c.student_id
      WHERE c.context_id = $1 AND p.auth_subject = $2
        AND p.deleted_at IS NULL AND p.anonymized_at IS NULL AND p.account_status = 'active'`,
    [contextId, authSubject, now],
  );
  return rows[0] ?? null;
}

export interface TestItemRow {
  learning_item_id: string;
  content_version_id: string;
  english_form: string;
  ukrainian_meaning: string;
  difficulty_level: number;
  semantic_group: string | null;
  accepted_answers: unknown;
  accepted_spelling_variants: unknown;
  media: BlockMedia;
}

/**
 * Опубліковані single-word Stage ≤ відкритого — і сам item, і пул дистракторів. Порядок стабільний (детермінізм
 * варіантів). Власні слова інших класів сюди не потрапляють (E-36). Контент Published незмінний, тож перерахунок під час відповіді дає ті самі варіанти.
 */
export async function readTestItems(
  sql: SqlClient,
  openedStage: number,
  contextId: string,
): Promise<TestItemRow[]> {
  return sql.query<TestItemRow>(
    `SELECT i.learning_item_id, v.content_version_id, v.english_form, v.ukrainian_meaning, v.difficulty_level,
            g.code AS semantic_group, v.accepted_answers, v.accepted_spelling_variants, ${ITEM_MEDIA_SQL} AS media
       FROM learning_item_versions v
       JOIN learning_items i ON i.learning_item_id = v.learning_item_id AND i.active
       LEFT JOIN semantic_groups g ON g.semantic_group_id = v.semantic_group_id
      WHERE v.content_status = 'published' AND i.item_type = 'single_word' AND i.sense_id IS NOT NULL
        AND v.learning_stage_required <= $1 AND ${visibleWordSql('$2::uuid')}
      ORDER BY i.learning_item_id`,
    [openedStage, contextId],
  );
}

export interface WordRow {
  learning_item_id: string;
  current_state: string;
  state_version: string | number;
  queue_entered_at: string | Date | null;
}

/** Слова контексту, готові до TEST (§9.4), найдавніші першими (§20.8 крок 1). */
export async function readReadyItems(
  sql: SqlClient,
  contextId: string,
  limit: number,
): Promise<WordRow[]> {
  return sql.query<WordRow>(
    `SELECT learning_item_id, current_state, state_version, queue_entered_at FROM student_word_states
      WHERE context_id = $1 AND current_state = 'ready_for_test'
      ORDER BY queue_entered_at NULLS LAST, learning_item_id LIMIT $2`,
    [contextId, limit],
  );
}

export async function readWordState(
  sql: SqlClient,
  contextId: string,
  itemId: string,
): Promise<WordRow | null> {
  const rows = await sql.query<WordRow>(
    `SELECT learning_item_id, current_state, state_version, queue_entered_at FROM student_word_states
      WHERE context_id = $1 AND learning_item_id = $2`,
    [contextId, itemId],
  );
  return rows[0] ?? null;
}

export interface CycleRow {
  test_cycle_id: string;
  context_id: string;
  learning_item_id: string;
  content_version_id: string;
  cycle_kind: 'first_test' | 'retest' | 'recovery_retest';
  state: 'active' | 'passed' | 'needs_relearn' | 'expired' | 'cancelled';
  required_channels: unknown;
  weak_channels: unknown;
  started_at: string | Date;
  expires_at: string | Date;
  state_version: string | number;
  channels: unknown;
  /** channel → passed_at для PASS-каналів. */
  passed_at: unknown;
  /** Скільки відповідей уже записано за каналом (номер спроби для question_token). */
  attempts: unknown;
}

const CYCLE_SELECT = `
  SELECT t.test_cycle_id, t.context_id, t.learning_item_id, t.content_version_id, t.cycle_kind, t.state,
         t.required_channels, t.weak_channels, t.started_at, t.expires_at, t.state_version,
         COALESCE((SELECT jsonb_object_agg(r.channel, r.status) FROM test_channel_results r
                    WHERE r.test_cycle_id = t.test_cycle_id), '{}'::jsonb) AS channels,
         COALESCE((SELECT jsonb_object_agg(r.channel, r.passed_at) FROM test_channel_results r
                    WHERE r.test_cycle_id = t.test_cycle_id AND r.status = 'pass'), '{}'::jsonb) AS passed_at,
         COALESCE((SELECT jsonb_object_agg(a.evidence_channel, a.n) FROM (
                    SELECT evidence_channel, count(*)::int AS n FROM answer_events
                     WHERE test_cycle_id = t.test_cycle_id GROUP BY evidence_channel) a), '{}'::jsonb) AS attempts
    FROM test_cycles t`;

/** Останній цикл item у контексті: активний або needs_relearn (для RETEST, §20.11). */
export async function readLatestCycle(
  sql: SqlClient,
  contextId: string,
  itemId: string,
): Promise<CycleRow | null> {
  const rows = await sql.query<CycleRow>(
    `${CYCLE_SELECT}
      WHERE t.context_id = $1 AND t.learning_item_id = $2 AND t.state IN ('active', 'needs_relearn')
      ORDER BY (t.state = 'active') DESC, t.started_at DESC LIMIT 1`,
    [contextId, itemId],
  );
  return rows[0] ?? null;
}

/** Цикл належить актору. */
export async function readOwnedCycle(
  sql: SqlClient,
  authSubject: string,
  cycleId: string,
): Promise<CycleRow | null> {
  const rows = await sql.query<CycleRow>(
    `${CYCLE_SELECT}
       JOIN learning_contexts c ON c.context_id = t.context_id
       JOIN user_profiles p ON p.user_id = c.student_id
      WHERE t.test_cycle_id = $1 AND p.auth_subject = $2
        AND p.deleted_at IS NULL AND p.anonymized_at IS NULL AND p.account_status = 'active'`,
    [cycleId, authSubject],
  );
  return rows[0] ?? null;
}

export interface RecentAnswerRow {
  correctness: string;
  response_time_ms: number | null;
  time_limit_ms: number | null;
}

/** Останні формальні відповіді цього типу вправи в контексті — для адаптивного таймера (§9.10). */
export async function readRecentAnswers(
  sql: SqlClient,
  contextId: string,
  exerciseType: string,
): Promise<RecentAnswerRow[]> {
  const rows = await sql.query<RecentAnswerRow>(
    `SELECT correctness, response_time_ms, (raw_answer->>'time_limit_ms')::int AS time_limit_ms
       FROM answer_events WHERE context_id = $1 AND exercise_type = $2 AND timer_mode = 'adaptive'
      ORDER BY created_at DESC LIMIT 10`,
    [contextId, exerciseType],
  );
  return rows.reverse();
}

export interface StartCycleCommit {
  readonly cycleId: string;
  readonly contextId: string;
  readonly studentId: string;
  readonly learningItemId: string;
  readonly contentVersionId: string;
  readonly now: string;
  readonly expiresAt: string;
  readonly requiredChannels: readonly string[];
  /** RETEST (§20.11): той самий цикл needs_relearn знову active, перевіряються лише ці канали. */
  readonly retestOf: null | { readonly stateVersion: number; readonly channels: readonly string[] };
  readonly eventId: string;
  readonly eventPayload: unknown;
  readonly idempotency: IdempotencyWrite;
}

const IDEM_UPSERT = `ON CONFLICT (actor_subject, idempotency_key) DO UPDATE SET route_fingerprint = EXCLUDED.route_fingerprint,
         request_hash = EXCLUDED.request_hash, response_status = EXCLUDED.response_status,
         response_body = EXCLUDED.response_body, created_at = EXCLUDED.created_at, expires_at = EXCLUDED.expires_at
         WHERE idempotency_records.expires_at <= EXCLUDED.created_at`;

/**
 * Один оператор: новий цикл (+ канали pending) або повторна активація needs_relearn-циклу для RETEST
 * (слабкі канали → pending) → TEST_CYCLE_STARTED → idempotency. Partial UNIQUE `uq_active_test_cycle` не дає двох
 * активних циклів одного item (Arch §29).
 */
export async function startCycle(sql: SqlClient, c: StartCycleCommit): Promise<void> {
  const retest = c.retestOf !== null;
  await sql.query(
    `WITH ins AS (
       INSERT INTO test_cycles (test_cycle_id, context_id, learning_item_id, content_version_id, cycle_kind, state,
         required_channels, started_at, expires_at)
       SELECT $1, $2, $3, $4, 'first_test', 'active', $5::jsonb, $6, $7 WHERE NOT $8::boolean
       RETURNING test_cycle_id),
     insc AS (
       INSERT INTO test_channel_results (test_cycle_id, channel, status)
       SELECT ins.test_cycle_id, ch, 'pending' FROM ins, jsonb_array_elements_text($5::jsonb) ch
       RETURNING 1),
     re AS (
       UPDATE test_cycles SET state = 'active', cycle_kind = 'retest', state_version = state_version + 1
        WHERE test_cycle_id = $1 AND $8::boolean AND state = 'needs_relearn' AND state_version = $9 AND expires_at > $6
       RETURNING test_cycle_id),
     rec AS (
       UPDATE test_channel_results SET status = 'pending', passed_at = NULL, expires_at = NULL
        WHERE test_cycle_id IN (SELECT test_cycle_id FROM re) AND channel IN (SELECT jsonb_array_elements_text($10::jsonb))
       RETURNING 1),
     ok AS (SELECT test_cycle_id FROM ins UNION ALL SELECT test_cycle_id FROM re),
     e AS (
       INSERT INTO domain_events (event_id, event_type, schema_version, occurred_at, actor_kind, actor_user_id, context_id,
         idempotency_key, aggregate_type, aggregate_id, payload)
       SELECT $11, 'TEST_CYCLE_STARTED', 1, $6, 'user', $12, $2, $13, 'test_cycle', ok.test_cycle_id, $14::jsonb
         FROM ok WHERE (SELECT count(*) FROM insc) + (SELECT count(*) FROM rec) > 0
       RETURNING 1),
     i AS (
       INSERT INTO idempotency_records (actor_subject, idempotency_key, route_fingerprint, request_hash, response_status,
         response_body, created_at, expires_at)
       SELECT $15, $13, $16, $17, $18, $19::jsonb, $6, $20 FROM e
       ${IDEM_UPSERT}
       RETURNING 1)
     SELECT 1 / (SELECT count(*) FROM i)::int AS done`,
    [
      c.cycleId,
      c.contextId,
      c.learningItemId,
      c.contentVersionId,
      JSON.stringify(c.requiredChannels),
      c.now,
      c.expiresAt,
      retest,
      c.retestOf?.stateVersion ?? 0,
      JSON.stringify(c.retestOf?.channels ?? []),
      c.eventId,
      c.studentId,
      c.idempotency.key,
      JSON.stringify(c.eventPayload),
      c.idempotency.actorSubject,
      c.idempotency.routeFingerprint,
      c.idempotency.requestHash,
      c.idempotency.responseStatus,
      JSON.stringify(c.idempotency.responseBody),
      c.idempotency.expiresAt,
    ],
  );
}

export interface AnswerCommit {
  readonly cycleId: string;
  readonly contextId: string;
  readonly studentId: string;
  readonly learningItemId: string;
  readonly contentVersionId: string;
  readonly expectedStateVersion: number;
  readonly now: string;
  readonly cycleExpiresAt: string;
  readonly answer: {
    readonly answerEventId: string;
    readonly questionToken: string;
    readonly channel: string;
    readonly exerciseType: string;
    readonly sourceKind: 'test' | 'retest';
    readonly rawAnswer: unknown;
    readonly normalized: unknown;
    readonly correctness: 'correct' | 'incorrect' | 'timeout';
    readonly timerMode: string;
    readonly responseTimeMs: number | null;
    readonly validatorVersion: number;
    readonly templateId: string;
  };
  /** Цикл завершено цією відповіддю (§20.11): passed → GREEN, інакше needs_relearn → learning (блок повторення, D-41). */
  readonly completion: null | {
    readonly cycleState: 'passed' | 'needs_relearn';
    readonly weakChannels: readonly string[];
    readonly passedChannels: Record<string, string>;
    readonly wordState: 'green' | 'learning';
    readonly masteryScope: 'oral' | 'written';
    readonly memory: null | {
      readonly fsrsState: unknown;
      readonly difficulty: number;
      readonly stability: number;
      readonly dueAt: string;
      readonly schedulerVersion: string;
      readonly parameterSetVersion: string;
    };
    readonly eventId: string;
    readonly eventPayload: unknown;
  };
  readonly answerEventId: string;
  readonly answerEventPayload: unknown;
  readonly idempotency: IdempotencyWrite;
}

/**
 * Один оператор (ADR-0003): цикл (active, state_version = expected, не прострочений) → канал pending → pass/fail →
 * answer_events (UNIQUE question_token) → FORMAL_ANSWER_RECORDED → лічильники StudentWordState → [завершення:
 * StudentWordState ready_for_test → green/learning + MemoryState (лише GREEN) + WORD_STATE_CHANGED] → idempotency.
 * Будь-який обрив ланцюжка після оновлення циклу — ділення на нуль, відкат усього оператора.
 */
export async function commitAnswer(sql: SqlClient, c: AnswerCommit): Promise<{ applied: boolean }> {
  const d = c.completion;
  const correct = c.answer.correctness === 'correct';
  const rows = await sql.query<{ t: number }>(
    `WITH t AS (
       UPDATE test_cycles SET state_version = state_version + 1,
         state = COALESCE($20::text, state), weak_channels = CASE WHEN $20::text IS NULL THEN weak_channels ELSE $21::jsonb END
        WHERE test_cycle_id = $1::uuid AND state = 'active' AND state_version = $5 AND expires_at > $6::timestamptz
       RETURNING test_cycle_id),
     r AS (
       UPDATE test_channel_results SET status = CASE WHEN $17::boolean THEN 'pass' ELSE 'fail' END,
         passed_at = CASE WHEN $17::boolean THEN $6::timestamptz END,
         expires_at = CASE WHEN $17::boolean THEN $7::timestamptz END
        WHERE test_cycle_id IN (SELECT test_cycle_id FROM t) AND channel = $9 AND status = 'pending'
       RETURNING 1),
     a AS (
       INSERT INTO answer_events (answer_event_id, context_id, learning_item_id, content_version_id, test_cycle_id,
         source_kind, question_token, exercise_type, evidence_channel, template_id, validator_version, raw_answer,
         normalized_answer, correctness, timer_mode, response_time_ms, created_at)
       SELECT $8, $2, $3, $4, $1::uuid, $10, $11::uuid, $12, $9, $13, $14, $15::jsonb, $16::jsonb, $18, $19, $22, $6
         FROM r
       RETURNING 1),
     ae AS (
       INSERT INTO domain_events (event_id, event_type, schema_version, occurred_at, actor_kind, actor_user_id, context_id,
         idempotency_key, aggregate_type, aggregate_id, payload)
       SELECT $23, 'FORMAL_ANSWER_RECORDED', 1, $6, 'user', $24, $2, $25, 'test_cycle', $1::uuid, $26::jsonb FROM a
       RETURNING 1),
     w AS (
       UPDATE student_word_states SET
         correct_count = correct_count + CASE WHEN $17::boolean THEN 1 ELSE 0 END,
         error_count = error_count + CASE WHEN $17::boolean THEN 0 ELSE 1 END,
         last_seen = $6, last_correct = CASE WHEN $17::boolean THEN $6::timestamptz ELSE last_correct END,
         last_error = CASE WHEN $17::boolean THEN last_error ELSE $6::timestamptz END,
         current_state = COALESCE($27::text, current_state),
         weak_channels = CASE WHEN $27::text IS NULL THEN weak_channels ELSE $21::jsonb END,
         passed_channels = CASE WHEN $27::text IS NULL THEN passed_channels ELSE $28::jsonb END,
         learned_at = CASE WHEN $27::text = 'green' THEN COALESCE(learned_at, $6::timestamptz) ELSE learned_at END,
         mastery_scope = CASE WHEN $27::text = 'green' THEN $29 ELSE mastery_scope END,
         queue_entered_at = CASE WHEN $27::text IS NULL THEN queue_entered_at ELSE $6::timestamptz END,
         state_version = state_version + 1
        WHERE context_id = $2 AND learning_item_id = $3 AND current_state = 'ready_for_test' AND EXISTS (SELECT 1 FROM ae)
       RETURNING state_version),
     m AS (
       INSERT INTO memory_states (context_id, learning_item_id, fsrs_state, difficulty, stability, due_at, last_review_at,
         scheduler_version, parameter_set_version)
       SELECT $2, $3, $30::jsonb, $31, $32, $33, $6, $34, $35 FROM w WHERE $27::text = 'green'
       ON CONFLICT (context_id, learning_item_id) DO NOTHING
       RETURNING 1),
     we AS (
       INSERT INTO domain_events (event_id, event_type, schema_version, occurred_at, actor_kind, actor_user_id, context_id,
         idempotency_key, aggregate_type, aggregate_id, state_version_before, state_version_after, payload)
       SELECT $36, 'WORD_STATE_CHANGED', 1, $6, 'user', $24, $2, $25, 'student_word_state', $3, w.state_version - 1,
              w.state_version, $37::jsonb
         FROM w WHERE $27::text IS NOT NULL AND ($27::text <> 'green' OR EXISTS (SELECT 1 FROM m)
               OR EXISTS (SELECT 1 FROM memory_states WHERE context_id = $2 AND learning_item_id = $3))
       RETURNING 1),
     ok AS (SELECT 1 FROM w WHERE $27::text IS NULL OR EXISTS (SELECT 1 FROM we)),
     i AS (
       INSERT INTO idempotency_records (actor_subject, idempotency_key, route_fingerprint, request_hash, response_status,
         response_body, created_at, expires_at)
       SELECT $38, $25, $39, $40, $41, $42::jsonb, $6, $43 FROM ok
       ${IDEM_UPSERT}
       RETURNING 1)
     SELECT (SELECT count(*) FROM t)::int AS t,
            CASE WHEN (SELECT count(*) FROM t) = 1 THEN 1 / (SELECT count(*) FROM i)::int END AS done`,
    [
      c.cycleId,
      c.contextId,
      c.learningItemId,
      c.contentVersionId,
      c.expectedStateVersion,
      c.now,
      c.cycleExpiresAt,
      c.answer.answerEventId,
      c.answer.channel,
      c.answer.sourceKind,
      c.answer.questionToken,
      c.answer.exerciseType,
      c.answer.templateId,
      c.answer.validatorVersion,
      JSON.stringify(c.answer.rawAnswer),
      JSON.stringify(c.answer.normalized),
      correct,
      c.answer.correctness,
      c.answer.timerMode,
      d?.cycleState ?? null,
      JSON.stringify(d?.weakChannels ?? []),
      c.answer.responseTimeMs,
      c.answerEventId,
      c.studentId,
      c.idempotency.key,
      JSON.stringify(c.answerEventPayload),
      d?.wordState ?? null,
      JSON.stringify(d?.passedChannels ?? {}),
      d?.masteryScope ?? 'written',
      JSON.stringify(d?.memory?.fsrsState ?? null),
      d?.memory?.difficulty ?? null,
      d?.memory?.stability ?? null,
      d?.memory?.dueAt ?? null,
      d?.memory?.schedulerVersion ?? null,
      d?.memory?.parameterSetVersion ?? null,
      d?.eventId ?? null,
      JSON.stringify(d?.eventPayload ?? null),
      c.idempotency.actorSubject,
      c.idempotency.routeFingerprint,
      c.idempotency.requestHash,
      c.idempotency.responseStatus,
      JSON.stringify(c.idempotency.responseBody),
      c.idempotency.expiresAt,
    ],
  );
  return { applied: rows[0]?.t === 1 };
}

/** Lazy-expire (§20.19 test_cycle_expiry): прострочений активний цикл → expired. Без відповіді учню. */
export async function expireCycle(sql: SqlClient, cycleId: string, now: string): Promise<void> {
  await sql.query(
    `UPDATE test_cycles SET state = 'expired', state_version = state_version + 1
      WHERE test_cycle_id = $1 AND state IN ('active', 'needs_relearn') AND expires_at <= $2`,
    [cycleId, now],
  );
}
