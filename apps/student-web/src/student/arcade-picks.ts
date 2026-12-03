/**
 * D-43 «ніколи не даємо нове слово з помилками поки не буде 3 позитивних вибори нового слова»: лічильник правильних
 * виборів слова в розділі «Ігри». Позитивний вибір — подія-доказ гри (той самий колектор `@ew/learn-runtime`, що й
 * для фактів показів: правильний раунд Catch, ціль Pop Rush, правильні ворота Lane Runner, правильна платформа
 * Platform Jump, розв'язаний рівень Word Wheels). Нічого не надсилається на сервер (N-44 п. 2): лічильник живе в
 * браузері поруч із рекордами (D-34), для контексту учня.
 */
import { useCallback, useRef } from 'react';
import type { GameOrderId } from './games-progress';
import { COLLECTORS } from './use-game-facts';

type Picks = Record<string, number>;

const keyFor = (contextId: string) => `ew.arcade.picks.v1:${contextId}`;
const memory = new Map<string, Picks>();

export function readPicks(contextId: string): Picks {
  const cached = memory.get(contextId);
  if (cached) return cached;
  let v: Picks = {};
  try {
    const raw = globalThis.localStorage?.getItem(keyFor(contextId));
    if (raw) v = JSON.parse(raw) as Picks;
  } catch {
    v = {};
  }
  memory.set(contextId, v);
  return v;
}

export function addPicks(contextId: string, learningItemIds: readonly string[]): void {
  if (learningItemIds.length === 0) return;
  const next = { ...readPicks(contextId) };
  for (const id of learningItemIds) next[id] = (next[id] ?? 0) + 1;
  memory.set(contextId, next);
  try {
    globalThis.localStorage?.setItem(keyFor(contextId), JSON.stringify(next));
  } catch {
    // сховище недоступне — лічильник живе до перезавантаження
  }
}

/** Лише для тестів. */
export function resetPicksMemory(): void {
  memory.clear();
}

/** Підключається до подій гри: кожна подія-доказ — +1 правильний вибір слова. */
export function useArcadePicks(contextId: string, gameId: GameOrderId) {
  const collectors = useRef(
    new Map<string, { push(events: readonly never[]): { learning_item_id: string }[] }>(),
  );
  return useCallback(
    (attemptId: string, events: readonly unknown[]) => {
      if (events.length === 0) return;
      let c = collectors.current.get(attemptId);
      if (!c) {
        c = new COLLECTORS[gameId](attemptId);
        collectors.current.set(attemptId, c);
      }
      addPicks(
        contextId,
        c.push(events as never[]).map((d) => d.learning_item_id),
      );
    },
    [contextId, gameId],
  );
}
