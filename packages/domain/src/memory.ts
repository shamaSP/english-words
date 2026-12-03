import {
  type Card,
  FSRSVersion,
  Rating,
  State,
  createEmptyCard,
  fsrs,
  generatorParameters,
} from 'ts-fsrs';
import type { SchedulerGrade } from './grade';
import type { Instant } from './word-state';

/**
 * Версований набір параметрів планувальника. Будь-яка зміна пакета/алгоритму/параметрів —
 * нові scheduler_version і parameter_set_version (ТЗ v1.2 §20.12 «Upgrade rule», §20.21).
 * Усі значення записані явно, щоб оновлення дефолтів пакета не змінило поведінку мовчки.
 */
export interface SchedulerConfig {
  readonly schedulerVersion: string;
  readonly parameterSetVersion: string;
  readonly algorithm: 'fsrs_6';
  /** Точна версія пакета; перевіряється при створенні планувальника. */
  readonly packageVersion: string;
  readonly desiredRetention: number;
  readonly w: readonly number[];
  readonly enableFuzz: false;
  readonly enableShortTerm: boolean;
  readonly learningSteps: readonly `${number}${'m' | 'h' | 'd'}`[];
  readonly relearningSteps: readonly `${number}${'m' | 'h' | 'd'}`[];
  readonly maximumInterval: number;
}

/**
 * MVP baseline. ТЗ v1.2 §20.12/§20.14: FSRS-6, ts-fsrs 5.4.2, desired_retention 0.90,
 * офіційний 21-параметровий вектор, parameter_set = fsrs6_default_2026_09.
 * enable_fuzz=false — вимога детермінованого replay (§20.21, §20.25 «FSRS conformance fixture»).
 * Short-term/learning steps/max interval ТЗ не задає — взято дефолти пакета 5.4.2 (CONFLICTS N-12).
 */
export const FSRS6_BASELINE: SchedulerConfig = Object.freeze({
  schedulerVersion: 'fsrs_6+ts-fsrs@5.4.2',
  parameterSetVersion: 'fsrs6_default_2026_09',
  algorithm: 'fsrs_6',
  packageVersion: '5.4.2',
  desiredRetention: 0.9,
  w: Object.freeze([
    0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796, 1.4835,
    0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542,
  ]),
  enableFuzz: false,
  enableShortTerm: true,
  learningSteps: Object.freeze(['1m', '10m'] as const),
  relearningSteps: Object.freeze(['10m'] as const),
  maximumInterval: 36500,
} satisfies SchedulerConfig);

/** Серіалізований стан картки FSRS (memory_states.fsrs_state, Arch v1.4 App E). */
export interface FsrsSnapshot {
  readonly due: Instant;
  readonly stability: number;
  readonly difficulty: number;
  readonly scheduledDays: number;
  readonly learningSteps: number;
  readonly reps: number;
  readonly lapses: number;
  readonly state: 'new' | 'learning' | 'review' | 'relearning';
  readonly lastReview: Instant | null;
}

/** MemoryState (ТЗ v1.2 §20.12) — окремий агрегат від StudentWordState (§9.9). */
export interface MemoryState {
  readonly fsrs: FsrsSnapshot;
  /** Authoritative due_at; може відрізнятися від fsrs.due через примусову consolidation (§9.9, §10.2 п. 9). */
  readonly dueAt: Instant;
  readonly lastReviewAt: Instant | null;
  readonly schedulerVersion: string;
  readonly parameterSetVersion: string;
}

export class SchedulerVersionMismatchError extends Error {
  constructor(stateVersion: string, configVersion: string) {
    super(
      `MemoryState is pinned to ${stateVersion}; got scheduler ${configVersion} without migration`,
    );
  }
}

const STATE_NAMES = ['new', 'learning', 'review', 'relearning'] as const;
const GRADE_TO_RATING: Record<SchedulerGrade, Rating.Again | Rating.Hard | Rating.Good> = {
  again: Rating.Again,
  hard: Rating.Hard,
  good: Rating.Good,
};

function engine(config: SchedulerConfig) {
  // ТЗ v1.2 §20.12: exact pin; silent package upgrade заборонений.
  if (!FSRSVersion.startsWith(`v${config.packageVersion} `)) {
    throw new Error(`ts-fsrs ${FSRSVersion} does not match pinned ${config.packageVersion}`);
  }
  return fsrs(
    generatorParameters({
      request_retention: config.desiredRetention,
      w: [...config.w],
      enable_fuzz: config.enableFuzz,
      enable_short_term: config.enableShortTerm,
      learning_steps: [...config.learningSteps],
      relearning_steps: [...config.relearningSteps],
      maximum_interval: config.maximumInterval,
    }),
  );
}

function toSnapshot(c: Card): FsrsSnapshot {
  return {
    due: c.due.getTime(),
    stability: c.stability,
    difficulty: c.difficulty,
    scheduledDays: c.scheduled_days,
    learningSteps: c.learning_steps,
    reps: c.reps,
    lapses: c.lapses,
    state: STATE_NAMES[c.state as State],
    lastReview: c.last_review ? c.last_review.getTime() : null,
  };
}

function toCard(s: FsrsSnapshot): Card {
  return {
    due: new Date(s.due),
    stability: s.stability,
    difficulty: s.difficulty,
    elapsed_days: 0, // deprecated у ts-fsrs 5; обчислюється з last_review
    scheduled_days: s.scheduledDays,
    learning_steps: s.learningSteps,
    reps: s.reps,
    lapses: s.lapses,
    state: STATE_NAMES.indexOf(s.state) as State,
    last_review: s.lastReview == null ? undefined : new Date(s.lastReview),
  };
}

/**
 * Ініціалізація MemoryState при першому GREEN (TEST або Assessment): FSRS Good, але due_at
 * примусово = consolidation review наступного learning day (ТЗ v1.2 §9.9, §10.2 п. 9, EC-PRACT-001).
 * Межу learning day обчислює application за profile_timezone (§11) і передає сюди.
 */
export function initMemoryState(
  now: Instant,
  consolidationDueAt: Instant,
  config: SchedulerConfig = FSRS6_BASELINE,
): MemoryState {
  if (consolidationDueAt <= now) throw new Error('consolidation review must be in the future');
  const card = engine(config).next(createEmptyCard(new Date(now)), new Date(now), Rating.Good).card;
  return {
    fsrs: toSnapshot(card),
    dueAt: consolidationDueAt,
    lastReviewAt: now,
    schedulerVersion: config.schedulerVersion,
    parameterSetVersion: config.parameterSetVersion,
  };
}

/**
 * Formal review. Планувальник має збігатися з версією, до якої прив'язаний стан;
 * перехід на нову версію — лише через selectScheduler + явну активацію (ТЗ v1.2 §20.12, TV-17).
 */
export function reviewMemory(
  state: MemoryState,
  grade: SchedulerGrade,
  now: Instant,
  config: SchedulerConfig,
): MemoryState {
  if (
    state.schedulerVersion !== config.schedulerVersion ||
    state.parameterSetVersion !== config.parameterSetVersion
  ) {
    throw new SchedulerVersionMismatchError(
      `${state.schedulerVersion}/${state.parameterSetVersion}`,
      `${config.schedulerVersion}/${config.parameterSetVersion}`,
    );
  }
  const card = engine(config).next(toCard(state.fsrs), new Date(now), GRADE_TO_RATING[grade]).card;
  const fsrsSnapshot = toSnapshot(card);
  return { ...state, fsrs: fsrsSnapshot, dueAt: fsrsSnapshot.due, lastReviewAt: now };
}

/** Активація нової версії планувальника — явний feature flag/migration (ТЗ v1.2 §20.12, §20.21). */
export interface SchedulerActivation {
  /** null — нічого не активовано; кожен стан лишається на своїй версії. */
  readonly activatedConfig: SchedulerConfig | null;
}

/**
 * Який планувальник застосувати до наступної formal review цього стану.
 * Доступна, але не активована версія нічого не змінює; due_at не перераховується масово (TV-17).
 * Після активації нова версія застосовується до стану на наступному review, а не під час deploy.
 */
export function selectScheduler(
  state: MemoryState,
  registry: readonly SchedulerConfig[],
  activation: SchedulerActivation,
): SchedulerConfig {
  if (activation.activatedConfig) return activation.activatedConfig;
  const pinned = registry.find(
    (c) =>
      c.schedulerVersion === state.schedulerVersion &&
      c.parameterSetVersion === state.parameterSetVersion,
  );
  if (!pinned) {
    throw new Error(
      `No scheduler registered for ${state.schedulerVersion}/${state.parameterSetVersion}`,
    );
  }
  return pinned;
}

/**
 * Перенести стан на активовану версію перед review: FSRS-параметри стану зберігаються,
 * змінюються лише прив'язки версій; due_at не чіпається (новий due з'явиться після review).
 */
export function migrateMemoryState(state: MemoryState, to: SchedulerConfig): MemoryState {
  return {
    ...state,
    schedulerVersion: to.schedulerVersion,
    parameterSetVersion: to.parameterSetVersion,
  };
}
