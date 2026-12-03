import type { SqlClient } from '../sql';

export interface CreateLearningBlockCommand {
  readonly blockId: string;
  /**
   * D-41: активний блок, усі слова якого вже перевірено (`blockChecked`), — закривається (completed) цим же
   * оператором, щоб відкрити наступний. Блоки, створені до D-41, ніколи не закривалися.
   */
  readonly completeBlockId?: string | null;
  /**
   * D-41: `new_items` (за замовчуванням) — нові слова; `relearn` — слова, не вгадані в перевірці: стан слів не
   * змінюється (вони вже LEARNING), подій LEARNING_ITEM_INTRODUCED немає, денна ціль не витрачається.
   */
  readonly blockType?: 'new_items' | 'relearn';
  readonly contextId: string;
  readonly studentId: string;
  readonly expectedStateVersion: number;
  readonly now: string;
  readonly algorithmVersion: string;
  readonly selectionSnapshot: unknown;
  readonly presentationSeed: number;
  readonly items: readonly { learningItemId: string; contentVersionId: string; position: number }[];
  readonly blockEventId: string;
  /**
   * По одній події LEARNING_ITEM_INTRODUCED на item (Arch App G), у порядку `items`. D-52: лише для справді нових
   * слів — перенесене невгадане слово (вже LEARNING) у блоці нових слів події не отримує.
   */
  readonly itemEventIds: readonly string[];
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
 * Один атомарний оператор (ADR-0003): [D-41: закрити перевірений активний блок] → CAS версії контексту (expected_state_version, без активного блоку) →
 * блок → item блоку → стани слів NEW → LEARNING (LEARNING_ITEM_INTRODUCED, ТЗ §8.2; домен `applyWordEvent`) →
 * події LEARNING_BLOCK_CREATED і LEARNING_ITEM_INTRODUCED (Arch App G) → idempotency-запис.
 * Якщо версія не збіглася або блок уже є — нічого не пишеться, повертає `null` (викликач відповідає 409).
 */
export async function insertLearningBlock(
  sql: SqlClient,
  c: CreateLearningBlockCommand,
): Promise<{ stateVersion: number } | null> {
  const rows = await sql.query<{ state_version: number }>(
    `WITH u AS (
       UPDATE learning_contexts SET state_version = state_version + 1, updated_at = $5
        WHERE context_id = $1 AND student_id = $2 AND state_version = $3 AND status = 'active'
          AND NOT EXISTS (SELECT 1 FROM learning_blocks WHERE context_id = $1 AND state = 'active'
                            AND block_id IS DISTINCT FROM $20::uuid)
       RETURNING state_version),
     done AS (
       UPDATE learning_blocks SET state = 'completed', completed_at = $5
        WHERE block_id = $20::uuid AND context_id = $1 AND state = 'active' AND EXISTS (SELECT 1 FROM u)
       RETURNING 1),
     items AS (
       SELECT * FROM unnest($9::uuid[], $10::uuid[], $11::smallint[], $14::uuid[])
         AS t(learning_item_id, content_version_id, position, event_id)),
     b AS (
       INSERT INTO learning_blocks (block_id, context_id, block_type, algorithm_version, selection_snapshot,
         presentation_seed, state, created_at)
       SELECT $4, $1, $21, $6, $7::jsonb, $8, 'active', $5 FROM u
       RETURNING block_id),
     bi AS (
       INSERT INTO learning_block_items (block_id, learning_item_id, content_version_id, position)
       SELECT b.block_id, items.learning_item_id, items.content_version_id, items.position FROM b, items
       RETURNING 1),
     ws AS (
       INSERT INTO student_word_states (context_id, learning_item_id, current_state, introduced_at, last_seen,
         queue_entered_at)
       SELECT $1, items.learning_item_id, 'learning', $5, $5, $5 FROM b, items
       ON CONFLICT (context_id, learning_item_id) DO NOTHING
       RETURNING learning_item_id),
     -- D-54 / ERRATA E-28: забуте слово (FALLEN / RELEARNING / READY_FOR_RETEST), що потрапило в блок, — знову
     -- невивчене (LEARNING). Попередній стан — зі знімка до оператора; подія WORD_STATE_CHANGED бере event_id слова
     -- (LEARNING_ITEM_INTRODUCED для нього не пишеться: слово вже введене).
     prev AS (
       SELECT learning_item_id, current_state FROM student_word_states
        WHERE context_id = $1 AND learning_item_id = ANY($9::uuid[])
          AND current_state IN ('fallen', 'relearning', 'ready_for_retest')),
     fg AS (
       UPDATE student_word_states s SET current_state = 'learning', queue_entered_at = $5::timestamptz,
              state_version = s.state_version + 1
         FROM b, prev
        WHERE s.context_id = $1 AND s.learning_item_id = prev.learning_item_id
       RETURNING s.learning_item_id),
     e3 AS (
       INSERT INTO domain_events (event_id, event_type, schema_version, occurred_at, actor_kind, actor_user_id,
         context_id, idempotency_key, aggregate_type, aggregate_id, content_version_id, payload)
       SELECT items.event_id, 'WORD_STATE_CHANGED', 1, $5, 'user', $2, $1, $13, 'student_word_state',
              items.learning_item_id, items.content_version_id,
              jsonb_build_object('context_id', $1::uuid, 'item_id', items.learning_item_id,
                                 'from_state', prev.current_state, 'to_state', 'learning',
                                 'reason', 'forgotten_returned', 'block_id', b.block_id)
         FROM b, items JOIN fg ON fg.learning_item_id = items.learning_item_id
         JOIN prev ON prev.learning_item_id = items.learning_item_id
       RETURNING 1),
     e1 AS (
       INSERT INTO domain_events (event_id, event_type, schema_version, occurred_at, actor_kind, actor_user_id,
         context_id, idempotency_key, aggregate_type, aggregate_id, state_version_before, state_version_after, payload)
       SELECT $12, 'LEARNING_BLOCK_CREATED', 1, $5, 'user', $2, $1, $13, 'learning_block', b.block_id,
              $3, (SELECT state_version FROM u),
              jsonb_build_object('block_id', b.block_id, 'item_ids', to_jsonb($9::uuid[]),
                                 'selection_snapshot', $7::jsonb, 'algorithm_version', $6::text)
       FROM b RETURNING 1),
     e2 AS (
       INSERT INTO domain_events (event_id, event_type, schema_version, occurred_at, actor_kind, actor_user_id,
         context_id, idempotency_key, aggregate_type, aggregate_id, content_version_id, payload)
       SELECT items.event_id, 'LEARNING_ITEM_INTRODUCED', 1, $5, 'user', $2, $1, $13, 'student_word_state',
              items.learning_item_id, items.content_version_id,
              jsonb_build_object('block_id', b.block_id, 'item_id', items.learning_item_id,
                                 'content_version_id', items.content_version_id)
       FROM b, items JOIN ws ON ws.learning_item_id = items.learning_item_id
      WHERE $21 = 'new_items' RETURNING 1),
     i AS (
       INSERT INTO idempotency_records (actor_subject, idempotency_key, route_fingerprint, request_hash, response_status,
         response_body, created_at, expires_at)
       SELECT $15, $13, $16, $17, 201, $18::jsonb, $5, $19 FROM b
       ON CONFLICT (actor_subject, idempotency_key) DO UPDATE SET route_fingerprint = EXCLUDED.route_fingerprint,
         request_hash = EXCLUDED.request_hash, response_status = EXCLUDED.response_status,
         response_body = EXCLUDED.response_body, created_at = EXCLUDED.created_at, expires_at = EXCLUDED.expires_at
         WHERE idempotency_records.expires_at <= $5::timestamptz
       RETURNING 1)
     SELECT state_version FROM u`,
    [
      c.contextId,
      c.studentId,
      c.expectedStateVersion,
      c.blockId,
      c.now,
      c.algorithmVersion,
      JSON.stringify(c.selectionSnapshot),
      c.presentationSeed,
      c.items.map((x) => x.learningItemId),
      c.items.map((x) => x.contentVersionId),
      c.items.map((x) => x.position),
      c.blockEventId,
      c.idempotency.key,
      c.itemEventIds,
      c.idempotency.actorSubject,
      c.idempotency.routeFingerprint,
      c.idempotency.requestHash,
      JSON.stringify(c.idempotency.responseBody),
      c.idempotency.expiresAt,
      c.completeBlockId ?? null,
      c.blockType ?? 'new_items',
    ],
  );
  const r = rows[0];
  return r ? { stateVersion: Number(r.state_version) } : null;
}
