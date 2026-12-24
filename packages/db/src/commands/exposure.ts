import type { SqlClient } from '../sql';

export interface ExposureTarget {
  block_id: string;
  block_state: string;
  context_id: string;
  student_id: string;
  learning_item_id: string;
  content_version_id: string;
  current_state: string | null;
  exposure_count: number;
  has_audio: boolean;
  has_image: boolean;
  /** Чи вже був qualified exposure з картки для цього item у контексті (ТЗ §8.5: картка ≤ 1). */
  card_used: boolean;
  /** Чи вже використано цей interaction_token (INV-020). */
  token_used: boolean;
}

/** Блок, що належить учню, і item у ньому — для перевірки факту контакту. Один оператор. */
export async function readExposureTarget(
  sql: SqlClient,
  authSubject: string,
  blockId: string,
  learningItemId: string,
  interactionToken: string,
): Promise<ExposureTarget | null> {
  const rows = await sql.query<ExposureTarget>(
    `SELECT b.block_id, b.state AS block_state, b.context_id, c.student_id, bi.learning_item_id, bi.content_version_id,
            s.current_state, COALESCE(s.exposure_count, 0) AS exposure_count,
            EXISTS (SELECT 1 FROM learning_item_version_assets a JOIN content_assets ca ON ca.asset_id = a.asset_id
                     WHERE a.content_version_id = bi.content_version_id AND ca.asset_type = 'audio' AND a.role = 'audio') AS has_audio,
            EXISTS (SELECT 1 FROM learning_item_version_assets a JOIN content_assets ca ON ca.asset_id = a.asset_id
                     WHERE a.content_version_id = bi.content_version_id AND ca.asset_type = 'image' AND a.role = 'image_primary') AS has_image,
            EXISTS (SELECT 1 FROM exposure_events e WHERE e.context_id = b.context_id
                       AND e.learning_item_id = bi.learning_item_id AND e.source_type = 'card' AND e.qualified) AS card_used,
            EXISTS (SELECT 1 FROM exposure_events e WHERE e.interaction_token = $4) AS token_used
       FROM learning_blocks b
       JOIN learning_contexts c ON c.context_id = b.context_id
       JOIN user_profiles p ON p.user_id = c.student_id
       JOIN learning_block_items bi ON bi.block_id = b.block_id AND bi.learning_item_id = $3
       LEFT JOIN student_word_states s ON s.context_id = b.context_id AND s.learning_item_id = bi.learning_item_id
      WHERE b.block_id = $1 AND p.auth_subject = $2`,
    [blockId, authSubject, learningItemId, interactionToken],
  );
  return rows[0] ?? null;
}

export interface RecordExposureCommand {
  readonly exposureEventId: string;
  readonly eventId: string;
  readonly target: ExposureTarget;
  readonly interactionToken: string;
  readonly now: string;
  readonly clientOccurredAt: string | null;
  /** Модальності, що зараховуються (лише ті, що є в item): `card`, `audio`, `image`. */
  readonly countAudio: boolean;
  readonly countImage: boolean;
  readonly payload: unknown;
  readonly idempotency: {
    readonly actorSubject: string;
    readonly key: string;
    readonly routeFingerprint: string;
    readonly requestHash: string;
    readonly expiresAt: string;
  };
}

/**
 * Один атомарний оператор (ADR-0003, INV-022) для **qualified** показу картки: exposure_event
 * (UNIQUE interaction_token, INV-020; одна qualified картка на item) → лічильники StudentWordState (лише в LEARNING)
 * → подія EXPOSURE_RECORDED (Arch App G) → idempotency-запис з відповіддю.
 * Відхилені факти не пишуться й не витрачають токен: дитина, що перемкнула вкладку, може переглянути картку знову.
 * Повертає `null`, якщо токен уже використано паралельним запитом або слово вже не в LEARNING.
 */
export async function insertExposure(
  sql: SqlClient,
  c: RecordExposureCommand,
): Promise<{ exposure_count: number; response: unknown } | null> {
  const rows = await sql.query<{ exposure_count: number; response: unknown }>(
    `WITH x AS (
       INSERT INTO exposure_events (exposure_event_id, context_id, block_id, learning_item_id, content_version_id,
         interaction_token, source_type, source_id, modality, qualified, rejection_reason, event_payload,
         server_occurred_at, client_occurred_at)
       SELECT $1, $2, $3::uuid, $4, $5, $6, 'card', CAST($3::uuid AS text), 'card', true, NULL, $7::jsonb, $8, $9
        WHERE EXISTS (SELECT 1 FROM student_word_states WHERE context_id = $2 AND learning_item_id = $4
                         AND current_state = 'learning')
          AND NOT EXISTS (SELECT 1 FROM exposure_events WHERE context_id = $2 AND learning_item_id = $4
                             AND source_type = 'card' AND qualified)
       ON CONFLICT (interaction_token) DO NOTHING
       RETURNING exposure_event_id),
     ws AS (
       UPDATE student_word_states SET
         exposure_count = exposure_count + 1,
         exposure_by_mode = exposure_by_mode
           || jsonb_build_object('card', COALESCE((exposure_by_mode->>'card')::int, 0) + 1)
           || CASE WHEN $10::boolean THEN jsonb_build_object('audio', COALESCE((exposure_by_mode->>'audio')::int, 0) + 1)
                   ELSE '{}'::jsonb END
           || CASE WHEN $11::boolean THEN jsonb_build_object('image', COALESCE((exposure_by_mode->>'image')::int, 0) + 1)
                   ELSE '{}'::jsonb END,
         last_seen = $8, state_version = state_version + 1
       WHERE context_id = $2 AND learning_item_id = $4 AND current_state = 'learning'
         AND EXISTS (SELECT 1 FROM x)
       RETURNING exposure_count),
     resp AS (
       SELECT ws.exposure_count, jsonb_build_object('exposure_event_id', x.exposure_event_id,
                'learning_item_id', $4::uuid, 'qualified', true, 'rejection_reason', NULL,
                'exposure_count', ws.exposure_count) AS body
         FROM x, ws),
     ev AS (
       INSERT INTO domain_events (event_id, event_type, schema_version, occurred_at, actor_kind, actor_user_id,
         context_id, idempotency_key, aggregate_type, aggregate_id, content_version_id, payload)
       SELECT $12, 'EXPOSURE_RECORDED', 1, $8, 'user', $13, $2, $14, 'student_word_state', $4, $5,
              jsonb_build_object('interaction_token', $6::uuid, 'item_id', $4::uuid, 'content_version_id', $5::uuid,
                                 'source_type', 'card', 'qualified', true)
                || $7::jsonb
         FROM x RETURNING 1),
     i AS (
       INSERT INTO idempotency_records (actor_subject, idempotency_key, route_fingerprint, request_hash, response_status,
         response_body, created_at, expires_at)
       SELECT $15, $14, $16, $17, 200, resp.body, $8, $18 FROM resp
       ON CONFLICT (actor_subject, idempotency_key) DO UPDATE SET route_fingerprint = EXCLUDED.route_fingerprint,
         request_hash = EXCLUDED.request_hash, response_status = EXCLUDED.response_status,
         response_body = EXCLUDED.response_body, created_at = EXCLUDED.created_at, expires_at = EXCLUDED.expires_at
         WHERE idempotency_records.expires_at <= $8::timestamptz
       RETURNING 1)
     SELECT exposure_count, body AS response FROM resp`,
    [
      c.exposureEventId,
      c.target.context_id,
      c.target.block_id,
      c.target.learning_item_id,
      c.target.content_version_id,
      c.interactionToken,
      JSON.stringify(c.payload),
      c.now,
      c.clientOccurredAt,
      c.countAudio,
      c.countImage,
      c.eventId,
      c.target.student_id,
      c.idempotency.key,
      c.idempotency.actorSubject,
      c.idempotency.routeFingerprint,
      c.idempotency.requestHash,
      c.idempotency.expiresAt,
    ],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    exposure_count: Number(r.exposure_count),
    response: typeof r.response === 'string' ? JSON.parse(r.response) : r.response,
  };
}

// ---------------------------------------------------------------- ігрові факти (game-evidence-v1, ADR-0009 §1–§2)

export interface GameExposureTarget {
  block_id: string;
  block_state: string;
  context_id: string;
  student_id: string;
  learning_item_id: string;
  /** Чи належить content_version цьому item (Shared §2: ідентичність одиниці). */
  version_ok: boolean;
  current_state: string | null;
  exposure_count: number;
  exposure_by_mode: Record<string, number> | string;
  has_audio: boolean;
  has_image: boolean;
  token_used: boolean;
  /** Час останнього qualified exposure цього item у контексті (ТЗ §8.5, правило інтервалу). */
  last_exposure_at: string | null;
  /** Скільки інших item мали qualified exposure після нього. */
  other_items_since: number;
  /** Скільки слів блоку зараз вчаться (LEARNING); знайомі слова-доповнення сюди не входять (ERRATA E-35). */
  learning_in_block: number;
  /** Чи вже зараховано ігровий показ цього item у цьому блоці. */
  shown_in_block: boolean;
  /** Різні LEARN-ігри, що вже дали qualified exposure цьому item (§8.5 «щонайменше у 2 різних іграх»). */
  games: string[] | string | null;
}

/**
 * Активний блок учня (місце, де йде LEARN-сесія) і item, уже введений у цьому контексті. Item може бути не з блоку:
 * Lane Runner / Platform Jump / Word Wheels працюють і з відомими словами (GAME-03 §2.1, ADR-0009 §5). Один оператор.
 */
export async function readGameExposureTarget(
  sql: SqlClient,
  input: {
    authSubject: string;
    blockId: string;
    learningItemId: string;
    contentVersionId: string;
    interactionToken: string;
  },
): Promise<GameExposureTarget | null> {
  const rows = await sql.query<GameExposureTarget>(
    `WITH last AS (
       SELECT max(e.server_occurred_at) AS at FROM exposure_events e
         JOIN learning_blocks b ON b.context_id = e.context_id
        WHERE b.block_id = $1 AND e.learning_item_id = $3 AND e.qualified)
     SELECT b.block_id, b.state AS block_state, b.context_id, c.student_id, s.learning_item_id,
            EXISTS (SELECT 1 FROM learning_item_versions v
                     WHERE v.content_version_id = $4 AND v.learning_item_id = s.learning_item_id) AS version_ok,
            s.current_state, s.exposure_count, s.exposure_by_mode,
            EXISTS (SELECT 1 FROM learning_item_version_assets a JOIN content_assets ca ON ca.asset_id = a.asset_id
                     WHERE a.content_version_id = $4 AND ca.asset_type = 'audio') AS has_audio,
            EXISTS (SELECT 1 FROM learning_item_version_assets a JOIN content_assets ca ON ca.asset_id = a.asset_id
                     WHERE a.content_version_id = $4 AND ca.asset_type = 'image') AS has_image,
            EXISTS (SELECT 1 FROM exposure_events e WHERE e.interaction_token = $5) AS token_used,
            (SELECT at FROM last) AS last_exposure_at,
            (SELECT count(DISTINCT e.learning_item_id) FROM exposure_events e
              WHERE e.context_id = b.context_id AND e.qualified AND e.learning_item_id <> s.learning_item_id
                AND e.server_occurred_at > (SELECT at FROM last)) AS other_items_since,
            (SELECT count(*) FROM learning_block_items bi
               JOIN student_word_states bs ON bs.context_id = b.context_id AND bs.learning_item_id = bi.learning_item_id
              WHERE bi.block_id = b.block_id AND bs.current_state = 'learning') AS learning_in_block,
            EXISTS (SELECT 1 FROM exposure_events e
                     WHERE e.block_id = b.block_id AND e.learning_item_id = s.learning_item_id
                       AND e.source_type = 'game' AND e.qualified) AS shown_in_block,
            (SELECT array_agg(DISTINCT e.source_id) FROM exposure_events e
              WHERE e.context_id = b.context_id AND e.learning_item_id = s.learning_item_id
                AND e.source_type = 'game' AND e.qualified) AS games
       FROM learning_blocks b
       JOIN learning_contexts c ON c.context_id = b.context_id
       JOIN user_profiles p ON p.user_id = c.student_id
       JOIN student_word_states s ON s.context_id = b.context_id AND s.learning_item_id = $3
      WHERE b.block_id = $1 AND p.auth_subject = $2`,
    [
      input.blockId,
      input.authSubject,
      input.learningItemId,
      input.contentVersionId,
      input.interactionToken,
    ],
  );
  return rows[0] ?? null;
}

export interface RecordGameExposureCommand {
  readonly exposureEventId: string;
  readonly eventId: string;
  readonly stateEventId: string;
  readonly target: GameExposureTarget;
  readonly contentVersionId: string;
  readonly interactionToken: string;
  readonly gameId: string;
  readonly modality: string;
  /** Ключі exposure_by_mode, які збільшуються на 1 (`game`, `ua_led`/`en_led`/`pair`, `image`, `audio`). */
  readonly modes: readonly string[];
  /** Після цього exposure item виконує всі умови ТЗ §8.5 → learning → ready_for_test (§20.4). */
  readonly becomesReady: boolean;
  readonly now: string;
  readonly clientOccurredAt: string | null;
  readonly payload: unknown;
  readonly idempotency: RecordExposureCommand['idempotency'];
}

/**
 * Один атомарний оператор (ADR-0003, INV-022) для **qualified** ігрового факту: exposure_event (UNIQUE interaction_token,
 * INV-020) → лічильники StudentWordState (лише в LEARNING) і, якщо умови §8.5 виконано, перехід у READY_FOR_TEST →
 * події EXPOSURE_RECORDED і WORD_STATE_CHANGED (Arch App G) → idempotency-запис. Відхилені факти не пишуться.
 * Повертає `null`, якщо токен уже використано паралельним запитом або слово вже не в LEARNING.
 */
export async function insertGameExposure(
  sql: SqlClient,
  c: RecordGameExposureCommand,
): Promise<{ exposure_count: number; response: unknown } | null> {
  const rows = await sql.query<{ exposure_count: number; response: unknown }>(
    `WITH x AS (
       INSERT INTO exposure_events (exposure_event_id, context_id, block_id, learning_item_id, content_version_id,
         interaction_token, source_type, source_id, modality, qualified, rejection_reason, event_payload,
         server_occurred_at, client_occurred_at)
       SELECT $1, $2, $3::uuid, $4, $5, $6, 'game', $7, $8, true, NULL, $9::jsonb, $10, $11
        WHERE EXISTS (SELECT 1 FROM student_word_states WHERE context_id = $2 AND learning_item_id = $4
                         AND current_state = 'learning')
       ON CONFLICT (interaction_token) DO NOTHING
       RETURNING exposure_event_id),
     ws AS (
       UPDATE student_word_states SET
         exposure_count = exposure_count + 1,
         exposure_by_mode = exposure_by_mode || (
           SELECT COALESCE(jsonb_object_agg(m, COALESCE((exposure_by_mode->>m)::int, 0) + 1), '{}'::jsonb)
             FROM unnest($12::text[]) AS m),
         current_state = CASE WHEN $13::boolean THEN 'ready_for_test' ELSE current_state END,
         queue_entered_at = CASE WHEN $13::boolean THEN $10::timestamptz ELSE queue_entered_at END,
         last_seen = $10, state_version = state_version + 1
       WHERE context_id = $2 AND learning_item_id = $4 AND current_state = 'learning'
         AND EXISTS (SELECT 1 FROM x)
       RETURNING exposure_count, current_state),
     resp AS (
       SELECT ws.exposure_count, jsonb_build_object('exposure_event_id', x.exposure_event_id,
                'learning_item_id', $4::uuid, 'qualified', true, 'rejection_reason', NULL,
                'exposure_count', ws.exposure_count, 'ready_for_test', ws.current_state = 'ready_for_test') AS body
         FROM x, ws),
     ev AS (
       INSERT INTO domain_events (event_id, event_type, schema_version, occurred_at, actor_kind, actor_user_id,
         context_id, idempotency_key, aggregate_type, aggregate_id, content_version_id, payload)
       SELECT $14, 'EXPOSURE_RECORDED', 1, $10, 'user', $15, $2, $16, 'student_word_state', $4, $5,
              jsonb_build_object('interaction_token', $6::uuid, 'item_id', $4::uuid, 'content_version_id', $5::uuid,
                                 'source_type', 'game', 'qualified', true, 'game_id', $7::text)
         FROM x RETURNING 1),
     sc AS (
       INSERT INTO domain_events (event_id, event_type, schema_version, occurred_at, actor_kind, actor_user_id,
         context_id, idempotency_key, aggregate_type, aggregate_id, content_version_id, payload)
       SELECT $17, 'WORD_STATE_CHANGED', 1, $10, 'user', $15, $2, NULL, 'student_word_state', $4, $5,
              jsonb_build_object('context_id', $2::uuid, 'item_id', $4::uuid, 'from_state', 'learning',
                                 'to_state', 'ready_for_test', 'reason', 'readiness_met')
         FROM ws WHERE ws.current_state = 'ready_for_test' RETURNING 1),
     i AS (
       INSERT INTO idempotency_records (actor_subject, idempotency_key, route_fingerprint, request_hash, response_status,
         response_body, created_at, expires_at)
       SELECT $18, $16, $19, $20, 200, resp.body, $10, $21 FROM resp
       ON CONFLICT (actor_subject, idempotency_key) DO UPDATE SET route_fingerprint = EXCLUDED.route_fingerprint,
         request_hash = EXCLUDED.request_hash, response_status = EXCLUDED.response_status,
         response_body = EXCLUDED.response_body, created_at = EXCLUDED.created_at, expires_at = EXCLUDED.expires_at
         WHERE idempotency_records.expires_at <= $10::timestamptz
       RETURNING 1)
     SELECT exposure_count, body AS response FROM resp`,
    [
      c.exposureEventId,
      c.target.context_id,
      c.target.block_id,
      c.target.learning_item_id,
      c.contentVersionId,
      c.interactionToken,
      c.gameId,
      c.modality,
      JSON.stringify(c.payload),
      c.now,
      c.clientOccurredAt,
      c.modes,
      c.becomesReady,
      c.eventId,
      c.target.student_id,
      c.idempotency.key,
      c.stateEventId,
      c.idempotency.actorSubject,
      c.idempotency.routeFingerprint,
      c.idempotency.requestHash,
      c.idempotency.expiresAt,
    ],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    exposure_count: Number(r.exposure_count),
    response: typeof r.response === 'string' ? JSON.parse(r.response) : r.response,
  };
}
