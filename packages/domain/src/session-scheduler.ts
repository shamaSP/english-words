/**
 * Learning Session Scheduler — ТЗ v1.2 §20.8 (нормативно), §8.6, денна ціль і шлюз +5 — §8.4,
 * EC-LEARN-005..007, EC-VOC-004, TV-12, TV-13. Чиста функція: читання не змінює стан (§20.8).
 * Тлумачення неоднозначних місць — CONFLICTS N-17.
 */
import type { Instant, WordState } from './word-state';

/** ТЗ v1.2 §20.14 Configuration registry. Зміна значень = новий config_version (§20.14). */
export interface SessionSchedulerConfig {
  readonly backlogSoftLimit: number; // learning.backlog_soft_limit
  readonly backlogHardLimit: number; // learning.backlog_hard_limit
  readonly baseDailyTarget: number; // learning.default_daily_target
  readonly blockSize: number; // §7.5 «блок з 5»
  /** §8.4: first-test mastery останніх введених item ≥ 80 %. */
  readonly plusFiveMinFirstTestMastery: number;
}

export const SCHEDULER_V1 = {
  algorithmVersion: 'session-scheduler-v1',
  config: {
    backlogSoftLimit: 5,
    backlogHardLimit: 10,
    baseDailyTarget: 10,
    blockSize: 5,
    plusFiveMinFirstTestMastery: 0.8,
  } satisfies SessionSchedulerConfig,
} as const;

export interface SchedulerItem {
  readonly learningItemId: string;
  readonly state: WordState;
  /** Коли item увійшов у поточну чергу (ready_for_test, fallen, learning, …). */
  readonly queueEnteredAt: Instant | null;
  /** MemoryState.due_at (green/suspect/yellow). */
  readonly dueAt: Instant | null;
  readonly fallCount: number;
  /**
   * Чи можна взятися за item саме зараз. `false` — напр. LEARNING у паузі між exposure (§8.5: ≥2 інших item
   * або 20 с). Такі item рахуються в backlog, але не повертаються як next_action (N-17).
   */
  readonly actionable?: boolean;
}

export interface SchedulerInput {
  readonly now: Instant;
  /** Security/context-unavailable/session-expired (§20.8): перевіряються до черги. */
  readonly contextAvailable: boolean;
  readonly items: readonly SchedulerItem[];
  /** Item з відкритим TestCycle, що ще не завершив mastery (§8.4 backlog). */
  readonly openTestCycleItemIds: readonly string[];
  /** Активний (не завершений) LearningBlock: відновлюється з незмінним snapshot (TV-13). */
  readonly activeBlockId: string | null;
  /** Нових item, введених за поточний learning day. */
  readonly newItemsToday: number;
  /** Self Mode — 10; клас — teacher target 10–30, крок 5 (§8.4). */
  readonly dailyTarget: number;
  /** Частка першого TEST без помилки серед останніх введених item; `null` — даних ще немає. */
  readonly recentFirstTestMastery: number | null;
  readonly config?: SessionSchedulerConfig;
}

export type TargetStatus = 'in_progress' | 'paused_by_review' | 'reached';

export type PlusFiveGate =
  | { readonly open: true }
  | {
      readonly open: false;
      readonly reasons: readonly (
        'backlog' | 'first_test_mastery' | 'unresolved_lapse_or_retest'
      )[];
    };

export type NextAction =
  | { readonly kind: 'immediate_stop' }
  | { readonly kind: 'test'; readonly learningItemId: string; readonly priority: 100 }
  | { readonly kind: 'relearn'; readonly learningItemId: string; readonly priority: 90 }
  | { readonly kind: 'confirm'; readonly learningItemId: string; readonly priority: 80 }
  | { readonly kind: 'practice'; readonly learningItemId: string; readonly priority: 70 }
  | { readonly kind: 'learn'; readonly learningItemId: string; readonly priority: 60 }
  | { readonly kind: 'resume_block'; readonly blockId: string; readonly priority: 10 }
  | {
      readonly kind: 'new_block';
      readonly size: number;
      readonly priority: 10;
      readonly targetStatus: TargetStatus;
    }
  | {
      readonly kind: 'done_for_now';
      readonly reason:
        'backlog_hard_limit' | 'paused_by_review' | 'daily_target_reached' | 'nothing_available';
      readonly backlog: number;
      readonly targetStatus: TargetStatus;
      /** §20.8 крок 8: після цілі — optional practice / optional +5 тільки через шлюз. */
      readonly optionalPractice: boolean;
      readonly plusFive: PlusFiveGate;
    };

/** §8.4: LEARNING + READY_FOR_TEST + RELEARNING + READY_FOR_RETEST + відкриті test cycles (без подвійного рахунку). */
const BACKLOG_STATES: ReadonlySet<WordState> = new Set([
  'learning',
  'ready_for_test',
  'relearning',
  'ready_for_retest',
]);

export function computeBacklog(
  items: readonly SchedulerItem[],
  openTestCycleItemIds: readonly string[],
): number {
  const ids = new Set(openTestCycleItemIds);
  for (const i of items) if (BACKLOG_STATES.has(i.state)) ids.add(i.learningItemId);
  return ids.size;
}

/** §8.4 / EC-VOC-004: backlog ≤ 5, first-test mastery ≥ 80 %, немає FALLEN/RELEARNING/READY_FOR_RETEST. */
export function plusFiveGate(
  input: SchedulerInput,
  backlog: number,
  cfg: SessionSchedulerConfig,
): PlusFiveGate {
  const reasons: ('backlog' | 'first_test_mastery' | 'unresolved_lapse_or_retest')[] = [];
  if (backlog > cfg.backlogSoftLimit) reasons.push('backlog');
  if (
    input.recentFirstTestMastery == null ||
    input.recentFirstTestMastery < cfg.plusFiveMinFirstTestMastery
  ) {
    reasons.push('first_test_mastery');
  }
  if (
    input.items.some(
      (i) => i.state === 'fallen' || i.state === 'relearning' || i.state === 'ready_for_retest',
    )
  ) {
    reasons.push('unresolved_lapse_or_retest');
  }
  return reasons.length ? { open: false, reasons } : { open: true };
}

/** Tie-breaker §20.8: due/queue_entered_at ASC (null last) → fall_count DESC → learning_item_id ASC. */
function pick(
  items: readonly SchedulerItem[],
  at: (i: SchedulerItem) => Instant | null,
): SchedulerItem | undefined {
  return [...items].sort((a, b) => {
    const ta = at(a);
    const tb = at(b);
    if (ta !== tb) {
      if (ta == null) return 1;
      if (tb == null) return -1;
      return ta - tb;
    }
    if (a.fallCount !== b.fallCount) return b.fallCount - a.fallCount;
    return a.learningItemId < b.learningItemId ? -1 : a.learningItemId > b.learningItemId ? 1 : 0;
  })[0];
}

export function nextActivity(input: SchedulerInput): NextAction {
  if (!input.contextAvailable) return { kind: 'immediate_stop' };
  const cfg = input.config ?? SCHEDULER_V1.config;
  const now = input.now;
  const ready = input.items.filter((i) => i.actionable !== false);
  const inStates = (...s: WordState[]) => ready.filter((i) => s.includes(i.state));

  // 1. ready_for_test / ready_for_retest → earliest queue_entered_at (priority 100).
  const t = pick(inStates('ready_for_test', 'ready_for_retest'), (i) => i.queueEnteredAt);
  if (t) return { kind: 'test', learningItemId: t.learningItemId, priority: 100 };
  // 2. fallen / relearning → oldest unresolved lapse (90).
  const r = pick(inStates('fallen', 'relearning'), (i) => i.queueEnteredAt);
  if (r) return { kind: 'relearn', learningItemId: r.learningItemId, priority: 90 };
  // 3. suspect / yellow → earliest confirmation/due (80).
  const c = pick(inStates('suspect', 'yellow'), (i) => i.dueAt ?? i.queueEnteredAt);
  if (c) return { kind: 'confirm', learningItemId: c.learningItemId, priority: 80 };
  // 4. overdue green (due_at <= now) → earliest due_at (70).
  const p = pick(
    inStates('green').filter((i) => i.dueAt != null && i.dueAt <= now),
    (i) => i.dueAt,
  );
  if (p) return { kind: 'practice', learningItemId: p.learningItemId, priority: 70 };
  // 5. unfinished learning → oldest block/item (60).
  const l = pick(inStates('learning'), (i) => i.queueEnteredAt);
  if (l) return { kind: 'learn', learningItemId: l.learningItemId, priority: 60 };

  // 6. backlog: >10 → no new; 6–10 → max 5 (один блок); 0–5 → до денної цілі / шлюзу.
  const backlog = computeBacklog(input.items, input.openTestCycleItemIds);
  const gate = plusFiveGate(input, backlog, cfg);
  const optionalPractice = input.items.some((i) => i.state === 'green');
  const done = (
    reason:
      'backlog_hard_limit' | 'paused_by_review' | 'daily_target_reached' | 'nothing_available',
    targetStatus: TargetStatus,
  ): NextAction => ({
    kind: 'done_for_now',
    reason,
    backlog,
    targetStatus,
    optionalPractice,
    plusFive: gate,
  });
  const targetStatus: TargetStatus =
    input.newItemsToday >= input.dailyTarget ? 'reached' : 'in_progress';
  if (backlog > cfg.backlogHardLimit)
    return done('backlog_hard_limit', targetStatus === 'reached' ? 'reached' : 'paused_by_review');

  // 7. Базові 10 (EC-LEARN-006/007): блок дозволено, якщо backlog ≤ 10.
  //    Після базових 10 кожен блок — лише через шлюз +5, навіть у межах teacher target (§8.4, TV-12).
  const withinBase = input.newItemsToday < cfg.baseDailyTarget;
  if (withinBase || (targetStatus === 'in_progress' && gate.open)) {
    if (input.activeBlockId)
      return { kind: 'resume_block', blockId: input.activeBlockId, priority: 10 };
    return { kind: 'new_block', size: cfg.blockSize, priority: 10, targetStatus };
  }
  if (targetStatus === 'in_progress') return done('paused_by_review', 'paused_by_review');

  // 8. Ціль досягнута → optional practice або optional +5 тільки через шлюз (окрема дія учня).
  return done('daily_target_reached', 'reached');
}

/**
 * Учень просить ще +5 після досягнутої цілі (EC-VOC-004). Ті самі обов'язкові черги мають пріоритет;
 * блок — лише якщо шлюз відкритий, після блоку шлюз перераховується наступним викликом.
 */
export function requestPlusFive(input: SchedulerInput): NextAction {
  const base = nextActivity(input);
  if (base.kind !== 'done_for_now' || base.reason !== 'daily_target_reached') return base;
  if (!base.plusFive.open) return base;
  const cfg = input.config ?? SCHEDULER_V1.config;
  if (input.activeBlockId)
    return { kind: 'resume_block', blockId: input.activeBlockId, priority: 10 };
  return { kind: 'new_block', size: cfg.blockSize, priority: 10, targetStatus: 'reached' };
}
