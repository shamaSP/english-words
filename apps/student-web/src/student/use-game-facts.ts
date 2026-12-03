/**
 * Факти LEARN-ігор → сервер (ТЗ §9.3, §20.26; ADR-0009 §1–§2). Гра не вирішує, що зараховано: колектор
 * `@ew/learn-runtime` перетворює події-доказ спроби на факти `game-evidence-v1`, а сервер вирішує qualified (ТЗ §8.5).
 *
 * - Факти йдуть **по черзі** в порядку подій: правило інтервалу §8.5 сервер рахує за часом надходження.
 * - Один повтор тим самим Idempotency-Key при мережевій помилці; повтор того самого факту має той самий
 *   `interaction_token`, тож двічі не зарахується (INV-020).
 * - `assets_loaded`: піктограми, які гра показала, мають бути завантажені; гра малює їх з URL пакета, тож
 *   завантаження перевіряється тут попереднім завантаженням усіх піктограм пакета (як у картках, #59).
 */
import type {
  ExposureResult,
  GameExposureFact,
  GameInputItem,
  GameInputPackage,
} from '@ew/contracts/learning';
import {
  CatchEvidenceCollector,
  type GameExposureFactDraft,
  LaneRunnerEvidenceCollector,
  PlatformJumpEvidenceCollector,
  PopRushEvidenceCollector,
  WordWheelsEvidenceCollector,
  gameInteractionToken,
} from '@ew/learn-runtime';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { type ApiClient, newIdempotencyKey } from '../api/client';
import type { GameOrderId } from './games-progress';

type Collector = { push(events: readonly never[]): GameExposureFactDraft[] };

export const COLLECTORS: Record<GameOrderId, new (attemptId: string) => Collector> = {
  'GAME-01': CatchEvidenceCollector as never,
  'GAME-02': PopRushEvidenceCollector as never,
  'GAME-03': LaneRunnerEvidenceCollector as never,
  'GAME-04': PlatformJumpEvidenceCollector as never,
  'GAME-05': WordWheelsEvidenceCollector as never,
};

/** Чистий конверт факту (ADR-0009 §1): токен, версія контенту, сесія, завантаження стимулу. */
export function toGameFact(
  draft: GameExposureFactDraft,
  ctx: {
    blockId: string;
    sessionId: string;
    item: GameInputItem;
    imagesLoaded: (learningItemId: string) => boolean;
    now: Date;
  },
): GameExposureFact {
  const pictogram = draft.representation.includes('pictogram');
  return {
    source: 'game',
    game_evidence_version: draft.game_evidence_version,
    game_id: draft.game_id,
    game_spec_version: draft.game_spec_version,
    shared_contract_version: draft.shared_contract_version,
    attempt_id: draft.attempt_id,
    learn_game_session_id: ctx.sessionId,
    source_index: draft.source_index,
    source_event: draft.source_event,
    learning_item_id: draft.learning_item_id,
    sense_id: draft.sense_id,
    content_version: ctx.item.content_version_id,
    interaction_token: gameInteractionToken({
      blockId: ctx.blockId,
      gameId: draft.game_id,
      attemptId: draft.attempt_id,
      sourceIndex: draft.source_index,
      learningItemId: draft.learning_item_id,
    }),
    led: draft.led,
    representation: [...draft.representation],
    occurred_at_active_ms: Math.round(draft.occurred_at_active_ms),
    active_game_time_ms: Math.round(draft.active_game_time_ms),
    visible_throughout: draft.visible_throughout,
    assets_loaded: !pictogram || ctx.imagesLoaded(draft.learning_item_id),
    completion: draft.completion,
    client_occurred_at: ctx.now.toISOString(),
  };
}

export function useGameFacts(
  api: ApiClient,
  pkg: GameInputPackage | null,
  gameId: GameOrderId,
): (attemptId: string, events: readonly unknown[]) => void {
  const sessionId = useMemo(() => crypto.randomUUID(), []);
  const collectors = useRef(new Map<string, Collector>());
  const queue = useRef<Promise<void>>(Promise.resolve());
  const loaded = useRef(new Set<string>());

  const items = useMemo(() => {
    const m = new Map<string, GameInputItem>();
    for (const i of [
      ...(pkg?.block_items ?? []),
      ...(pkg?.new_today_items ?? []),
      ...(pkg?.known_items ?? []),
    ])
      m.set(i.learning_item_id, i);
    return m;
  }, [pkg]);

  // Попереднє завантаження піктограм пакета (для чесного `assets_loaded`).
  useEffect(() => {
    if (typeof Image === 'undefined') return;
    for (const it of items.values()) {
      const url = it.media?.image_url;
      if (!url || loaded.current.has(it.learning_item_id)) continue;
      const img = new Image();
      img.onload = () => loaded.current.add(it.learning_item_id);
      img.src = url;
    }
  }, [items]);

  return useCallback(
    (attemptId: string, events: readonly unknown[]) => {
      if (!pkg?.block_id || events.length === 0) return;
      let c = collectors.current.get(attemptId);
      if (!c) {
        c = new COLLECTORS[gameId](attemptId);
        collectors.current.set(attemptId, c);
      }
      const blockId = pkg.block_id;
      for (const draft of c.push(events as never[])) {
        const item = items.get(draft.learning_item_id);
        // Дистрактори (не введені слова) ніколи не стають доказом: колектор видає факти лише для цілей.
        if (!item) continue;
        const fact = toGameFact(draft, {
          blockId,
          sessionId,
          item,
          imagesLoaded: (id) => loaded.current.has(id),
          now: new Date(),
        });
        const path = `/api/v1/learning-blocks/${blockId}/exposures`;
        const key = newIdempotencyKey();
        queue.current = queue.current.then(async () => {
          const r = await api.command<ExposureResult>(path, fact, key);
          if (!r.ok && r.retryable) await api.command<ExposureResult>(path, fact, key);
        });
      }
    },
    [api, gameId, items, pkg, sessionId],
  );
}
