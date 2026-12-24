import { approvedVoiceSql } from '../queries/voicing';
import type { SqlClient } from '../sql';
import type { LearningContextRow } from './self-context';

/**
 * Класи (ТЗ v1.2 §4–5, Arch v1.4 App E «classroom», ADR-0014). Кожна функція — один оператор (ADR-0003).
 * Plaintext токена приєднання в БД не потрапляє: лише hash, fingerprint і ciphertext (ТЗ §4.2).
 */

export interface IdempotencyWrite {
  readonly actorSubject: string;
  readonly key: string;
  readonly routeFingerprint: string;
  readonly requestHash: string;
  readonly expiresAt: string;
  readonly responseBody: unknown;
}

// ---------------------------------------------------------------- join

export interface JoinTargetRow {
  credential_id: string;
  class_id: string;
  name: string;
  status: 'active' | 'archived';
  enrollment_open: boolean;
  enrollment_mode: 'automatic' | 'approval';
  teacher_name: string;
}

/** Клас за hash активного токена (ТЗ §4.2: відкликаний токен нового вступу не створює). */
export async function readJoinTarget(
  sql: SqlClient,
  tokenHash: string,
): Promise<JoinTargetRow | null> {
  const rows = await sql.query<JoinTargetRow>(
    `SELECT j.credential_id, k.class_id, k.name, k.status, k.enrollment_open, k.enrollment_mode,
            COALESCE(t.display_name, t.username) AS teacher_name
       FROM class_join_credentials j
       JOIN classes k ON k.class_id = j.class_id AND k.deleted_at IS NULL AND k.anonymized_at IS NULL
       JOIN user_profiles t ON t.user_id = k.teacher_id
      WHERE j.token_hash = $1 AND j.status = 'active'`,
    [tokenHash],
  );
  return rows[0] ?? null;
}

export async function readStudentMemberships(
  sql: SqlClient,
  studentId: string,
): Promise<{ class_id: string; state: 'active' | 'left' | 'removed' | 'archived' }[]> {
  return sql.query(`SELECT class_id, state FROM class_memberships WHERE student_id = $1`, [
    studentId,
  ]);
}

export async function readClassContext(
  sql: SqlClient,
  studentId: string,
  classId: string,
): Promise<LearningContextRow | null> {
  const rows = await sql.query<LearningContextRow>(
    `SELECT context_id, context_type, class_id, status, literacy_mode, placement_difficulty, opened_stage, state_version
       FROM learning_contexts WHERE student_id = $1 AND class_id = $2 AND context_type = 'class'`,
    [studentId, classId],
  );
  return rows[0] ?? null;
}

export interface JoinClassCommand {
  readonly membershipId: string;
  readonly classId: string;
  readonly studentId: string;
  readonly credentialId: string;
  /** Попередній стан членства в цьому класі (null — вступ уперше), для MEMBERSHIP_CHANGED. */
  readonly fromState: string | null;
  readonly contextId: string;
  readonly literacyMode: LearningContextRow['literacy_mode'];
  readonly now: string;
  readonly membershipEventId: string;
  readonly contextEventId: string;
  readonly literacyEventId: string;
  readonly idempotency: IdempotencyWrite;
}

/**
 * Автоматичний вступ (ТЗ §4.3) одним атомарним оператором: Membership → Active (новий або відновлений з left/archived),
 * класний LearningContext (якщо ще немає, ТЗ §5 «кожен реальний клас має окремий контекст»), події
 * MEMBERSHIP_CHANGED / CONTEXT_CREATED / LITERACY_MODE_SET (Arch App G), last_active_context_id → класний контекст,
 * idempotency-запис. Повертає id класного контексту.
 */
export async function joinClassActive(
  sql: SqlClient,
  c: JoinClassCommand,
): Promise<{ context_id: string | null; created_context: number; membership_changed: number }> {
  const rows = await sql.query<{
    context_id: string | null;
    created_context: number;
    membership_changed: number;
  }>(
    `WITH m AS (
       INSERT INTO class_memberships (membership_id, class_id, student_id, state, joined_at)
       VALUES ($1, $2, $3, 'active', $4)
       ON CONFLICT (class_id, student_id) DO UPDATE SET state = 'active', joined_at = EXCLUDED.joined_at,
         ended_at = NULL, end_reason = NULL, state_version = class_memberships.state_version + 1
         WHERE class_memberships.state IN ('left', 'archived')
       RETURNING membership_id, state_version),
     em AS (
       INSERT INTO domain_events (event_id, event_type, schema_version, occurred_at, actor_kind, actor_user_id,
         idempotency_key, aggregate_type, aggregate_id, state_version_after, payload)
       SELECT $6, 'MEMBERSHIP_CHANGED', 1, $4, 'user', $3, $9, 'class_membership', m.membership_id, m.state_version,
         jsonb_build_object('class_id', $2::uuid, 'student_id', $3::uuid, 'from_state', $16::text, 'to_state', 'active',
                            'reason', 'join_link', 'credential_id', $15::uuid)
       FROM m RETURNING 1),
     c AS (
       INSERT INTO learning_contexts (context_id, student_id, context_type, class_id, literacy_mode, created_at, updated_at)
       VALUES ($5, $3, 'class', $2, $17, $4, $4)
       ON CONFLICT DO NOTHING
       RETURNING context_id),
     e1 AS (
       INSERT INTO domain_events (event_id, event_type, schema_version, occurred_at, actor_kind, actor_user_id, context_id,
         idempotency_key, aggregate_type, aggregate_id, state_version_after, payload)
       SELECT $7, 'CONTEXT_CREATED', 1, $4, 'user', $3, context_id, $9, 'learning_context', context_id, 1,
         jsonb_build_object('context_id', context_id, 'student_id', $3::uuid, 'context_type', 'class', 'class_id', $2::uuid)
       FROM c RETURNING 1),
     e2 AS (
       INSERT INTO domain_events (event_id, event_type, schema_version, occurred_at, actor_kind, actor_user_id, context_id,
         idempotency_key, aggregate_type, aggregate_id, state_version_after, payload)
       SELECT $8, 'LITERACY_MODE_SET', 1, $4, 'user', $3, context_id, $9, 'learning_context', context_id, 1,
         jsonb_build_object('context_id', context_id, 'mode', $17::text, 'source', 'class_default')
       FROM c RETURNING 1),
     cx AS (
       SELECT context_id FROM c
       UNION ALL
       SELECT context_id FROM learning_contexts WHERE student_id = $3 AND class_id = $2 AND context_type = 'class'),
     u AS (
       UPDATE user_profiles SET last_active_context_id = (SELECT context_id FROM cx LIMIT 1),
         state_version = state_version + 1, updated_at = $4
       WHERE user_id = $3 AND last_active_context_id IS DISTINCT FROM (SELECT context_id FROM cx LIMIT 1)
       RETURNING 1),
     i AS (
       INSERT INTO idempotency_records (actor_subject, idempotency_key, route_fingerprint, request_hash, response_status,
         response_body, created_at, expires_at)
       VALUES ($10, $9, $11, $12, 200, $13::jsonb, $4, $14)
       ON CONFLICT (actor_subject, idempotency_key) DO UPDATE SET route_fingerprint = EXCLUDED.route_fingerprint,
         request_hash = EXCLUDED.request_hash, response_status = EXCLUDED.response_status,
         response_body = EXCLUDED.response_body, created_at = EXCLUDED.created_at, expires_at = EXCLUDED.expires_at
         WHERE idempotency_records.expires_at <= $4::timestamptz
       RETURNING 1)
     SELECT (SELECT context_id FROM cx LIMIT 1) AS context_id,
            (SELECT count(*) FROM c)::int AS created_context,
            (SELECT count(*) FROM m)::int AS membership_changed`,
    [
      c.membershipId,
      c.classId,
      c.studentId,
      c.now,
      c.contextId,
      c.membershipEventId,
      c.contextEventId,
      c.literacyEventId,
      c.idempotency.key,
      c.idempotency.actorSubject,
      c.idempotency.routeFingerprint,
      c.idempotency.requestHash,
      JSON.stringify(c.idempotency.responseBody),
      c.idempotency.expiresAt,
      c.credentialId,
      c.fromState,
      c.literacyMode,
    ],
  );
  const r = rows[0];
  return {
    context_id: r?.context_id ?? null,
    created_context: Number(r?.created_context ?? 0),
    membership_changed: Number(r?.membership_changed ?? 0),
  };
}

// ---------------------------------------------------------------- contexts

export interface ContextSummaryRow extends LearningContextRow {
  class_name: string | null;
  teacher_name: string | null;
  last_active: boolean;
}

/** Контексти учня з назвою класу й викладачем (listContexts, ТЗ §5). */
export async function readStudentContexts(
  sql: SqlClient,
  studentId: string,
): Promise<ContextSummaryRow[]> {
  return sql.query<ContextSummaryRow>(
    `SELECT c.context_id, c.context_type, c.class_id, c.status, c.literacy_mode, c.placement_difficulty, c.opened_stage,
            c.state_version, k.name AS class_name, COALESCE(t.display_name, t.username) AS teacher_name,
            (p.last_active_context_id IS NOT DISTINCT FROM c.context_id) AS last_active
       FROM learning_contexts c
       JOIN user_profiles p ON p.user_id = c.student_id
       LEFT JOIN classes k ON k.class_id = c.class_id
       LEFT JOIN user_profiles t ON t.user_id = k.teacher_id
      WHERE c.student_id = $1
      ORDER BY c.created_at, c.context_id`,
    [studentId],
  );
}

// ---------------------------------------------------------------- teacher

export interface TeacherClassRow {
  class_id: string;
  name: string;
  description: string | null;
  academic_year: string | null;
  status: 'active' | 'archived';
  enrollment_open: boolean;
  state_version: string | number;
  student_count: number;
  word_count: number;
  categories: { slug: string; name_uk: string }[] | string;
  credential_id: string | null;
  credential_created_at: string | Date | null;
  token_ciphertext_b64: string | null;
  encryption_key_version: string | null;
}

/** Класи викладача з кількістю учнів і слів та активним credential (ciphertext — лише для показу викладачу, ТЗ §4.2). */
export async function readTeacherClasses(
  sql: SqlClient,
  teacherId: string,
  classId: string | null = null,
): Promise<TeacherClassRow[]> {
  return sql.query<TeacherClassRow>(
    `SELECT k.class_id, k.name, k.description, k.academic_year, k.status, k.enrollment_open, k.state_version,
            (SELECT count(*)::int FROM class_memberships m WHERE m.class_id = k.class_id AND m.state = 'active') AS student_count,
            (SELECT count(DISTINCT v.learning_item_id)::int
               FROM class_category_selections cs
               JOIN learning_item_categories lc ON lc.category_id = cs.category_id
               JOIN learning_item_versions v ON v.content_version_id = lc.content_version_id AND v.content_status = 'published'
              WHERE cs.class_id = k.class_id AND cs.active) AS word_count,
            COALESCE((SELECT jsonb_agg(jsonb_build_object('slug', c.slug, 'name_uk', c.name_uk) ORDER BY c.slug)
                        FROM class_category_selections cs JOIN categories c ON c.category_id = cs.category_id
                       WHERE cs.class_id = k.class_id AND cs.active), '[]'::jsonb) AS categories,
            j.credential_id, j.created_at AS credential_created_at,
            encode(j.token_ciphertext, 'base64') AS token_ciphertext_b64, j.encryption_key_version
       FROM classes k
       LEFT JOIN class_join_credentials j ON j.class_id = k.class_id AND j.status = 'active'
      WHERE k.teacher_id = $1 AND k.deleted_at IS NULL AND k.anonymized_at IS NULL
        AND ($2::uuid IS NULL OR k.class_id = $2::uuid)
      ORDER BY k.created_at, k.class_id`,
    [teacherId, classId],
  );
}

export interface CreateClassCommand {
  readonly classId: string;
  readonly teacherId: string;
  readonly name: string;
  readonly academicYear: string | null;
  readonly now: string;
  readonly eventId: string;
  readonly auditId: string;
  readonly idempotency: IdempotencyWrite;
}

/**
 * Новий клас викладача (ТЗ §4.1, §4.3; ERRATA E-38) одним оператором (ADR-0003): клас, налаштування, CLASS_CREATED,
 * audit, idempotency. Власний порожній список слів вибирається одразу: клас без жодної категорії вчив би всю базу.
 * false — клас із таким id уже є (одночасний повтор команди) або викладач має активний клас із такою назвою.
 */
export async function createClass(sql: SqlClient, c: CreateClassCommand): Promise<boolean> {
  const rows = await sql.query<{ created: number }>(
    `WITH k AS (
       INSERT INTO classes (class_id, teacher_id, name, academic_year, class_timezone, enrollment_mode, status,
         created_at, updated_at)
       SELECT $1, t.user_id, $3, $4, t.profile_timezone, 'automatic', 'active', $5, $5 FROM user_profiles t
        WHERE t.user_id = $2 AND t.role = 'teacher' AND t.teacher_status = 'active'
          AND NOT EXISTS (SELECT 1 FROM classes o
                           WHERE o.teacher_id = t.user_id AND o.status = 'active' AND o.deleted_at IS NULL
                             AND lower(o.name) = lower($3))
       ON CONFLICT (class_id) DO NOTHING
       RETURNING class_id, teacher_id, ${CLASS_WORDS_CATEGORY_SQL('class_id')} AS category_id,
         ${CLASS_WORDS_SLUG_SQL('class_id')} AS slug),
     cat AS (
       INSERT INTO categories (category_id, slug, name_uk) SELECT category_id, slug, 'Список викладача' FROM k RETURNING 1),
     sel AS (
       INSERT INTO class_category_selections (class_id, category_id) SELECT class_id, category_id FROM k RETURNING 1),
     st AS (
       INSERT INTO class_learning_settings (class_id, effective_at, updated_by)
       SELECT class_id, $5, teacher_id FROM k RETURNING class_id, daily_target_new_items, maximum_stage),
     ev AS (
       INSERT INTO domain_events (event_id, event_type, schema_version, occurred_at, actor_kind, actor_user_id,
         idempotency_key, aggregate_type, aggregate_id, state_version_after, payload)
       SELECT $6, 'CLASS_CREATED', 1, $5, 'user', $2, $8, 'class', k.class_id, 1,
         jsonb_build_object('class_id', k.class_id, 'teacher_id', k.teacher_id, 'config_snapshot',
           jsonb_build_object('name', $3::text, 'enrollment_mode', 'automatic', 'categories', jsonb_build_array(k.slug),
             'daily_target_new_items', st.daily_target_new_items, 'maximum_stage', st.maximum_stage))
         FROM k JOIN st USING (class_id) RETURNING 1),
     au AS (
       INSERT INTO audit_events (audit_event_id, actor_user_id, action, target_type, target_id, occurred_at, metadata)
       SELECT $7, $2, 'class.created', 'class', class_id, $5, jsonb_build_object('name', $3::text) FROM k RETURNING 1),
     i AS (
       INSERT INTO idempotency_records (actor_subject, idempotency_key, route_fingerprint, request_hash, response_status,
         response_body, created_at, expires_at)
       SELECT $9, $8, $10, $11, 201, $12::jsonb, $5, $13 FROM k
       ON CONFLICT (actor_subject, idempotency_key) DO UPDATE SET route_fingerprint = EXCLUDED.route_fingerprint,
         request_hash = EXCLUDED.request_hash, response_status = EXCLUDED.response_status,
         response_body = EXCLUDED.response_body, created_at = EXCLUDED.created_at, expires_at = EXCLUDED.expires_at
         WHERE idempotency_records.expires_at <= $5::timestamptz
       RETURNING 1)
     SELECT (SELECT count(*) FROM k)::int AS created`,
    [
      c.classId,
      c.teacherId,
      c.name,
      c.academicYear,
      c.now,
      c.eventId,
      c.auditId,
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

export interface RotateJoinCredentialCommand {
  readonly classId: string;
  readonly teacherId: string;
  readonly expectedStateVersion: number;
  readonly credentialId: string;
  readonly tokenHash: string;
  readonly tokenFingerprint: string;
  readonly ciphertextB64: string;
  readonly keyVersion: string;
  readonly now: string;
  readonly eventId: string;
  readonly auditId: string;
  readonly idempotency: IdempotencyWrite;
}

/**
 * Ротація посилання (ТЗ §4.2) одним оператором: клас +1 state_version (перевірка expected), старий active credential →
 * revoked з витертим ciphertext, новий active credential, JOIN_CREDENTIAL_ROTATED, audit, idempotency.
 * Вставка читає `old`, тож відкликання відбувається раніше за вставку (partial UNIQUE uq_class_active_join_credential).
 */
export async function rotateJoinCredential(
  sql: SqlClient,
  c: RotateJoinCredentialCommand,
): Promise<{ created: number; class_state_version: number | null }> {
  const rows = await sql.query<{ created: number; class_state_version: string | number | null }>(
    `WITH k AS (
       UPDATE classes SET state_version = state_version + 1, updated_at = $9
        WHERE class_id = $1 AND teacher_id = $2 AND state_version = $3 AND status = 'active'
          AND deleted_at IS NULL AND anonymized_at IS NULL
       RETURNING class_id, state_version),
     old AS (
       UPDATE class_join_credentials j SET status = 'revoked', token_ciphertext = NULL, encryption_key_version = NULL,
         revoked_at = $9, revoked_by = $2, state_version = j.state_version + 1
         FROM k WHERE j.class_id = k.class_id AND j.status = 'active'
       RETURNING j.credential_id),
     ins AS (
       INSERT INTO class_join_credentials (credential_id, class_id, token_hash, token_fingerprint, token_ciphertext,
         encryption_key_version, status, created_by, created_at)
       SELECT $4, k.class_id, $5, $6, decode($7, 'base64'), $8, 'active', $2, $9 FROM k LEFT JOIN old ON true
       RETURNING credential_id),
     ev AS (
       INSERT INTO domain_events (event_id, event_type, schema_version, occurred_at, actor_kind, actor_user_id,
         idempotency_key, aggregate_type, aggregate_id, state_version_before, state_version_after, payload)
       SELECT $10, 'JOIN_CREDENTIAL_ROTATED', 1, $9, 'user', $2, $12, 'class', k.class_id, $3, k.state_version,
         jsonb_build_object('class_id', k.class_id, 'old_credential_id', (SELECT credential_id FROM old LIMIT 1),
                            'new_credential_id', $4::uuid)
       FROM k JOIN ins ON true RETURNING 1),
     au AS (
       INSERT INTO audit_events (audit_event_id, actor_user_id, action, target_type, target_id, occurred_at, metadata)
       SELECT $11, $2, 'class.join_credential_rotated', 'class', k.class_id, $9,
         jsonb_build_object('old_credential_id', (SELECT credential_id FROM old LIMIT 1), 'new_credential_id', $4::uuid)
       FROM k JOIN ins ON true RETURNING 1),
     i AS (
       INSERT INTO idempotency_records (actor_subject, idempotency_key, route_fingerprint, request_hash, response_status,
         response_body, created_at, expires_at)
       SELECT $13, $12, $14, $15, 200, $16::jsonb, $9, $17 FROM ins
       ON CONFLICT (actor_subject, idempotency_key) DO UPDATE SET route_fingerprint = EXCLUDED.route_fingerprint,
         request_hash = EXCLUDED.request_hash, response_status = EXCLUDED.response_status,
         response_body = EXCLUDED.response_body, created_at = EXCLUDED.created_at, expires_at = EXCLUDED.expires_at
         WHERE idempotency_records.expires_at <= $9::timestamptz
       RETURNING 1)
     SELECT (SELECT count(*) FROM ins)::int AS created, (SELECT state_version FROM k) AS class_state_version`,
    [
      c.classId,
      c.teacherId,
      c.expectedStateVersion,
      c.credentialId,
      c.tokenHash,
      c.tokenFingerprint,
      c.ciphertextB64,
      c.keyVersion,
      c.now,
      c.eventId,
      c.auditId,
      c.idempotency.key,
      c.idempotency.actorSubject,
      c.idempotency.routeFingerprint,
      c.idempotency.requestHash,
      JSON.stringify(c.idempotency.responseBody),
      c.idempotency.expiresAt,
    ],
  );
  const r = rows[0];
  return {
    created: Number(r?.created ?? 0),
    class_state_version: r?.class_state_version == null ? null : Number(r.class_state_version),
  };
}

export interface ClassStudentRow {
  student_id: string;
  username: string;
  display_name: string | null;
  joined_at: string | Date;
  last_seen_at: string | Date | null;
  introduced: number;
  learning: number;
  green: number;
  needs_review: number;
}

/**
 * Прогрес активних учасників класу лише в класному контексті (ТЗ §5: Self-прогрес викладач не бачить).
 * Стани — ТЗ §9 (student_word_states.current_state).
 */
export async function readClassStudents(
  sql: SqlClient,
  classId: string,
): Promise<ClassStudentRow[]> {
  return sql.query<ClassStudentRow>(
    `SELECT p.user_id AS student_id, p.username, p.display_name, m.joined_at,
            max(s.last_seen) AS last_seen_at,
            count(s.learning_item_id)::int AS introduced,
            count(*) FILTER (WHERE s.current_state IN ('learning', 'ready_for_test', 'relearning', 'ready_for_retest'))::int AS learning,
            count(*) FILTER (WHERE s.current_state = 'green')::int AS green,
            count(*) FILTER (WHERE s.current_state IN ('suspect', 'yellow', 'fallen'))::int AS needs_review
       FROM class_memberships m
       JOIN user_profiles p ON p.user_id = m.student_id AND p.deleted_at IS NULL AND p.anonymized_at IS NULL
       LEFT JOIN learning_contexts c ON c.student_id = m.student_id AND c.class_id = m.class_id AND c.context_type = 'class'
       LEFT JOIN student_word_states s ON s.context_id = c.context_id AND s.current_state <> 'new'
      WHERE m.class_id = $1 AND m.state = 'active'
      GROUP BY p.user_id, p.username, p.display_name, m.joined_at
      ORDER BY lower(COALESCE(p.display_name, p.username)), p.user_id`,
    [classId],
  );
}

// ---------------------------------------------------------------- teacher: слова класу (ERRATA E-29, E-33)

/**
 * Власний набір слів класу — категорія зі slug `class-<class_id>` (ADR-0014 п. 6, E-33). Вибирає її лише цей клас,
 * тож зміна не зачіпає інші класи й спільні набори (напр. `design`). `id` — SQL-вираз id класу.
 */
const CLASS_WORDS_SLUG_SQL = (id: string) => `('class-' || (${id})::uuid::text)`;
/** Id цієї категорії — функція від id класу: дві одночасні команди створюють ту саму. */
const CLASS_WORDS_CATEGORY_SQL = (classId: string) =>
  `md5('class-words:' || ${classId}::text)::uuid`;

/** Слово бази або власне слово саме цього класу (E-36); `v` — learning_item_versions, `id` — SQL-вираз id класу. */
const OWN_OR_BASE_WORD_SQL = (id: string) =>
  `COALESCE(v.source_metadata->>'owner_class_id' = (${id})::uuid::text, true)`;

/** Слово опублікованої бази з ознаками медіа (ролі — content-tools media-seed, як ITEM_MEDIA_SQL). */
export interface TeacherWordRow {
  learning_item_id: string;
  english_form: string;
  ukrainian_meaning: string;
  part_of_speech: string | null;
  transcription: string | null;
  has_audio: boolean;
  has_image: boolean;
  in_class: boolean;
  /** Лише у власному наборі класу — викладач може прибрати (E-33). */
  removable: boolean;
  /** Слово створив викладач для цього класу (E-36). */
  own: boolean;
  accepted_answers: { lang?: string; value?: string }[] | string;
}

/**
 * Опубліковані слова; `$1` — клас: `in_class` — слово в активній категорії класу (ADR-0014 п. 6), як `word_count`.
 * `$2 = true` — лише слова класу (перелік у кабінеті), `false` — уся база (звіряння списку) разом із власними словами
 * цього класу, зокрема прибраними зі списку (E-36); власних слів інших класів немає.
 */
const TEACHER_WORDS_SQL = /* sql */ `
  WITH class_items AS (
    SELECT v.learning_item_id, bool_and(c.slug = ${CLASS_WORDS_SLUG_SQL('$1')}) AS removable
      FROM class_category_selections cs
      JOIN categories c ON c.category_id = cs.category_id
      JOIN learning_item_categories lc ON lc.category_id = cs.category_id
      JOIN learning_item_versions v ON v.content_version_id = lc.content_version_id AND v.content_status = 'published'
     WHERE cs.class_id = $1 AND cs.active
     GROUP BY v.learning_item_id)
  SELECT v.learning_item_id, v.english_form, v.ukrainian_meaning, se.part_of_speech,
         v.source_metadata->>'transcription' AS transcription,
         EXISTS (SELECT 1 FROM learning_item_version_assets la JOIN content_assets ca ON ca.asset_id = la.asset_id
                  WHERE la.content_version_id = v.content_version_id AND la.role = 'audio' AND ca.locale = 'en-GB') AS has_audio,
         EXISTS (SELECT 1 FROM learning_item_version_assets la
                  WHERE la.content_version_id = v.content_version_id AND la.role = 'image_primary') AS has_image,
         (ci.learning_item_id IS NOT NULL) AS in_class,
         COALESCE(ci.removable, false) AS removable,
         (v.source_metadata->>'owner_class_id' IS NOT NULL) AS own,
         v.accepted_answers
    FROM learning_item_versions v
    JOIN learning_items i ON i.learning_item_id = v.learning_item_id AND i.active
    LEFT JOIN senses se ON se.sense_id = i.sense_id
    LEFT JOIN class_items ci ON ci.learning_item_id = v.learning_item_id
   WHERE v.content_status = 'published' AND (NOT $2::boolean OR ci.learning_item_id IS NOT NULL)
     AND ${OWN_OR_BASE_WORD_SQL('$1')}
   ORDER BY lower(v.english_form), v.english_form, v.ukrainian_meaning, v.learning_item_id`;

export async function readTeacherWords(
  sql: SqlClient,
  classId: string,
  onlyClass: boolean,
): Promise<TeacherWordRow[]> {
  return sql.query<TeacherWordRow>(TEACHER_WORDS_SQL, [classId, onlyClass]);
}

/** Рівень слова викладач не задає: середній — список класу за складністю не фільтрується (E-31), час питання звичайний. */
const OWN_WORD_DIFFICULTY = 2;

/** Нове слово класу (E-36). Усі id — функція від класу, слова й перекладу (application/own-word.ts). */
export interface NewClassWord {
  readonly learning_item_id: string;
  readonly content_version_id: string;
  readonly sense_id: string;
  readonly lexeme_id: string;
  readonly english_form: string;
  readonly normalized_form: string;
  readonly ukrainian_meaning: string;
  readonly accepted_answers: readonly { lang: 'uk'; value: string }[];
}

export interface ChangeClassWordsCommand {
  readonly classId: string;
  readonly teacherId: string;
  readonly add: readonly string[];
  readonly remove: readonly string[];
  readonly create: readonly NewClassWord[];
  readonly now: string;
  readonly eventId: string;
  readonly auditId: string;
  readonly idempotency: Omit<IdempotencyWrite, 'responseBody'>;
}

/**
 * Зміна слів класу (E-33; ТЗ §4.1, EC-CLASS-015, EC-WORD-015) одним оператором (ADR-0003): власна категорія класу і її
 * вибір (за першого додавання), прив'язки опублікованих слів, CLASS_LEARNING_SETTINGS_CHANGED, audit, idempotency.
 * - додається лише опубліковане активне слово, якого в класі ще немає;
 * - прибирається лише прив'язка власного набору. Стани, історія й відкриті блоки учнів не змінюються: зміна діє на
 *   майбутній підбір (ТЗ §20: snapshot активного блоку не перебудовується).
 * Id категорії — функція від id класу: два одночасні перші додавання створюють ту саму категорію.
 * - `create` (E-36) — нове слово лише цього класу: власник назавжди в `source_metadata.owner_class_id`, тож інші класи й
 *   учні без класу його не бачать навіть після вилучення (visibleWordSql). Публікує сам викладач — виняток із правила
 *   двох осіб (ТЗ §24.5) з `publish_override_reason`. Однакові id двох одночасних команд — одне слово, не два.
 * - `voice` (E-37) — якщо таке написання вже озвучено, нове слово одразу отримує цей звук; решта чекає в черзі.
 * null — клас не цього викладача або не активний.
 */
export async function changeClassWords(
  sql: SqlClient,
  c: ChangeClassWordsCommand,
): Promise<{ class_id: string; added: string[]; removed: string[]; created: string[] } | null> {
  const rows = await sql.query<{ body: unknown }>(
    `WITH k AS (
       SELECT class_id, ${CLASS_WORDS_CATEGORY_SQL('class_id')} AS category_id FROM classes
        WHERE class_id = $1 AND teacher_id = $2 AND status = 'active' AND deleted_at IS NULL AND anonymized_at IS NULL
        FOR UPDATE),
     nw AS (
       SELECT k.class_id, x.* FROM k CROSS JOIN jsonb_to_recordset($13::jsonb) AS x(
         learning_item_id uuid, content_version_id uuid, sense_id uuid, lexeme_id uuid,
         english_form text, normalized_form text, ukrainian_meaning text, accepted_answers jsonb)),
     nl AS (
       INSERT INTO lexemes (lexeme_id, english_form, normalized_form, created_at)
       SELECT lexeme_id, english_form, normalized_form, $5 FROM nw ON CONFLICT DO NOTHING RETURNING 1),
     ns AS (
       INSERT INTO senses (sense_id, lexeme_id, sense_key, gloss_uk)
       SELECT sense_id, lexeme_id, 'class:' || class_id::text || ':' || learning_item_id::text, ukrainian_meaning FROM nw
       ON CONFLICT DO NOTHING RETURNING 1),
     ni AS (
       INSERT INTO learning_items (learning_item_id, sense_id, item_type, created_at)
       SELECT learning_item_id, sense_id, 'single_word', $5 FROM nw ON CONFLICT DO NOTHING RETURNING learning_item_id),
     nv AS (
       INSERT INTO learning_item_versions (content_version_id, learning_item_id, version_no, content_status, english_form,
         ukrainian_meaning, learning_stage_required, difficulty_level, accepted_answers, assessment_eligible,
         source_metadata, created_by, last_substantive_editor_id, published_by, publish_override_reason, published_at,
         created_at)
       SELECT nw.content_version_id, nw.learning_item_id, 1, 'published', nw.english_form, nw.ukrainian_meaning, 1,
         ${OWN_WORD_DIFFICULTY}, nw.accepted_answers, false,
         jsonb_build_object('owner_class_id', nw.class_id::text, 'publication', 'class-teacher'),
         $2, $2, $2, 'E-36: teacher-confirmed word visible to own class only', $5, $5
         FROM nw JOIN ni USING (learning_item_id)
       RETURNING content_version_id, learning_item_id, english_form),
     voice AS (
       INSERT INTO learning_item_version_assets (content_version_id, asset_id, role)
       SELECT a.content_version_id, a.asset_id, 'audio'
         FROM (SELECT nv.content_version_id, ${approvedVoiceSql('nv.english_form')} AS asset_id FROM nv) a
        WHERE a.asset_id IS NOT NULL
       RETURNING 1),
     want AS (
       SELECT content_version_id, learning_item_id FROM nv
       UNION ALL
       SELECT v.content_version_id, v.learning_item_id
         FROM k JOIN learning_item_versions v ON v.learning_item_id = ANY($3::uuid[]) AND v.content_status = 'published'
         JOIN learning_items i ON i.learning_item_id = v.learning_item_id AND i.active
        WHERE ${OWN_OR_BASE_WORD_SQL('k.class_id')}
          AND NOT EXISTS (SELECT 1 FROM class_category_selections cs
                            JOIN learning_item_categories lc ON lc.category_id = cs.category_id
                           WHERE cs.class_id = k.class_id AND cs.active AND lc.content_version_id = v.content_version_id)),
     cat AS (
       INSERT INTO categories (category_id, slug, name_uk)
       SELECT k.category_id, ${CLASS_WORDS_SLUG_SQL('k.class_id')}, 'Список викладача' FROM k
        WHERE EXISTS (SELECT 1 FROM want)
       ON CONFLICT DO NOTHING RETURNING 1),
     sel AS (
       INSERT INTO class_category_selections (class_id, category_id)
       SELECT k.class_id, k.category_id FROM k WHERE EXISTS (SELECT 1 FROM want)
       ON CONFLICT (class_id, category_id) DO UPDATE SET active = true RETURNING 1),
     ins AS (
       INSERT INTO learning_item_categories (content_version_id, category_id)
       SELECT want.content_version_id, k.category_id FROM want CROSS JOIN k
       ON CONFLICT DO NOTHING RETURNING content_version_id),
     del AS (
       DELETE FROM learning_item_categories lc USING k, learning_item_versions v
        WHERE lc.category_id = k.category_id AND v.content_version_id = lc.content_version_id
          AND v.learning_item_id = ANY($4::uuid[])
       RETURNING v.learning_item_id),
     res AS (
       SELECT k.class_id,
              COALESCE((SELECT jsonb_agg(w.learning_item_id ORDER BY w.learning_item_id)
                          FROM ins JOIN want w USING (content_version_id)), '[]'::jsonb) AS added,
              COALESCE((SELECT jsonb_agg(DISTINCT d.learning_item_id) FROM del d), '[]'::jsonb) AS removed,
              COALESCE((SELECT jsonb_agg(nv.learning_item_id ORDER BY nv.learning_item_id) FROM nv), '[]'::jsonb) AS created
         FROM k),
     st AS (
       INSERT INTO class_learning_settings (class_id, effective_at, updated_by)
       SELECT class_id, $5, $2 FROM res WHERE added <> '[]'::jsonb OR removed <> '[]'::jsonb
       ON CONFLICT (class_id) DO UPDATE SET state_version = class_learning_settings.state_version + 1,
         effective_at = EXCLUDED.effective_at, updated_by = EXCLUDED.updated_by
       RETURNING state_version),
     ev AS (
       INSERT INTO domain_events (event_id, event_type, schema_version, occurred_at, actor_kind, actor_user_id,
         idempotency_key, aggregate_type, aggregate_id, state_version_before, state_version_after, payload)
       SELECT $6, 'CLASS_LEARNING_SETTINGS_CHANGED', 1, $5, 'user', $2, $8, 'class', res.class_id,
         st.state_version - 1, st.state_version,
         jsonb_build_object('class_id', res.class_id, 'old_settings_version', st.state_version - 1,
           'new_settings_version', st.state_version, 'changed_fields', jsonb_build_array('words'), 'actor_id', $2::uuid)
       FROM res CROSS JOIN st RETURNING 1),
     au AS (
       INSERT INTO audit_events (audit_event_id, actor_user_id, action, target_type, target_id, occurred_at, metadata)
       SELECT $7, $2, 'class.words_changed', 'class', res.class_id, $5,
         jsonb_build_object('added', res.added, 'removed', res.removed, 'created', res.created)
       FROM res CROSS JOIN st RETURNING 1),
     i AS (
       INSERT INTO idempotency_records (actor_subject, idempotency_key, route_fingerprint, request_hash, response_status,
         response_body, created_at, expires_at)
       SELECT $9, $8, $10, $11, 200, to_jsonb(res), $5, $12 FROM res
       ON CONFLICT (actor_subject, idempotency_key) DO UPDATE SET route_fingerprint = EXCLUDED.route_fingerprint,
         request_hash = EXCLUDED.request_hash, response_status = EXCLUDED.response_status,
         response_body = EXCLUDED.response_body, created_at = EXCLUDED.created_at, expires_at = EXCLUDED.expires_at
         WHERE idempotency_records.expires_at <= $5::timestamptz
       RETURNING 1)
     SELECT to_jsonb(res) AS body FROM res`,
    [
      c.classId,
      c.teacherId,
      [...c.add],
      [...c.remove],
      c.now,
      c.eventId,
      c.auditId,
      c.idempotency.key,
      c.idempotency.actorSubject,
      c.idempotency.routeFingerprint,
      c.idempotency.requestHash,
      c.idempotency.expiresAt,
      JSON.stringify(c.create),
    ],
  );
  const body = rows[0]?.body;
  if (body == null) return null;
  return (typeof body === 'string' ? JSON.parse(body) : body) as {
    class_id: string;
    added: string[];
    removed: string[];
    created: string[];
  };
}
