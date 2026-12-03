import { type FormalAnswer, type SchedulerGrade, mapSchedulerGrade } from './grade';

/** ТЗ v1.2 §20.3 student_word_state. */
export const WORD_STATES = [
  'new',
  'learning',
  'ready_for_test',
  'green',
  'suspect',
  'yellow',
  'fallen',
  'relearning',
  'ready_for_retest',
] as const;
export type WordState = (typeof WORD_STATES)[number];

export type Channel = string;
export type Instant = number; // epoch ms, server time (ТЗ v1.2 §20.1)

/** Мінімальний зріз StudentWordState (ТЗ v1.2 §9.8), потрібний для переходів. */
export interface WordProgress {
  readonly state: WordState;
  readonly weakChannels: readonly Channel[];
  readonly correctCount: number;
  readonly errorCount: number;
  /** Не скидається після відновлення (ТЗ v1.2 §9.8). */
  readonly fallCount: number;
  /** Перший успішний TEST → GREEN; не переписується (ТЗ v1.2 §9.8). */
  readonly learnedAt: Instant | null;
  readonly suspectAt: Instant | null;
}

export function newWordProgress(): WordProgress {
  return {
    state: 'new',
    weakChannels: [],
    correctCount: 0,
    errorCount: 0,
    fallCount: 0,
    learnedAt: null,
    suspectAt: null,
  };
}

/** Мінімум інших LearningItem між помилкою GREEN і confirmation (ТЗ v1.2 §9.8, §20.4). */
export const SUSPECT_CONFIRMATION_MIN_OTHER_ITEMS = 2;
/** ТЗ v1.2 §20.11: FALLEN recovery потребує 2 різних успішних каналів. */
export const FALLEN_RECOVERY_MIN_CHANNELS = 2;

export type WordEvent =
  | { readonly type: 'LEARNING_ITEM_INTRODUCED' }
  | { readonly type: 'READINESS_MET' }
  | { readonly type: 'TEST_CYCLE_PASSED'; readonly at: Instant }
  | { readonly type: 'TEST_CYCLE_NEEDS_RELEARN'; readonly weakChannels: readonly Channel[] }
  | { readonly type: 'PRACTICE_ANSWER'; readonly answer: FormalAnswer; readonly at: Instant }
  | {
      readonly type: 'CONFIRMATION_ANSWER';
      readonly answer: FormalAnswer;
      /** Скільки інших LearningItem пройдено після переходу в SUSPECT. */
      readonly otherItemsSinceSuspect: number;
    }
  | { readonly type: 'RELEARNING_STARTED' }
  | { readonly type: 'RELEARNING_READINESS_MET' }
  | { readonly type: 'RETEST_REQUIRED_CHANNELS_PASS'; readonly passedChannels: readonly Channel[] }
  | { readonly type: 'RETEST_FAIL'; readonly weakChannels: readonly Channel[] };

export type WordEffect =
  | { readonly type: 'leaf_appears' }
  | { readonly type: 'leaf_turns_yellow' }
  | { readonly type: 'leaf_turns_green' }
  | { readonly type: 'leaf_falls' }
  | { readonly type: 'memory_state_init'; readonly consolidationDue: 'next_learning_day' }
  | { readonly type: 'schedule_confirmation'; readonly afterOtherItems: number }
  | { readonly type: 'targeted_exposure_required'; readonly channels: readonly Channel[] }
  | { readonly type: 'targeted_learning_plan' }
  | { readonly type: 'recovery_evidence_pinned' }
  | { readonly type: 'readiness_snapshot_pinned' };

export type WordTransitionError =
  | 'INVALID_TRANSITION'
  | 'CONFIRMATION_NOT_ELIGIBLE'
  | 'INSUFFICIENT_RECOVERY_CHANNELS'
  | 'WEAK_CHANNELS_REQUIRED';

export type WordTransition =
  | {
      readonly ok: true;
      readonly next: WordProgress;
      /** Grade, який передається у MemoryState/FSRS; null — memory не оновлюється. */
      readonly grade: SchedulerGrade | null;
      readonly effects: readonly WordEffect[];
    }
  | { readonly ok: false; readonly error: WordTransitionError };

const fail = (error: WordTransitionError): WordTransition => ({ ok: false, error });
const ok = (
  next: WordProgress,
  grade: SchedulerGrade | null,
  effects: readonly WordEffect[] = [],
): WordTransition => ({ ok: true, next, grade, effects });

const distinct = (xs: readonly Channel[]): Channel[] => [...new Set(xs)];

/**
 * Єдиний дозволений перехід StudentWordState — ТЗ v1.2 §20.4 (PART II нормативна для переходів, §20.1).
 * Чиста функція: не знає про БД, час сервера чи FSRS-пакет; повертає grade і побічні ефекти,
 * які application-шар виконує атомарно разом з MemoryState (ТЗ v1.2 §9.9, §20.12 «Tree relation»).
 * Прямий перехід у GREEN з Assessment (§20.4 explicit exception) — окремий модуль, не тут.
 */
export function applyWordEvent(p: WordProgress, e: WordEvent): WordTransition {
  switch (e.type) {
    case 'LEARNING_ITEM_INTRODUCED':
      // §20.4: new → learning
      if (p.state !== 'new') return fail('INVALID_TRANSITION');
      return ok({ ...p, state: 'learning' }, null);

    case 'READINESS_MET':
      // §20.4: learning → ready_for_test
      if (p.state !== 'learning') return fail('INVALID_TRANSITION');
      return ok({ ...p, state: 'ready_for_test' }, null, [{ type: 'readiness_snapshot_pinned' }]);

    case 'TEST_CYCLE_PASSED':
      // §20.4: ready_for_test → green; learned_at if null; MemoryState init; leaf appears.
      // §9.9: consolidation review на наступний learning day.
      if (p.state !== 'ready_for_test') return fail('INVALID_TRANSITION');
      return ok({ ...p, state: 'green', weakChannels: [], learnedAt: p.learnedAt ?? e.at }, null, [
        { type: 'leaf_appears' },
        { type: 'memory_state_init', consolidationDue: 'next_learning_day' },
      ]);

    case 'TEST_CYCLE_NEEDS_RELEARN': {
      // §20.4: ready_for_test → learning; weak_channels[]; targeted exposure. Листка немає (§9.7).
      if (p.state !== 'ready_for_test') return fail('INVALID_TRANSITION');
      const weak = distinct(e.weakChannels);
      if (weak.length === 0) return fail('WEAK_CHANNELS_REQUIRED');
      return ok({ ...p, state: 'learning', weakChannels: weak }, null, [
        { type: 'targeted_exposure_required', channels: weak },
      ]);
    }

    case 'PRACTICE_ANSWER': {
      const grade = mapSchedulerGrade(e.answer);
      const correct = e.answer.outcome === 'correct';
      if (p.state === 'green') {
        if (correct) {
          // §20.4: green → green; FSRS Good/Hard
          return ok({ ...p, correctCount: p.correctCount + 1 }, grade);
        }
        // §20.4: green → suspect; FSRS Again; confirmation після ≥2 інших item. Листок ще зелений (§9.8).
        return ok(
          { ...p, state: 'suspect', errorCount: p.errorCount + 1, suspectAt: e.at },
          'again',
          [
            {
              type: 'schedule_confirmation',
              afterOtherItems: SUSPECT_CONFIRMATION_MIN_OTHER_ITEMS,
            },
          ],
        );
      }
      if (p.state === 'yellow') {
        if (correct) {
          // §20.4: yellow → green
          return ok({ ...p, state: 'green', correctCount: p.correctCount + 1 }, grade, [
            { type: 'leaf_turns_green' },
          ]);
        }
        // §20.4: yellow → fallen; fall_count +1; FSRS Again; leaf falls
        return ok(
          { ...p, state: 'fallen', errorCount: p.errorCount + 1, fallCount: p.fallCount + 1 },
          'again',
          [{ type: 'leaf_falls' }],
        );
      }
      // SUSPECT відповідає лише через CONFIRMATION_ANSWER; FALLEN не відновлюється однією відповіддю (EC-WORD-005).
      return fail('INVALID_TRANSITION');
    }

    case 'CONFIRMATION_ANSWER': {
      if (p.state !== 'suspect') return fail('INVALID_TRANSITION');
      // §9.8 / EC-WORD-002: confirmation лише після мінімум 2 інших LearningItem.
      if (e.otherItemsSinceSuspect < SUSPECT_CONFIRMATION_MIN_OTHER_ITEMS) {
        return fail('CONFIRMATION_NOT_ELIGIBLE');
      }
      if (e.answer.outcome === 'correct') {
        // §20.4, §9.9: suspect → green; FSRS Good; fall_count не змінюється
        return ok(
          { ...p, state: 'green', correctCount: p.correctCount + 1, suspectAt: null },
          'good',
        );
      }
      // §20.4: suspect → yellow; FSRS Again; tree turns yellow
      return ok({ ...p, state: 'yellow', errorCount: p.errorCount + 1, suspectAt: null }, 'again', [
        { type: 'leaf_turns_yellow' },
      ]);
    }

    case 'RELEARNING_STARTED':
      // §20.4: fallen → relearning
      if (p.state !== 'fallen') return fail('INVALID_TRANSITION');
      return ok({ ...p, state: 'relearning' }, null, [{ type: 'targeted_learning_plan' }]);

    case 'RELEARNING_READINESS_MET':
      // §20.4: relearning → ready_for_retest
      if (p.state !== 'relearning') return fail('INVALID_TRANSITION');
      return ok({ ...p, state: 'ready_for_retest' }, null, [{ type: 'recovery_evidence_pinned' }]);

    case 'RETEST_REQUIRED_CHANNELS_PASS': {
      // §20.4, §20.11: ready_for_retest → green; 2 distinct recovery channels; FSRS Good.
      if (p.state !== 'ready_for_retest') return fail('INVALID_TRANSITION');
      if (distinct(e.passedChannels).length < FALLEN_RECOVERY_MIN_CHANNELS) {
        return fail('INSUFFICIENT_RECOVERY_CHANNELS');
      }
      return ok({ ...p, state: 'green', weakChannels: [] }, 'good', [{ type: 'leaf_appears' }]);
    }

    case 'RETEST_FAIL': {
      // §20.4: ready_for_retest → relearning; weak_channels[] updated; no GREEN.
      if (p.state !== 'ready_for_retest') return fail('INVALID_TRANSITION');
      const weak = distinct(e.weakChannels);
      if (weak.length === 0) return fail('WEAK_CHANNELS_REQUIRED');
      return ok({ ...p, state: 'relearning', weakChannels: weak }, null, [
        { type: 'targeted_exposure_required', channels: weak },
      ]);
    }
  }
}

/** Візуальний листок (ТЗ v1.2 §9.8): SUSPECT ще зелений; листок є лише після TEST. */
export type LeafView = 'green' | 'yellow' | 'none';

export function leafOf(state: WordState): LeafView {
  switch (state) {
    case 'green':
    case 'suspect':
      return 'green';
    case 'yellow':
      return 'yellow';
    default:
      return 'none';
  }
}
