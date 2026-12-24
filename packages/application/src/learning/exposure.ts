/**
 * `POST /api/v1/learning-blocks/{id}/exposures` — факт контакту з карткою знайомства (Arch v1.4 F.1; ТЗ §8.5, §9.2;
 * ADR-0009 §1, §3; INV-020, INV-022). Клієнт надсилає факт, сервер вирішує qualified:
 *  - вкладка видима весь показ і стимул завантажений (ТЗ §8.5 «qualified only if…»);
 *  - картка дає ≤ 1 qualified exposure на item (ТЗ §8.5, ADR-0009 §3);
 *  - зараховуються лише модальності, які item справді має (немає аудіо → `audio` не рахується, ADR-0009 §1).
 * Готовність LEARNING → READY_FOR_TEST тут не оцінюється: потрібні ігрові факти (game-evidence-v1, зона ігор).
 */
import {
  type ExposureResult,
  type GameExposureFact,
  RecordExposureRequest,
} from '@ew/contracts/learning';
import { gameInteractionToken } from '@ew/learn-runtime';
import {
  insertExposure,
  insertGameExposure,
  readExposureTarget,
  readGameExposureTarget,
} from '@ew/db/commands/exposure';
import { readIdempotency } from '@ew/db/commands/practice-answer';
import { IDEMPOTENCY_RETENTION_DAYS, requestHash } from '../idempotency';
import { cardInteractionToken, type LearningDeps } from './learning';

export const RECORD_EXPOSURE_ROUTE = 'POST /api/v1/learning-blocks/{id}/exposures';

type Fail<C extends string> = { ok: false; code: C; details?: Record<string, unknown> };

export type RecordExposureResult =
  | { ok: true; status: 200; body: ExposureResult; replayed: boolean }
  | Fail<
      | 'VALIDATION_ERROR'
      | 'RESOURCE_NOT_FOUND'
      | 'STATE_TRANSITION_NOT_ALLOWED'
      | 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD'
    >;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function recordExposure(
  deps: LearningDeps,
  input: { authSubject: string; blockId: string; idempotencyKey: string; body: unknown },
): Promise<RecordExposureResult> {
  const parsed = RecordExposureRequest.safeParse(input.body);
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
  const hash = await requestHash(RECORD_EXPOSURE_ROUTE, { block_id: input.blockId, ...f });
  const rec = await readIdempotency(deps.sql, input.authSubject, input.idempotencyKey, now);
  if (rec) {
    if (rec.route_fingerprint !== RECORD_EXPOSURE_ROUTE || rec.request_hash !== hash)
      return { ok: false, code: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD' };
    return { ok: true, status: 200, body: rec.response_body as ExposureResult, replayed: true };
  }

  // Чужий/відсутній блок або item не з цього блоку — однаково 404 (ТЗ §5, Arch §11.2).
  if (!UUID.test(input.blockId)) return { ok: false, code: 'RESOURCE_NOT_FOUND' };
  if (f.source === 'game') return recordGameExposure(deps, { ...input, fact: f, now, nowMs, hash });
  const t = await readExposureTarget(
    deps.sql,
    input.authSubject,
    input.blockId,
    f.learning_item_id,
    f.interaction_token,
  );
  if (!t) return { ok: false, code: 'RESOURCE_NOT_FOUND' };
  // INV-020: токен видає сервер; чужий чи вигаданий токен — помилка валідації, а не новий показ.
  if (f.interaction_token !== (await cardInteractionToken(t.block_id, t.learning_item_id))) {
    return { ok: false, code: 'VALIDATION_ERROR', details: { fields: ['interaction_token'] } };
  }
  if (t.block_state !== 'active') {
    return {
      ok: false,
      code: 'STATE_TRANSITION_NOT_ALLOWED',
      details: { block_state: t.block_state },
    };
  }

  const rejected = (
    reason: NonNullable<ExposureResult['rejection_reason']>,
  ): RecordExposureResult => ({
    ok: true,
    status: 200,
    replayed: false,
    body: {
      exposure_event_id: null,
      learning_item_id: t.learning_item_id,
      qualified: false,
      rejection_reason: reason,
      exposure_count: Number(t.exposure_count),
    },
  });
  // Порядок перевірок: спершу «вже зараховано», щоб повтор після успіху не виглядав як помилка показу.
  if (t.token_used) return rejected('duplicate_interaction');
  if (t.card_used) return rejected('card_limit');
  if (t.current_state !== 'learning') return rejected('item_not_learning');
  if (!f.visible_throughout) return rejected('not_visible');
  if (!f.assets_loaded) return rejected('assets_not_loaded');

  const shown = new Set(f.representation);
  const written = await insertExposure(deps.sql, {
    exposureEventId: deps.newId(),
    eventId: deps.newId(),
    target: t,
    interactionToken: f.interaction_token,
    now,
    clientOccurredAt: f.client_occurred_at ?? null,
    countAudio: shown.has('audio') && Boolean(t.has_audio),
    countImage: shown.has('pictogram') && Boolean(t.has_image),
    payload: {
      representation: f.representation,
      counted_modes: [
        'card',
        ...(shown.has('audio') && t.has_audio ? ['audio'] : []),
        ...(shown.has('pictogram') && t.has_image ? ['image'] : []),
      ],
    },
    idempotency: {
      actorSubject: input.authSubject,
      key: input.idempotencyKey,
      routeFingerprint: RECORD_EXPOSURE_ROUTE,
      requestHash: hash,
      expiresAt: new Date(nowMs + IDEMPOTENCY_RETENTION_DAYS * 86_400_000).toISOString(),
    },
  });
  // Паралельний запит із тим самим токеном устиг першим.
  if (!written) return rejected('duplicate_interaction');
  return { ok: true, status: 200, body: written.response as ExposureResult, replayed: false };
}

// ---------------------------------------------------------------- ігрові факти (game-evidence-v1)

/** ТЗ §8.5: два exposure того самого item окремі, лише якщо між ними ≥ 2 інших item або ≥ 20 с. */
export const EXPOSURE_SPACING = { otherItems: 2, seconds: 20 } as const;

/**
 * Ігровий факт (ADR-0009 §1–§2; ТЗ §8.5, §9.3, §20.26). Сервер вирішує qualified:
 *  - токен = `gameInteractionToken(...)` (INV-020; видачі в App F немає — N-??);
 *  - item уже введений у контексті й у стані LEARNING; content_version належить item;
 *  - вкладка видима й стимул завантажений; моторна поразка — не контакт;
 *  - інтервал §8.5 щодо попереднього qualified exposure того самого item.
 * Готовність тут не оцінюється (D-52): перехід learning → ready_for_test (§20.4) — лише коли гру блоку зараховано
 * повним вибором слів (`recordBlockRecall`, правило READINESS_V2 — qualified ігровий показ у цьому блоці).
 */
async function recordGameExposure(
  deps: LearningDeps,
  input: {
    authSubject: string;
    blockId: string;
    idempotencyKey: string;
    fact: GameExposureFact;
    now: string;
    nowMs: number;
    hash: string;
  },
): Promise<RecordExposureResult> {
  const f = input.fact;
  const t = await readGameExposureTarget(deps.sql, {
    authSubject: input.authSubject,
    blockId: input.blockId,
    learningItemId: f.learning_item_id,
    contentVersionId: f.content_version,
    interactionToken: f.interaction_token,
  });
  if (!t) return { ok: false, code: 'RESOURCE_NOT_FOUND' };
  const expected = gameInteractionToken({
    blockId: t.block_id,
    gameId: f.game_id,
    attemptId: f.attempt_id,
    sourceIndex: f.source_index,
    learningItemId: t.learning_item_id,
  });
  if (f.interaction_token !== expected || !t.version_ok) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      details: { fields: [!t.version_ok ? 'content_version' : 'interaction_token'] },
    };
  }
  if (t.block_state !== 'active') {
    return {
      ok: false,
      code: 'STATE_TRANSITION_NOT_ALLOWED',
      details: { block_state: t.block_state },
    };
  }
  const rejected = (
    reason: NonNullable<ExposureResult['rejection_reason']>,
  ): RecordExposureResult => ({
    ok: true,
    status: 200,
    replayed: false,
    body: {
      exposure_event_id: null,
      learning_item_id: t.learning_item_id,
      qualified: false,
      rejection_reason: reason,
      exposure_count: Number(t.exposure_count),
    },
  });
  if (t.token_used) return rejected('duplicate_interaction');
  if (t.current_state !== 'learning') return rejected('item_not_learning');
  if (!f.visible_throughout) return rejected('not_visible');
  if (!f.assets_loaded) return rejected('assets_not_loaded');
  if (f.completion !== 'completed') return rejected('motor_fail');
  // ERRATA E-35: у блоці з 1–2 слів, що вчаться, «2 інших item» не буває, і швидка гра не зараховувалась зовсім —
  // учень ходив по колу. Тому перший показ у грі такого блоку зараховується; наступні — за §8.5.
  const firstInShortBlock =
    Number(t.learning_in_block) <= EXPOSURE_SPACING.otherItems &&
    !(t.shown_in_block === true || String(t.shown_in_block) === 't');
  if (t.last_exposure_at && !firstInShortBlock) {
    const sinceS = (input.nowMs - new Date(t.last_exposure_at).getTime()) / 1000;
    if (
      Number(t.other_items_since) < EXPOSURE_SPACING.otherItems &&
      sinceS < EXPOSURE_SPACING.seconds
    )
      return rejected('too_soon');
  }

  const shown = new Set(f.representation);
  const ledKey = f.led === 'ua' ? 'ua_led' : f.led === 'en' ? 'en_led' : 'pair';
  const modes = [
    'game',
    ledKey,
    ...(shown.has('pictogram') && t.has_image ? ['image'] : []),
    ...(shown.has('audio') && t.has_audio ? ['audio'] : []),
  ];
  // D-52 (власник 02.12 09:08; ERRATA E-27): ігровий показ лише накопичується — слово стає READY_FOR_TEST, коли гру
  // зараховано: після гри вибрано всі слова блоку (`POST /learning-blocks/{id}/recall`, `recordBlockRecall`).
  const becomesReady = false;

  const written = await insertGameExposure(deps.sql, {
    exposureEventId: deps.newId(),
    eventId: deps.newId(),
    stateEventId: deps.newId(),
    target: t,
    contentVersionId: f.content_version,
    interactionToken: f.interaction_token,
    gameId: f.game_id,
    modality: [...shown].sort().join('+'),
    modes,
    becomesReady,
    now: input.now,
    clientOccurredAt: f.client_occurred_at ?? null,
    payload: { ...f, counted_modes: modes },
    idempotency: {
      actorSubject: input.authSubject,
      key: input.idempotencyKey,
      routeFingerprint: RECORD_EXPOSURE_ROUTE,
      requestHash: input.hash,
      expiresAt: new Date(input.nowMs + IDEMPOTENCY_RETENTION_DAYS * 86_400_000).toISOString(),
    },
  });
  if (!written) return rejected('duplicate_interaction');
  return { ok: true, status: 200, body: written.response as ExposureResult, replayed: false };
}
