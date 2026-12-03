import type { SqlClient } from '../sql';

/**
 * D-52 / ERRATA E-27: «Які слова ти вчив?» після гри блоку. Блок учня з його словами: стан слова і чи показала його
 * гра цього блоку (qualified ігровий показ із `block_id` блоку — правило READINESS_V2: один qualified показ у грі).
 */
export interface BlockRecallTarget {
  block_id: string;
  block_state: string;
  context_id: string;
  student_id: string;
  items: { learning_item_id: string; current_state: string | null; shown: boolean }[];
}

export async function readBlockRecallTarget(
  sql: SqlClient,
  input: { authSubject: string; blockId: string },
): Promise<BlockRecallTarget | null> {
  const rows = await sql.query<BlockRecallTarget>(
    `SELECT b.block_id, b.state AS block_state, b.context_id, c.student_id,
            COALESCE((SELECT jsonb_agg(jsonb_build_object(
                'learning_item_id', bi.learning_item_id,
                'current_state', s.current_state,
                'shown', EXISTS (SELECT 1 FROM exposure_events e
                                  WHERE e.block_id = b.block_id AND e.learning_item_id = bi.learning_item_id
                                    AND e.source_type = 'game' AND e.qualified))
                ORDER BY bi.position)
               FROM learning_block_items bi
               LEFT JOIN student_word_states s
                 ON s.context_id = b.context_id AND s.learning_item_id = bi.learning_item_id
              WHERE bi.block_id = b.block_id), '[]'::jsonb) AS items
       FROM learning_blocks b
       JOIN learning_contexts c ON c.context_id = b.context_id
       JOIN user_profiles p ON p.user_id = c.student_id
      WHERE b.block_id = $1 AND p.auth_subject = $2`,
    [input.blockId, input.authSubject],
  );
  const r = rows[0];
  if (!r) return null;
  const items = typeof r.items === 'string' ? (JSON.parse(r.items) as typeof r.items) : r.items;
  return { ...r, items };
}

export interface RecordBlockRecallCommand {
  readonly target: BlockRecallTarget;
  readonly now: string;
  readonly recallVersion: string;
  readonly gameId: string;
  readonly selectedItemIds: readonly string[];
  readonly passed: boolean;
  readonly correct: number;
  readonly need: number;
  /** Слова, що стають READY_FOR_TEST (лише якщо `passed`): LEARNING і показані грою цього блоку. */
  readonly readyItemIds: readonly string[];
  readonly recallEventId: string;
  /** По одній події WORD_STATE_CHANGED на слово з `readyItemIds`, у тому ж порядку. */
  readonly stateEventIds: readonly string[];
  readonly idempotency: {
    readonly actorSubject: string;
    readonly key: string;
    readonly routeFingerprint: string;
    readonly requestHash: string;
    readonly expiresAt: string;
  };
}

/**
 * Один атомарний оператор (ADR-0003, INV-022): [гру зараховано → слова LEARNING → READY_FOR_TEST (§20.4) і події
 * WORD_STATE_CHANGED] → подія LEARN_RECALL_SUBMITTED (E-27) → idempotency-запис. Не зараховано — лише подія: стан
 * слів не змінюється, блок лишається відкритим.
 */
export async function insertBlockRecall(
  sql: SqlClient,
  c: RecordBlockRecallCommand,
): Promise<{ response: unknown }> {
  const rows = await sql.query<{ response: unknown }>(
    `WITH ready AS (
       SELECT * FROM unnest($1::uuid[], $2::uuid[]) AS t(learning_item_id, event_id)),
     ws AS (
       UPDATE student_word_states s SET current_state = 'ready_for_test', queue_entered_at = $3::timestamptz,
              last_seen = $3::timestamptz, state_version = s.state_version + 1
         FROM ready
        WHERE $4::boolean AND s.context_id = $5 AND s.learning_item_id = ready.learning_item_id
          AND s.current_state = 'learning'
       RETURNING s.learning_item_id, ready.event_id),
     sc AS (
       INSERT INTO domain_events (event_id, event_type, schema_version, occurred_at, actor_kind, actor_user_id,
         context_id, idempotency_key, aggregate_type, aggregate_id, content_version_id, payload)
       SELECT ws.event_id, 'WORD_STATE_CHANGED', 1, $3, 'user', $6, $5, NULL, 'student_word_state',
              ws.learning_item_id,
              (SELECT bi.content_version_id FROM learning_block_items bi
                WHERE bi.block_id = $7 AND bi.learning_item_id = ws.learning_item_id),
              jsonb_build_object('context_id', $5::uuid, 'item_id', ws.learning_item_id, 'from_state', 'learning',
                                 'to_state', 'ready_for_test', 'reason', 'readiness_met', 'block_id', $7::uuid)
         FROM ws RETURNING 1),
     resp AS (
       SELECT jsonb_build_object('block_id', $7::uuid, 'recall_version', $8::text, 'passed', $4::boolean,
                'correct_count', $9::int, 'need', $10::int,
                'ready_item_ids', COALESCE((SELECT jsonb_agg(learning_item_id ORDER BY learning_item_id) FROM ws),
                                           '[]'::jsonb)) AS body),
     ev AS (
       INSERT INTO domain_events (event_id, event_type, schema_version, occurred_at, actor_kind, actor_user_id,
         context_id, idempotency_key, aggregate_type, aggregate_id, payload)
       SELECT $11, 'LEARN_RECALL_SUBMITTED', 1, $3, 'user', $6, $5, $12, 'learning_block', $7,
              jsonb_build_object('block_id', $7::uuid, 'game_id', $13::text, 'recall_version', $8::text,
                                 'selected_item_ids', to_jsonb($14::uuid[]), 'passed', $4::boolean,
                                 'correct_count', $9::int, 'need', $10::int)
       RETURNING 1),
     i AS (
       INSERT INTO idempotency_records (actor_subject, idempotency_key, route_fingerprint, request_hash, response_status,
         response_body, created_at, expires_at)
       SELECT $15, $12, $16, $17, 200, resp.body, $3, $18 FROM resp
       ON CONFLICT (actor_subject, idempotency_key) DO UPDATE SET route_fingerprint = EXCLUDED.route_fingerprint,
         request_hash = EXCLUDED.request_hash, response_status = EXCLUDED.response_status,
         response_body = EXCLUDED.response_body, created_at = EXCLUDED.created_at, expires_at = EXCLUDED.expires_at
         WHERE idempotency_records.expires_at <= $3::timestamptz
       RETURNING 1)
     SELECT body AS response FROM resp`,
    [
      c.readyItemIds,
      c.stateEventIds,
      c.now,
      c.passed,
      c.target.context_id,
      c.target.student_id,
      c.target.block_id,
      c.recallVersion,
      c.correct,
      c.need,
      c.recallEventId,
      c.idempotency.key,
      c.gameId,
      c.selectedItemIds,
      c.idempotency.actorSubject,
      c.idempotency.routeFingerprint,
      c.idempotency.requestHash,
      c.idempotency.expiresAt,
    ],
  );
  const r = rows[0]!;
  return { response: typeof r.response === 'string' ? JSON.parse(r.response) : r.response };
}
