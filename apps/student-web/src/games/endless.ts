/**
 * D-49 (власник 27.11.2026: «ігри… мають бути безкінечними і фіксувати рекорди, наприклад стрибок висоту до якої
 * допригав або на яку відстань ти зайшов в іншій грі»): режим безкінечної гри розділу «Ігри» (D-43). Гра отримує
 * рекорд гравця, показує його до старту, на полі й наприкінці, і сама повідомляє результат забігу у своїй одиниці.
 * У навчальному циклі (D-41) цей режим не вмикається — там ігри з фінішем (D-36).
 */
export interface EndlessRun {
  /** Рекорд гравця в одиниці гри до цього забігу; null — рекорду ще немає. */
  readonly record: number | null;
  /** Поточний результат забігу (більше — краще); `final` — гру завершено. */
  readonly onScore: (score: number, final?: boolean) => void;
  /** Почався новий забіг («Ще раз»). */
  readonly onRestart?: () => void;
}

/** Підпис для стартового екрана. */
export function recordIntro(record: number | null, label: (n: number) => string): string {
  return record === null || record <= 0
    ? 'Рекорду ще немає — встанови перший!'
    : `Твій рекорд: ${label(record)} — спробуй побити!`;
}

/** «слово / слова / слів». */
export function wordsLabel(n: number): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return 'слово';
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return 'слова';
  return 'слів';
}

/** Час гри: 75 → «1:15». */
export function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
