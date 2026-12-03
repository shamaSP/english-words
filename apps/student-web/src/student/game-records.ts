/**
 * Рекорди LEARN-ігор (D-34, власник 18.11.2026: «в іграх потрібно фіксувати результат і відображати найкращий на
 * екрані перед запуском»). Рекорд рахується з подій гри (ті самі, що йдуть у факти показів) і зберігається в браузері
 * для навчального контексту учня — як черга ігор (D-27). Серверного сховища рекордів у Arch F.1 немає.
 *
 * Рекорд — мотивація, не навчальний доказ: на стан слів і готовність до TEST не впливає.
 *
 * D-43 (власник 27.11.2026): розділ «Ігри» має окремий рекорд (`scope: 'arcade'`) — там гра йде по всій базі слів,
 * тож результати не порівнюються з грою на 5 словах навчального блоку (`scope: 'learn'`).
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { GameOrderId } from './games-progress';

interface RecordRule {
  /** Більше — краще (інакше менше — краще, як час). */
  readonly higherIsBetter: boolean;
  /** Новий результат спроби з її подій; `prev` — проміжний результат цієї ж спроби. */
  readonly score: (prev: number | null, e: GameEvent) => number | null;
  readonly label: (n: number) => string;
}

type GameEvent = { readonly type: string } & Record<string, unknown>;

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export const RECORD_RULES: Record<GameOrderId, RecordRule> = {
  // Catch: спіймані правильні слова.
  'GAME-01': {
    higherIsBetter: true,
    score: (p, e) => (e.type === 'object_caught' && e.outcome === 'correct' ? (p ?? 0) + 1 : p),
    label: (n) => `${n} ${plural(n, 'слово спіймано', 'слова спіймано', 'слів спіймано')}`,
  },
  // Pop Rush: правильні натискання.
  'GAME-02': {
    higherIsBetter: true,
    score: (p, e) => (e.type === 'object_tapped' && e.correct === true ? (p ?? 0) + 1 : p),
    label: (n) =>
      `${n} ${plural(n, 'правильне натискання', 'правильні натискання', 'правильних натискань')}`,
  },
  // Lane Runner: дистанція на GAME OVER.
  'GAME-03': {
    higherIsBetter: true,
    score: (p, e) => (e.type === 'lane_runner_game_over' ? (num(e.final_distance_m) ?? p) : p),
    label: (n) => `${Math.round(n)} м`,
  },
  // Platform Jump: правильні стрибки.
  'GAME-04': {
    higherIsBetter: true,
    score: (p, e) =>
      e.type === 'platform_jump_answer_resolved' && e.correct === true ? (p ?? 0) + 1 : p,
    label: (n) =>
      `${n} ${plural(n, 'правильний стрибок', 'правильні стрибки', 'правильних стрибків')}`,
  },
  // Word Wheels: найшвидше розв'язання.
  'GAME-05': {
    higherIsBetter: false,
    score: (p, e) => {
      if (e.type !== 'game05_level_solved') return p;
      const ms = num(e.active_duration_ms);
      return ms === null ? p : Math.max(1, Math.round(ms / 1000));
    },
    label: (n) => `${n} с`,
  },
};

function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

export type RecordScope = 'learn' | 'arcade';
const keyFor = (contextId: string, scope: RecordScope = 'learn') =>
  // v2: з D-49 рекорди розділу «Ігри» — у природних одиницях безкінечних ігор (v1 жив лише локально, до деплою).
  // v3: D-50 змінив одиниці Catch (час) і Pop Rush (правильні вибори); v1/v2 на сайті не були.
  scope === 'arcade' ? `ew.arcade.best.v3:${contextId}` : `ew.games.best.v1:${contextId}`;
const listeners = new Set<() => void>();
const memory = new Map<string, Partial<Record<GameOrderId, number>>>();
const EMPTY: Partial<Record<GameOrderId, number>> = {};

export function readRecords(
  contextId: string,
  scope: RecordScope = 'learn',
): Partial<Record<GameOrderId, number>> {
  const key = keyFor(contextId, scope);
  const cached = memory.get(key);
  if (cached) return cached;
  let v: Partial<Record<GameOrderId, number>> = EMPTY;
  try {
    const raw = globalThis.localStorage?.getItem(key);
    if (raw) v = JSON.parse(raw) as Partial<Record<GameOrderId, number>>;
  } catch {
    v = EMPTY;
  }
  memory.set(key, v);
  return v;
}

function writeRecord(contextId: string, gameId: GameOrderId, value: number, scope: RecordScope) {
  const key = keyFor(contextId, scope);
  const next = { ...readRecords(contextId, scope), [gameId]: value };
  memory.set(key, next);
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(next));
  } catch {
    // сховище недоступне — рекорд живе до перезавантаження
  }
  for (const l of listeners) l();
}

/** Чи кращий `value` за `best` за правилом гри. */
export function isBetter(gameId: GameOrderId, value: number, best: number | undefined): boolean {
  if (best === undefined) return true;
  return RECORD_RULES[gameId].higherIsBetter ? value > best : value < best;
}

/**
 * Рекорд гри для контексту учня. `observe(attemptId, events)` — підключається до подій гри; рекорд оновлюється,
 * щойно поточна спроба його перевершила.
 */
export function useGameRecord(
  contextId: string,
  gameId: GameOrderId,
  scope: RecordScope = 'learn',
) {
  const records = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => readRecords(contextId, scope),
    () => EMPTY,
  );
  const attempts = useRef(new Map<string, number | null>());
  const [newRecord, setNewRecord] = useState(false);

  const observe = useCallback(
    (attemptId: string, events: readonly unknown[]) => {
      const rule = RECORD_RULES[gameId];
      let score = attempts.current.get(attemptId) ?? null;
      for (const e of events)
        if (e && typeof e === 'object' && 'type' in e) score = rule.score(score, e as GameEvent);
      attempts.current.set(attemptId, score);
      if (score === null || score <= 0) return;
      if (isBetter(gameId, score, readRecords(contextId, scope)[gameId])) {
        writeRecord(contextId, gameId, score, scope);
        setNewRecord(true);
      }
    },
    [contextId, gameId, scope],
  );

  const best = records[gameId];
  return {
    best,
    label: best === undefined ? null : RECORD_RULES[gameId].label(best),
    /** У цьому заході рекорд уже побито. */
    newRecord,
    observe,
  };
}

/** Підпис рекорду гри для картки на сторінці «Ігри» (D-43: рекорд — до старту гри); null — рекорду ще немає. */
export function recordLabel(
  contextId: string,
  gameId: GameOrderId,
  scope: RecordScope = 'learn',
): string | null {
  const best = readRecords(contextId, scope)[gameId];
  if (best === undefined) return null;
  return scope === 'arcade' ? ARCADE_RECORD_LABELS[gameId](best) : RECORD_RULES[gameId].label(best);
}

/**
 * D-49 (власник 27.11.2026: «ігри… мають бути безкінечними і фіксувати рекорди, наприклад стрибок висоту до якої
 * допригав або на яку відстань ти зайшов»; одиниці погоджено в чаті): рекорд безкінечної гри розділу «Ігри» — одне
 * число в природній одиниці гри, більше — краще. Рахує сама гра (`EndlessRun.onScore`).
 */
export const ARCADE_RECORD_LABELS: Record<GameOrderId, (n: number) => string> = {
  // D-50: Catch — час гри (с → «1:15»); Pop Rush — правильні вибори.
  'GAME-01': (n) => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`,
  'GAME-02': (n) =>
    `${n} ${plural(n, 'правильний вибір', 'правильні вибори', 'правильних виборів')}`,
  'GAME-03': (n) => `${n} м`,
  'GAME-04': (n) => `${n} м`,
  'GAME-05': (n) => `${n} ${plural(n, 'рівень', 'рівні', 'рівнів')}`,
};

/**
 * Рекорд безкінечної гри (D-49). `report(score)` — поточний результат забігу: «новий рекорд» видно одразу, а в сховище
 * рекорд пишеться в кінці гри (`final`) або коли гравець іде з гри посеред забігу.
 */
export function useArcadeRecord(contextId: string, gameId: GameOrderId) {
  const records = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => readRecords(contextId, 'arcade'),
    () => EMPTY,
  );
  const stored = records[gameId];
  const [newRecord, setNewRecord] = useState(false);
  const pending = useRef<number | null>(null);
  // QA 01.12.2026, п. 1: рекорд на початок забігу — для «було X». `stored` після фінального `report` уже новий.
  const runKey = `${contextId}|${gameId}`;
  const [run, setRun] = useState(() => ({
    key: runKey,
    best: readRecords(contextId, 'arcade')[gameId] ?? null,
  }));
  // Інша гра чи учень — новий забіг (оновлення стану під час рендеру, без ефекту).
  if (run.key !== runKey) setRun({ key: runKey, best: stored ?? null });
  const runBest = run.key === runKey ? run.best : (stored ?? null);

  const flush = useCallback(() => {
    const score = pending.current;
    pending.current = null;
    const best = readRecords(contextId, 'arcade')[gameId];
    if (score !== null && score > 0 && (best === undefined || score > best))
      writeRecord(contextId, gameId, score, 'arcade');
  }, [contextId, gameId]);

  const report = useCallback(
    (score: number, final = false) => {
      const best = readRecords(contextId, 'arcade')[gameId];
      if (score > 0 && (best === undefined || score > best)) {
        pending.current = Math.max(pending.current ?? 0, score);
        setNewRecord(true);
      }
      if (final) flush();
    },
    [contextId, gameId, flush],
  );
  /** Новий забіг: «новий рекорд» — знову попереду. */
  const reset = useCallback(() => {
    flush();
    setNewRecord(false);
    setRun({
      key: `${contextId}|${gameId}`,
      best: readRecords(contextId, 'arcade')[gameId] ?? null,
    });
  }, [flush, contextId, gameId]);

  useEffect(() => flush, [flush]);

  return {
    best: stored ?? null,
    label: stored === undefined ? null : ARCADE_RECORD_LABELS[gameId](stored),
    /** Рекорд на початок поточного забігу (null — його не було). */
    runBest,
    runBestLabel: runBest === null ? null : ARCADE_RECORD_LABELS[gameId](runBest),
    newRecord,
    report,
    reset,
  };
}
