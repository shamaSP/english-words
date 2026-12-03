/**
 * Stage unlock — ТЗ v1.2 §20.13 (PART II), §7.4; EC-VOC-010; TV-11.
 * Чиста оцінка за знімком метрик. Частоту (max 1×/learning day), атомарний stage+1, pin наступного
 * StageCoreSetVersion і подію StageUnlocked виконує application.
 */
export type Stage = 1 | 2 | 3 | 4 | 5 | 6;

/** ТЗ v1.2 §20.14 + §20.13 пороги (global/versioned). */
export interface StageUnlockConfig {
  readonly coreSetMinItems: number; // stage.core_set_min_items
  readonly coreGreenMinRatio: number;
  readonly d7MinRetention: number;
  readonly d7MinSample: number; // stage.d7_min_sample
  readonly firstTestMinRatio: number;
  readonly firstTestSample: number; // stage.first_test_sample
  readonly backlogMax: number; // learning.backlog_hard_limit
  readonly practiceReviewsMin: number;
}

export const STAGE_UNLOCK_DEFAULTS: StageUnlockConfig = Object.freeze({
  coreSetMinItems: 40,
  coreGreenMinRatio: 0.8,
  d7MinRetention: 0.85,
  d7MinSample: 10,
  firstTestMinRatio: 0.8,
  firstTestSample: 20,
  backlogMax: 10,
  practiceReviewsMin: 20,
});

export interface StageMetrics {
  readonly stage: Stage;
  /** Розмір pinned StageCoreSetVersion поточного Stage. */
  readonly coreItems: number;
  readonly coreGreen: number;
  /** Валідні D7-review pinned CoreSet (перша formal відповідь у вікні +6…+8 learning day, §7.4). */
  readonly d7Reviews: number;
  readonly d7Correct: number;
  /** Результати першого TEST останніх first-tested item поточного Stage, від найстаріших до найновіших. */
  readonly firstTestResults: readonly boolean[];
  readonly backlog: number;
  readonly formalPracticeReviews: number;
}

export type StageCriterion =
  'core_green' | 'd7_retention' | 'first_test_mastery' | 'backlog' | 'practice_reviews';

export type StageUnlockResult =
  | { readonly result: 'terminal' }
  | { readonly result: 'unlock'; readonly nextStage: Stage }
  | {
      readonly result: 'not_met' | 'evaluation_pending';
      readonly failed: readonly StageCriterion[];
      readonly pending: readonly StageCriterion[];
    };

export function evaluateStageUnlock(
  m: StageMetrics,
  cfg: StageUnlockConfig = STAGE_UNLOCK_DEFAULTS,
): StageUnlockResult {
  // §7.4, §20.13 п. 7: Stage 6 фінальний — unlock не оцінюється.
  if (m.stage === 6) return { result: 'terminal' };
  // §20.13 п. 1: core set Stage 1–5 publishable лише з ≥40 valid item — інакше дані зламані.
  if (m.coreItems < cfg.coreSetMinItems) {
    throw new Error(
      `Pinned core set has ${m.coreItems} items; Stage 1–5 requires ≥${cfg.coreSetMinItems}`,
    );
  }

  const failed: StageCriterion[] = [];
  const pending: StageCriterion[] = [];

  // п. 2
  if (m.coreGreen / m.coreItems < cfg.coreGreenMinRatio) failed.push('core_green');
  // п. 3: sample < 10 → evaluation_pending, не failed
  if (m.d7Reviews < cfg.d7MinSample) pending.push('d7_retention');
  else if (m.d7Correct / m.d7Reviews < cfg.d7MinRetention) failed.push('d7_retention');
  // п. 4: останні 20 first-tested; sample < 20 → evaluation_pending
  if (m.firstTestResults.length < cfg.firstTestSample) pending.push('first_test_mastery');
  else {
    const last = m.firstTestResults.slice(-cfg.firstTestSample);
    if (last.filter(Boolean).length / last.length < cfg.firstTestMinRatio)
      failed.push('first_test_mastery');
  }
  // п. 5, 6
  if (m.backlog > cfg.backlogMax) failed.push('backlog');
  if (m.formalPracticeReviews < cfg.practiceReviewsMin) failed.push('practice_reviews');

  if (failed.length === 0 && pending.length === 0) {
    return { result: 'unlock', nextStage: (m.stage + 1) as Stage };
  }
  // Якщо є і провалені, і недостатні вибірки — Stage не відкривається з причиною not_met;
  // evaluation_pending лише коли все інше виконано (TV-11).
  return { result: failed.length > 0 ? 'not_met' : 'evaluation_pending', failed, pending };
}
