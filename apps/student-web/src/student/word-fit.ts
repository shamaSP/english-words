/**
 * Кегль слова на картці LEARN (D-42, власник 26.11 20:40): три розміри, що відрізняються помірно (крок ≈ 15 %):
 *  1 — великий: короткі й середні слова (≈ 95 % словника);
 *  2 — середній: довгі слова;
 *  3 — малий: найдовші (communication, uncomfortable, advertisement…).
 * Розмір обирається за ШИРИНОЮ слова в Inter 800, а не кількістю букв («illustration» вужче за «mmmmmmmm»).
 * Найменший кегль розраховано так, щоб найширше слово словника (communication, 7,6 em) влазило в поле картки;
 * слово, ширше й за це (нове в майбутніх пакетах), стискається рівно до ширини поля — за межі картки текст не виходить.
 *
 * Одиниці — `cqi` поля слова (`.st-learn__field` — контейнер розміру), отже пропорції однакові на 320 px і на desktop.
 * Чисто й детерміновано: без вимірювання DOM, тож картка не «стрибає» після завантаження шрифту.
 */

/** Ширина символів Inter Variable, вага 800, у em (виміряно canvas.measureText у Chrome, 26.11.2026). */
const ADVANCE_800: Readonly<Record<string, number>> = {
  a: 0.5884,
  b: 0.6377,
  c: 0.5952,
  d: 0.6377,
  e: 0.6006,
  f: 0.4097,
  g: 0.6392,
  h: 0.6353,
  i: 0.2832,
  j: 0.2832,
  k: 0.5928,
  l: 0.2832,
  m: 0.9272,
  n: 0.6353,
  o: 0.6191,
  p: 0.6377,
  q: 0.6377,
  r: 0.4199,
  s: 0.5732,
  t: 0.3818,
  u: 0.6353,
  v: 0.6152,
  w: 0.8628,
  x: 0.5942,
  y: 0.6182,
  z: 0.5811,
  A: 0.7695,
  B: 0.6646,
  C: 0.7437,
  D: 0.7227,
  E: 0.6099,
  F: 0.5854,
  G: 0.7524,
  H: 0.7485,
  I: 0.2856,
  J: 0.5898,
  K: 0.7383,
  L: 0.5654,
  M: 0.9434,
  N: 0.7656,
  O: 0.7729,
  P: 0.6519,
  Q: 0.7817,
  R: 0.6621,
  S: 0.6602,
  T: 0.6768,
  U: 0.7271,
  V: 0.7695,
  W: 1.0586,
  X: 0.7612,
  Y: 0.752,
  Z: 0.6787,
  ' ': 0.2188,
  '-': 0.4712,
  "'": 0.3545,
  '’': 0.3545,
  '.': 0.3525,
  ',': 0.3525,
};
/** Невідомий символ — як найширша мала літера, щоб не недооцінити (окрім m і w). */
const FALLBACK = 0.64;
/** `letter-spacing: -0.01em` слова (student.css). */
const TRACKING = -0.01;

/** Кеглі в cqi поля: 1 → 2 → 3, кожен ≈ 0,85 попереднього (власник: «не будуть кардинально відрізнятися»). */
export const WORD_SIZES = [17.4, 14.8, 12.6] as const;
/** Ширина, яку слово може займати, у cqi вмісту поля (поле вже без відступів): запас 4 % на нерівність штриха. */
export const WORD_MAX_WIDTH = 96;

export type WordSize = 1 | 2 | 3;

/** Ширина рядка в em для Inter 800. */
export function wordWidthEm(text: string): number {
  let w = 0;
  for (const ch of text) w += (ADVANCE_800[ch] ?? FALLBACK) + TRACKING;
  return w;
}

export interface WordFit {
  /** Кегль 1–3 (клас `st-learn__word--s{n}`). */
  readonly size: WordSize;
  /** Кегль у cqi поля; менший за третій лише для слова, ширшого за будь-яке в словнику. */
  readonly fontCqi: number;
  /** Фраза з пробілом, що не влазить в один рядок навіть третім кеглем, — переноситься на два рядки. */
  readonly wraps: boolean;
}

export function fitWord(text: string): WordFit {
  const w = wordWidthEm(text);
  for (let i = 0; i < WORD_SIZES.length; i++) {
    const s = WORD_SIZES[i]!;
    if (w * s <= WORD_MAX_WIDTH) return { size: (i + 1) as WordSize, fontCqi: s, wraps: false };
  }
  const smallest = WORD_SIZES[WORD_SIZES.length - 1]!;
  const longestToken = Math.max(...text.split(' ').map(wordWidthEm));
  const wraps = text.includes(' ');
  // Найдовша частина має влізти в рядок; інакше — стискаємо рівно до ширини поля.
  const font = Math.min(smallest, WORD_MAX_WIDTH / (wraps ? longestToken : w));
  return { size: 3, fontCqi: Math.floor(font * 100) / 100, wraps };
}
