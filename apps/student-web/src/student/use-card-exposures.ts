/**
 * Картки знайомства (ТЗ §9.2): учень гортає 5 карток, потім починається LEARN-сесія.
 * Клієнт надсилає лише факт контакту (ADR-0009 §1; INV-022) — qualified вирішує сервер (ТЗ §8.5).
 * Прогрес гортання — локальний (UI не чекає мережі); запис факту — у фоні, з одним повтором тим самим ключем.
 */
import type { ExposureResult, LearningBlock, RecordExposureRequest } from '@ew/contracts/learning';
import { useCallback, useEffect, useRef, useState } from 'react';
import { type ApiClient, newIdempotencyKey } from '../api/client';

export function useCardExposures(api: ApiClient, block: LearningBlock | null) {
  const [viewed, setViewed] = useState<ReadonlySet<string>>(() => new Set());
  /** Вікно показу поточної картки: false, якщо вкладку ховали (новий показ починається, коли її повернули). */
  const visible = useRef(typeof document === 'undefined' || document.visibilityState === 'visible');
  const sent = useRef(new Set<string>());
  /** Піктограми, що реально завантажились, і озвучки, що дограли до кінця (ADR-0009 §1). */
  const loadedImages = useRef(new Set<string>());
  const playedAudio = useRef(new Set<string>());

  // Попереднє завантаження піктограм блоку: картка рахує pictogram лише якщо файл справді завантажився.
  useEffect(() => {
    if (!block || typeof Image === 'undefined') return;
    for (const it of block.items) {
      const url = it.media?.image_url;
      if (!url || loadedImages.current.has(it.learning_item_id)) continue;
      const img = new Image();
      img.onload = () => loadedImages.current.add(it.learning_item_id);
      img.src = url;
    }
  }, [block]);

  useEffect(() => {
    const on = () => {
      visible.current = document.visibilityState === 'visible';
    };
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);

  const blockId = block?.block_id ?? null;
  const [forBlock, setForBlock] = useState(blockId);
  if (forBlock !== blockId) {
    setForBlock(blockId);
    setViewed(new Set());
  }

  /** Картку показано й учень пішов далі — це «завершення картки» (ТЗ §8.5). */
  const complete = useCallback(
    (index: number) => {
      const item = block?.items[index];
      if (!block || !item) return;
      setViewed((v) => (v.has(item.learning_item_id) ? v : new Set(v).add(item.learning_item_id)));
      if (sent.current.has(item.card_interaction_token)) return;
      const fact: RecordExposureRequest = {
        source: 'card',
        learning_item_id: item.learning_item_id,
        interaction_token: item.card_interaction_token,
        // Що реально показано/прозвучало (ADR-0009 §1); сервер однаково зарахує лише наявні в item модальності.
        representation: [
          'text',
          ...(item.media?.image_url ? (['pictogram'] as const) : []),
          ...(playedAudio.current.has(item.learning_item_id) ? (['audio'] as const) : []),
        ],
        assets_loaded: !item.media?.image_url || loadedImages.current.has(item.learning_item_id),
        visible_throughout: visible.current,
        client_occurred_at: new Date().toISOString(),
      };
      if (!fact.visible_throughout) return; // сервер однаково не зарахує; токен лишається для наступного показу
      sent.current.add(item.card_interaction_token);
      const key = newIdempotencyKey();
      const path = `/api/v1/learning-blocks/${block.block_id}/exposures`;
      void api.command<ExposureResult>(path, fact, key).then((r) => {
        if (r.ok || !r.retryable) return;
        void api.command<ExposureResult>(path, fact, key).then((again) => {
          // Не вдалося й удруге — дозволяємо спробу при наступному показі картки.
          if (!again.ok && again.retryable) sent.current.delete(item.card_interaction_token);
        });
      });
    },
    [api, block],
  );

  /** Показ нової картки — нове вікно видимості. */
  const shown = useCallback(() => {
    visible.current = document.visibilityState === 'visible';
  }, []);

  /** Озвучка картки дограла до кінця. */
  const played = useCallback((learningItemId: string) => {
    playedAudio.current.add(learningItemId);
  }, []);

  return { viewed, complete, shown, played };
}
