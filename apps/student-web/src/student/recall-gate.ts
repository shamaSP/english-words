/**
 * D-52 (власник 02.12.2026 08:17, 09:08): «не пускати далі і казати що гра не зарахована і давати іншу гру поки не
 * будуть вибрані всі слова що вчилися»; «якщо після гри гравець не обрав 5 слів … гра рахується як не закінчена».
 *
 * Чи зараховано гру, вирішує сервер (`POST /learning-blocks/{id}/recall`): не зараховано — блок лишається відкритим,
 * і на будь-якому пристрої «Вчити» починає ці слова з карток. Тут, у браузері, — лише пам'ять, у які ігри блоку вже
 * грали без зарахування, щоб наступного разу дати іншу (як і вибір гри блоку, `games-progress.ts`). На іншому
 * пристрої цієї пам'яті немає — тоді гра блоку обирається як звичайно.
 */
import type { GameOrderId } from './games-progress';

const key = (contextId: string, blockId: string) => `ew:learn-recall:v2:${contextId}:${blockId}`;
const inMemory = new Map<string, GameOrderId[]>();

/** Ігри цього блоку, після яких вибрали не всі слова (не зараховані). */
export function failedGames(contextId: string, blockId: string): GameOrderId[] {
  const k = key(contextId, blockId);
  try {
    const raw = window.localStorage.getItem(k);
    if (raw != null) {
      const v = JSON.parse(raw) as unknown;
      return Array.isArray(v) ? v.filter((g): g is GameOrderId => typeof g === 'string') : [];
    }
  } catch {
    // недоступне сховище — лише пам'ять
  }
  return inMemory.get(k) ?? [];
}

/** Гру не зараховано — запам'ятати, щоб дати іншу. */
export function recallFailed(contextId: string, blockId: string, gameId: GameOrderId): void {
  const k = key(contextId, blockId);
  const next = [...failedGames(contextId, blockId).filter((g) => g !== gameId), gameId];
  inMemory.set(k, next);
  try {
    window.localStorage.setItem(k, JSON.stringify(next));
  } catch {
    // лише пам'ять
  }
}

/** Гру зараховано — пам'ять блоку більше не потрібна. */
export function recallPassed(contextId: string, blockId: string): void {
  const k = key(contextId, blockId);
  inMemory.delete(k);
  try {
    window.localStorage.removeItem(k);
  } catch {
    // лише пам'ять
  }
}
