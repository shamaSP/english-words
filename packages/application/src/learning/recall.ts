/**
 * `POST /api/v1/learning-blocks/{id}/recall` — «Які слова ти вчив?» після гри блоку (D-52, ERRATA E-27; власник
 * 02.12.2026 09:08: «якщо після гри гравець не обрав 5 слів які вивчав гра рахується як не закінчена і не
 * зараховується, якщо гравець зайшов з іншого пристрою то вивчення слів починається з початку»).
 *
 * Клієнт надсилає факт — які слова вибрано; рішення приймає сервер (PROJECT_BRIEF §8 п. 1):
 *  - вибрано всі слова блоку й жодного зайвого → гру зараховано: слова блоку в LEARNING, які гра показала (qualified
 *    ігровий показ у цьому блоці — READINESS_V2), переходять у READY_FOR_TEST (ТЗ §20.4);
 *  - інакше → гру не зараховано: стан слів не змінюється, блок лишається відкритим (`blockOpen`), тож на будь-якому
 *    пристрої «Вчити» почне ці слова спочатку (картки → гра → вибір).
 * Mastery, дерево й FSRS не змінюються (LEARN ≠ TEST, §8 п. 2).
 */
import { type BlockRecallResult, BlockRecallRequest } from '@ew/contracts/learning';
import { blockRecallResult, RECALL_V1 } from '@ew/domain';
import { insertBlockRecall, readBlockRecallTarget } from '@ew/db/commands/block-recall';
import { readIdempotency } from '@ew/db/commands/practice-answer';
import { IDEMPOTENCY_RETENTION_DAYS, requestHash } from '../idempotency';
import type { LearningDeps } from './learning';

export const RECORD_BLOCK_RECALL_ROUTE = 'POST /api/v1/learning-blocks/{id}/recall';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Fail<C extends string> = { ok: false; code: C; details?: Record<string, unknown> };

export type RecordBlockRecallResult =
  | { ok: true; status: 200; body: BlockRecallResult; replayed: boolean }
  | Fail<
      | 'VALIDATION_ERROR'
      | 'RESOURCE_NOT_FOUND'
      | 'STATE_TRANSITION_NOT_ALLOWED'
      | 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD'
    >;

export async function recordBlockRecall(
  deps: LearningDeps,
  input: { authSubject: string; blockId: string; idempotencyKey: string; body: unknown },
): Promise<RecordBlockRecallResult> {
  const parsed = BlockRecallRequest.safeParse(input.body);
  if (!parsed.success) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      details: { fields: parsed.error.issues.map((i) => i.path.join('.')) },
    };
  }
  const f = parsed.data;
  const nowMs = deps.now();
  const now = new Date(nowMs).toISOString();
  const hash = await requestHash(RECORD_BLOCK_RECALL_ROUTE, { block_id: input.blockId, ...f });
  const rec = await readIdempotency(deps.sql, input.authSubject, input.idempotencyKey, now);
  if (rec) {
    if (rec.route_fingerprint !== RECORD_BLOCK_RECALL_ROUTE || rec.request_hash !== hash)
      return { ok: false, code: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD' };
    return {
      ok: true,
      status: 200,
      body: rec.response_body as BlockRecallResult,
      replayed: true,
    };
  }
  // Чужий або відсутній блок — однаково 404 (ТЗ §5, Arch §11.2).
  if (!UUID.test(input.blockId)) return { ok: false, code: 'RESOURCE_NOT_FOUND' };
  const t = await readBlockRecallTarget(deps.sql, {
    authSubject: input.authSubject,
    blockId: input.blockId,
  });
  if (!t) return { ok: false, code: 'RESOURCE_NOT_FOUND' };
  if (t.block_state !== 'active')
    return {
      ok: false,
      code: 'STATE_TRANSITION_NOT_ALLOWED',
      details: { block_state: t.block_state },
    };

  const r = blockRecallResult(
    f.selected_learning_item_ids,
    t.items.map((i) => i.learning_item_id),
  );
  // D-52: зараховано — у READY_FOR_TEST слова в LEARNING, які гра цього блоку показала (READINESS_V2).
  const readyItemIds = r.passed
    ? t.items
        .filter(
          (i) => i.current_state === 'learning' && (i.shown === true || String(i.shown) === 't'),
        )
        .map((i) => i.learning_item_id)
    : [];
  const written = await insertBlockRecall(deps.sql, {
    target: t,
    now,
    recallVersion: RECALL_V1.version,
    gameId: f.game_id,
    selectedItemIds: [...new Set(f.selected_learning_item_ids)].sort(),
    passed: r.passed,
    correct: r.correct,
    need: r.need,
    readyItemIds,
    recallEventId: deps.newId(),
    stateEventIds: readyItemIds.map(() => deps.newId()),
    idempotency: {
      actorSubject: input.authSubject,
      key: input.idempotencyKey,
      routeFingerprint: RECORD_BLOCK_RECALL_ROUTE,
      requestHash: hash,
      expiresAt: new Date(nowMs + IDEMPOTENCY_RETENTION_DAYS * 86_400_000).toISOString(),
    },
  });
  return { ok: true, status: 200, body: written.response as BlockRecallResult, replayed: false };
}
