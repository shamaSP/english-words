/** ТЗ v1.2 §20.3 scheduler_grade. Easy не призначається автоматично в MVP (§9.9, §20.12). */
export type SchedulerGrade = 'again' | 'hard' | 'good';

export type AnswerOutcome = 'correct' | 'incorrect' | 'timeout';

export interface FormalAnswer {
  readonly outcome: AnswerOutcome;
  /** Correct із дрібною допустимою помилкою (soft_error). */
  readonly softError?: boolean;
  readonly responseMs?: number;
  /** Застосований ліміт таймера; null/undefined — untimed (час сам не дає Hard). */
  readonly appliedLimitMs?: number | null;
}

/** ТЗ v1.2 §20.14 practice.hard_slow_ratio (timed only). */
export const DEFAULT_HARD_SLOW_RATIO = 0.85;

/**
 * Мапінг формальної відповіді у scheduler grade.
 * ТЗ v1.2 §9.9, §20.12: incorrect/timeout → Again; correct + soft_error або
 * timed response_time/applied_limit ≥ 0.85 → Hard; звичайна correct → Good.
 */
export function mapSchedulerGrade(
  answer: FormalAnswer,
  hardSlowRatio: number = DEFAULT_HARD_SLOW_RATIO,
): SchedulerGrade {
  if (answer.outcome !== 'correct') return 'again';
  if (answer.softError) return 'hard';
  const { responseMs, appliedLimitMs } = answer;
  if (appliedLimitMs != null && appliedLimitMs > 0 && responseMs != null) {
    if (responseMs / appliedLimitMs >= hardSlowRatio) return 'hard';
  }
  return 'good';
}
