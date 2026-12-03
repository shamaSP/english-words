/**
 * Англійський лексикон сервера (GAME-03 §3, §13: backend «готує/валідує typo candidates»). Клієнт словника не отримує —
 * лише вже перевірені пастки.
 *
 * Пошук — бінарний безпосередньо по відсортованому рядку слів через пробіл: без побудови Set (≈ 10–20 мс CPU на холодному
 * isolate, а Workers Free дає 10 мс на запит). Сортування й унікальність перевіряє `test/lexicon.test.ts`.
 */
import { ENABLE1_3TO8 } from './enable1-3to8';

export function isEnglishWord(form: string): boolean {
  const w = form.toLowerCase();
  const s = ENABLE1_3TO8;
  let lo = 0; // завжди початок слова
  let hi = s.length; // межа (виключно), завжди початок слова або кінець рядка
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const start = s.lastIndexOf(' ', mid - 1) + 1;
    let end = s.indexOf(' ', start);
    if (end === -1) end = s.length;
    const cur = s.slice(start, end);
    if (cur === w) return true;
    if (cur < w) lo = end + 1;
    else hi = start;
  }
  return false;
}
