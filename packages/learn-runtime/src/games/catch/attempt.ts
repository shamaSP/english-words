/**
 * GAME-01 Catch — перебіг однієї спроби (attempt): 10 раундів, recall-хмара і результат.
 *
 * Джерела: GAME-01 Catch Spec v1.5 §2.4 (перервана спроба → ABANDONED, failure_reason), §5.1–5.2 (VIEWPORT_BLOCKED,
 * PAUSED, auto-pause на hidden, відновлення лише явною дією, suspended_from_state, скидання frame baseline),
 * §8.1 (ROUND_INTRO 1200 мс, reinforcement 1700 мс, inter-round transition 300 мс), §9, §11.1 (catch_accuracy),
 * §12 (машина станів), §15 (події round_started, round_completed, catch_attempt_*).
 *
 * Прочитання там, де текст мовчить (суворіше, не послаблює правил):
 * - Після раунду 10 одразу після reinforcement іде RECALL_SELECTION: «inter-round transition» — лише між раундами.
 * - Коли viewport знову придатний, VIEWPORT_BLOCKED знімається, але гра лишається на паузі до явного resume
 *   (§5.2: повернення до suspended_from_state — після явної дії); час без участі гравця не йде.
 * - Перехід між фазами відбувається точно в момент дедлайну на активному годиннику, решта кроку обробляється вже в новій фазі.
 * Recall (§10–§11): RECALL_SELECTION → «Готово» (рівно 5) → RECALL_FEEDBACK (без тайм-ауту) → «Продовжити» →
 * RESULT_SUCCESS (≥ 4/5, next_game_unlocked) або RESULT_RETRY. Правила хмари — `recall.ts`.
 */
import type { GameContentItem } from '../../content/preflight';
import { ActiveGameClock } from '../../clock/active-clock';
import { PRNG_ALGORITHM_VERSION, type Pcg32 } from '../../prng/pcg32';
import { createDomainRng } from '../../prng/seed';
import {
  CATCH_RECALL_PASS_THRESHOLD,
  CATCH_RECALL_TARGETS,
  buildRecallCloud,
  recallTagResult,
  selectRecallDistractors,
  type RecallRandomInt,
  type RecallTag,
  type RecallTagResult,
} from './recall';
import { CatchRoundEngine, type CatchControl, type CatchRoundEvent } from './round-engine';
import {
  CATCH_ITEMS_PER_ATTEMPT,
  CATCH_ROUND_ORDER_VERSION,
  buildCatchRoundPlan,
  type CatchRound,
  type CatchRoundPlan,
} from './round-plan';
import {
  CATCH_BALANCE_PROFILE_VERSION,
  CATCH_FALLING_PHYSICS_PROFILE_VERSION,
  CATCH_SPAWN_SCHEDULER_VERSION,
  CatchSpawnScheduler,
  type MeasureFallingText,
} from './spawn-scheduler';

/** Default Animation & Feedback Profile v1 (Catch §8.1). */
export const CATCH_TIMING_V1 = {
  roundIntroMs: 1200,
  reinforcementMs: 1700,
  transitionMs: 300,
} as const;
export const CATCH_ROUND_COUNT = 10;

/**
 * D-49 (власник 27.11.2026: «ігри… мають бути безкінечними і фіксувати рекорди»): у розділі «Ігри» раунди йдуть без
 * кінця. Кожні 10 раундів — нова п'ятірка слів (`nextItems`) і новий порядок раундів; recall не проводиться; гра
 * закінчується лише GAME OVER (шкала 0 %). Кожні 3 раунди предмети падають на 8 % швидше й частіше, до ×1.6.
 */
export const CATCH_ENDLESS = {
  speedStepRounds: 3,
  speedStep: 0.08,
  maxSpeedFactor: 1.6,
  /** D-50: 3 життя; неправильне слово чи бомба −1 життя. Рекорд — час гри. */
  lives: 3,
} as const;

export function catchEndlessSpeedFactor(roundsPlayed: number): number {
  const E = CATCH_ENDLESS;
  return Math.min(E.maxSpeedFactor, 1 + E.speedStep * Math.floor(roundsPlayed / E.speedStepRounds));
}

export interface CatchEndless {
  /** П'ятірка слів для циклу `cycle` (≥ 1). Не 5 валідних слів — повторюється попередня п'ятірка. */
  readonly nextItems: (cycle: number) => readonly GameContentItem[];
}

export type CatchAttemptPhase =
  | 'ROUND_INTRO'
  | 'ACTIVE_PLAY'
  | 'ROUND_SUCCESS'
  | 'ROUND_TRANSITION'
  | 'RECALL_SELECTION'
  | 'RECALL_FEEDBACK'
  | 'RESULT_SUCCESS'
  | 'RESULT_RETRY'
  | 'GAME_OVER'
  | 'ABANDONED';

/** Сцени з автономним часом — лише їх зупиняють PAUSED і VIEWPORT_BLOCKED (§5.2, §12). */
const SCENE_PHASES: ReadonlySet<CatchAttemptPhase> = new Set([
  'ROUND_INTRO',
  'ACTIVE_PLAY',
  'ROUND_SUCCESS',
  'ROUND_TRANSITION',
]);

/** Після них спроба не змінюється; abandon() не діє. */
const TERMINAL_PHASES: ReadonlySet<CatchAttemptPhase> = new Set([
  'GAME_OVER',
  'ABANDONED',
  'RESULT_SUCCESS',
  'RESULT_RETRY',
]);

export type CatchSuspension = 'PAUSED' | 'VIEWPORT_BLOCKED';

export type CatchAbandonReason =
  'user_exit' | 'reload_recovery' | 'crash_recovery' | 'superseded_attempt';

export interface CatchRoundStats {
  readonly correct_caught: number;
  readonly wrong_caught: number;
  readonly bombs_caught: number;
  readonly misses: number;
}

export type CatchAttemptEvent =
  | {
      readonly type: 'catch_attempt_started';
      readonly at: number;
      readonly attempt_id: string;
      readonly attempt_index: number;
      readonly rng_seed: string;
      readonly prng_algorithm_version: string;
      readonly spawn_scheduler_version: number;
      readonly balance_profile_version: number;
      readonly physics_profile_version: number;
      readonly round_order_version: string;
      readonly ordered_round_plan: readonly CatchRound[];
    }
  | { readonly type: 'phase_changed'; readonly at: number; readonly phase: CatchAttemptPhase }
  | {
      readonly type: 'round_started';
      readonly at: number;
      readonly round_index: number;
      readonly learning_item_id: string;
      readonly sense_id: string;
      readonly direction: CatchRound['direction'];
    }
  | ({ readonly at: number } & CatchRoundEvent)
  | ({
      readonly type: 'round_completed';
      readonly at: number;
      readonly round_index: number;
      readonly duration_active_ms: number;
    } & CatchRoundStats)
  | {
      readonly type: 'catch_attempt_failed';
      readonly at: number;
      readonly outcome: 'game_over' | 'recall_failed';
      /** `lives_depleted` — D-50, безкінечна гра. */
      readonly failure_reason: 'progress_zero' | 'recall_below_threshold' | 'lives_depleted';
    }
  | {
      readonly type: 'recall_submitted';
      readonly at: number;
      readonly selected_learning_item_ids: readonly string[];
      readonly selected_sense_ids: readonly string[];
      readonly target_learning_item_ids: readonly string[];
      readonly target_sense_ids: readonly string[];
      readonly distractor_learning_item_ids: readonly string[];
      readonly distractor_sense_ids: readonly string[];
      readonly correct_count: number;
      readonly passed: boolean;
    }
  | {
      readonly type: 'catch_attempt_completed';
      readonly at: number;
      readonly outcome: 'completed';
      readonly failure_reason: null;
    }
  | { readonly type: 'next_game_unlocked'; readonly at: number }
  | {
      readonly type: 'catch_attempt_abandoned';
      readonly at: number;
      readonly outcome: 'abandoned';
      readonly failure_reason: CatchAbandonReason;
    }
  | {
      readonly type: 'suspended';
      readonly at: number;
      readonly reason: CatchSuspension;
      readonly from: CatchAttemptPhase;
    }
  | { readonly type: 'resumed'; readonly at: number; readonly phase: CatchAttemptPhase };

export interface CatchAttemptInput {
  readonly attempt_id: string;
  readonly attempt_index: number;
  /** 16 hex, CSPRNG (Catch §3.1) — створює викликач. */
  readonly rng_seed: string;
  /** 5 item після preflight (Catch §2.2). */
  readonly items: readonly GameContentItem[];
  readonly distractorPool: readonly GameContentItem[];
  readonly measureFallingText: MeasureFallingText;
  /** Recall-кандидати поза сесією, упорядковані оркестратором за перевагою (§10.1); runtime бере перші 7 валідних. */
  readonly recallDistractorCandidates: readonly GameContentItem[];
  /** Незміщене ціле в [0, bound) із CSPRNG — порядок тегів для кожного показу (§10.1). */
  readonly recallRandomInt: RecallRandomInt;
  /** D-49: безкінечна гра розділу «Ігри»; без нього — навчальна гра з 10 раундів і recall. */
  readonly endless?: CatchEndless;
}

/** Підсумок для фінального екрана (§11). */
export interface CatchResult {
  readonly status: 'success' | 'retry' | 'game_over';
  readonly stats: CatchRoundStats;
  /** Ціле у відсотках або null (UI: «—»). */
  readonly catch_accuracy: number | null;
  /** X із X/5; null, якщо recall не проводився (GAME_OVER). */
  readonly recall_correct: number | null;
}

/** catch_accuracy (§11.1): ціле у відсотках або null, якщо ловлень correct/wrong не було (UI: «—»). */
export function catchAccuracy(
  stats: Pick<CatchRoundStats, 'correct_caught' | 'wrong_caught'>,
): number | null {
  const denominator = stats.correct_caught + stats.wrong_caught;
  return denominator === 0 ? null : Math.round((stats.correct_caught / denominator) * 100);
}

const emptyStats = (): {
  correct_caught: number;
  wrong_caught: number;
  bombs_caught: number;
  misses: number;
} => ({
  correct_caught: 0,
  wrong_caught: 0,
  bombs_caught: 0,
  misses: 0,
});

export class CatchAttempt {
  private planValue: CatchRoundPlan;
  private cycle = 0;
  private cycleItems: readonly GameContentItem[];
  private readonly cycleRng: Pcg32 | null;
  private readonly clock = new ActiveGameClock();
  private readonly scheduler: CatchSpawnScheduler;
  private items: ReadonlyMap<string, GameContentItem>;
  /** D-50: життя безкінечної гри між раундами. */
  private livesLeft: number = CATCH_ENDLESS.lives;
  private phaseValue: CatchAttemptPhase = 'ROUND_INTRO';
  private suspensionValue: CatchSuspension | null = null;
  private viewportOk = true;
  private roundIdx = 0; // 0-based
  private phaseDeadline = 0;
  private activePlayStartedAt = 0;
  private engine: CatchRoundEngine | null = null;
  private roundStats = emptyStats();
  private readonly totals = emptyStats();
  private nowMs = 0;
  private pendingEvents: CatchAttemptEvent[] = [];
  private readonly recallDistractors: readonly GameContentItem[];
  private recallTagsValue: RecallTag[] = [];
  private readonly selected = new Set<string>();
  private recallCorrect: number | null = null;

  constructor(readonly input: CatchAttemptInput) {
    // Fail-fast (§10.1): без 7 валідних recall-дистракторів attempt не запускається.
    // D-49: у безкінечній грі recall немає, тож і recall-дистрактори не потрібні.
    const recall = input.endless
      ? ({ ok: true, distractors: [] } as const)
      : selectRecallDistractors(input.items, input.recallDistractorCandidates);
    if (!recall.ok) throw new Error(`CATCH_INPUT_NOT_READY: ${recall.reason}`);
    this.recallDistractors = recall.distractors;
    this.planValue = buildCatchRoundPlan(input.items, input.rng_seed);
    this.cycleItems = input.items;
    this.cycleRng = input.endless ? createDomainRng('catch', input.rng_seed, 'round_order') : null;
    this.scheduler = new CatchSpawnScheduler(input.rng_seed, input.measureFallingText);
    this.items = new Map(input.items.map((i) => [i.learning_item_id, i]));
    this.pendingEvents.push({
      type: 'catch_attempt_started',
      at: 0,
      attempt_id: input.attempt_id,
      attempt_index: input.attempt_index,
      rng_seed: input.rng_seed,
      prng_algorithm_version: PRNG_ALGORITHM_VERSION,
      spawn_scheduler_version: CATCH_SPAWN_SCHEDULER_VERSION,
      balance_profile_version: CATCH_BALANCE_PROFILE_VERSION,
      physics_profile_version: CATCH_FALLING_PHYSICS_PROFILE_VERSION,
      round_order_version: CATCH_ROUND_ORDER_VERSION,
      ordered_round_plan: this.planValue.rounds,
    });
    this.enterRoundIntro(0);
  }

  get plan(): CatchRoundPlan {
    return this.planValue;
  }

  /** D-49: безкінечна гра розділу «Ігри». */
  get endless(): boolean {
    return this.input.endless !== undefined;
  }

  /** Номер поточного раунду від початку гри (1…); у навчальній грі — 1…10. */
  get roundNumber(): number {
    return this.cycle * CATCH_ROUND_COUNT + this.roundIdx + 1;
  }

  /** Правильні слова, спіймані за гру, зокрема в поточному раунді (рекорд D-49). */
  get correctCaughtSoFar(): number {
    return this.totals.correct_caught + (this.engine ? this.roundStats.correct_caught : 0);
  }

  /** D-50: життя безкінечної гри (3 → 0). */
  get lives(): number {
    return this.engine?.lives ?? this.livesLeft;
  }

  /** Множник швидкості безкінечної гри (1 — навчальна). */
  get speedFactor(): number {
    return this.endless ? catchEndlessSpeedFactor(this.roundNumber - 1) : 1;
  }

  get phase(): CatchAttemptPhase {
    return this.phaseValue;
  }

  get suspension(): CatchSuspension | null {
    return this.suspensionValue;
  }

  get activeTimeMs(): number {
    return this.nowMs;
  }

  get round(): CatchRound | null {
    return this.planValue.rounds[this.roundIdx] ?? null;
  }

  /**
   * Слово спроби за id — і з першої п'ятірки, і з наступних (D-49 endless: `nextItems`). UI бере ціль раунду звідси,
   * а не з `input.items`: інакше після 10-го раунду в безкінечній грі підпис цілі зникав (власник 02.12.2026, D-56).
   */
  item(learningItemId: string): GameContentItem | undefined {
    return this.items.get(learningItemId);
  }

  get roundEngine(): CatchRoundEngine | null {
    return this.engine;
  }

  /** Підсумки ловлення за спробу (§11). */
  get stats(): CatchRoundStats {
    return { ...this.totals };
  }

  /** Залишок таймера поточної фази (для UI); null — фаза без таймера. */
  get phaseRemainingMs(): number | null {
    return this.phaseValue === 'ROUND_INTRO' ||
      this.phaseValue === 'ROUND_SUCCESS' ||
      this.phaseValue === 'ROUND_TRANSITION'
      ? Math.max(this.phaseDeadline - this.nowMs, 0)
      : null;
  }

  /** Теги recall-хмари в порядку цього показу (порожньо до RECALL_SELECTION). */
  get recallTags(): readonly RecallTag[] {
    return this.recallTagsValue;
  }

  get selectedRecallIds(): ReadonlySet<string> {
    return this.selected;
  }

  /** «Готово» доступна лише при рівно 5 вибраних (§10). */
  get canSubmitRecall(): boolean {
    return this.phaseValue === 'RECALL_SELECTION' && this.selected.size === CATCH_RECALL_TARGETS;
  }

  /** Вибрати / зняти тег. Шостий вибір відхиляється (§10); після «Готово» теги заблоковані. */
  toggleRecallTag(learningItemId: string): boolean {
    if (this.phaseValue !== 'RECALL_SELECTION') return false;
    if (!this.recallTagsValue.some((t) => t.learning_item_id === learningItemId)) return false;
    if (this.selected.has(learningItemId)) {
      this.selected.delete(learningItemId);
      return true;
    }
    if (this.selected.size >= CATCH_RECALL_TARGETS) return false;
    this.selected.add(learningItemId);
    return true;
  }

  /** «Готово»: блокує вибір, перевіряє і показує feedback (RECALL_CHECK → RECALL_FEEDBACK). */
  submitRecall(): boolean {
    if (!this.canSubmitRecall) return false;
    const tags = this.recallTagsValue;
    const pick = (f: (t: RecallTag) => boolean) => tags.filter(f);
    const chosen = pick((t) => this.selected.has(t.learning_item_id));
    const targets = pick((t) => t.is_target);
    const distractors = pick((t) => !t.is_target);
    const correct = chosen.filter((t) => t.is_target).length;
    const passed = correct >= CATCH_RECALL_PASS_THRESHOLD;
    this.recallCorrect = correct;
    const ids = (xs: RecallTag[]) => xs.map((t) => t.learning_item_id).sort();
    const senses = (xs: RecallTag[]) => xs.map((t) => t.sense_id).sort();
    this.pendingEvents.push({
      type: 'recall_submitted',
      at: this.nowMs,
      selected_learning_item_ids: ids(chosen),
      selected_sense_ids: senses(chosen),
      target_learning_item_ids: ids(targets),
      target_sense_ids: senses(targets),
      distractor_learning_item_ids: ids(distractors),
      distractor_sense_ids: senses(distractors),
      correct_count: correct,
      passed,
    });
    this.pendingEvents.push(
      passed
        ? {
            type: 'catch_attempt_completed',
            at: this.nowMs,
            outcome: 'completed',
            failure_reason: null,
          }
        : {
            type: 'catch_attempt_failed',
            at: this.nowMs,
            outcome: 'recall_failed',
            failure_reason: 'recall_below_threshold',
          },
    );
    this.setPhase('RECALL_FEEDBACK', this.nowMs);
    return true;
  }

  /** Стан кожного тегу після перевірки; до «Готово» — null (правильність не підказується, §10.1). */
  recallResult(learningItemId: string): RecallTagResult | null {
    if (this.phaseValue === 'RECALL_SELECTION' || this.recallCorrect === null) return null;
    const tag = this.recallTagsValue.find((t) => t.learning_item_id === learningItemId);
    return tag ? recallTagResult(tag, this.selected.has(learningItemId)) : null;
  }

  /** «Продовжити» після feedback — лише явна дія, автопереходу немає (§10). */
  continueAfterRecall(): boolean {
    if (this.phaseValue !== 'RECALL_FEEDBACK' || this.recallCorrect === null) return false;
    if (this.recallCorrect >= CATCH_RECALL_PASS_THRESHOLD) {
      this.setPhase('RESULT_SUCCESS', this.nowMs);
      this.pendingEvents.push({ type: 'next_game_unlocked', at: this.nowMs });
    } else {
      this.setPhase('RESULT_RETRY', this.nowMs);
    }
    return true;
  }

  /** Дані фінального екрана (§11); null, поки спроба не завершена. */
  get result(): CatchResult | null {
    const status =
      this.phaseValue === 'RESULT_SUCCESS'
        ? 'success'
        : this.phaseValue === 'RESULT_RETRY'
          ? 'retry'
          : this.phaseValue === 'GAME_OVER'
            ? 'game_over'
            : null;
    if (!status) return null;
    return {
      status,
      stats: this.stats,
      catch_accuracy: catchAccuracy(this.totals),
      recall_correct: this.recallCorrect,
    };
  }

  /** Події, що накопичились поза frame() (старт, пауза, вихід). */
  drainEvents(): CatchAttemptEvent[] {
    const out = this.pendingEvents;
    this.pendingEvents = [];
    return out;
  }

  /** Кадр render-годинника (rAF timestamp). Повертає всі події, зокрема накопичені з drainEvents(). */
  frame(rafTimestampMs: number, control: CatchControl): CatchAttemptEvent[] {
    const events = this.drainEvents();
    if (!SCENE_PHASES.has(this.phaseValue)) return events;
    for (const step of this.clock.frame(rafTimestampMs)) {
      this.advance(this.nowMs + step, control, events);
      if (!SCENE_PHASES.has(this.phaseValue)) break;
    }
    return events;
  }

  /** Ручна пауза (кнопка) — лише в scene-based фазах. */
  pause(): void {
    this.suspend('PAUSED');
  }

  /** visibilitychange = hidden, згортання, втрата контексту → AUTO_PAUSE (§5.2). Повернення видимості нічого не відновлює. */
  onHidden(): void {
    this.suspend('PAUSED');
  }

  /** Результат перевірки minPlayScale (Shared §10, Catch §5.1). */
  setViewportEligible(ok: boolean): void {
    this.viewportOk = ok;
    if (!ok) {
      this.suspend('VIEWPORT_BLOCKED');
    } else if (this.suspensionValue === 'VIEWPORT_BLOCKED') {
      // Блок знято, але час піде лише після явного resume.
      this.suspensionValue = 'PAUSED';
      this.pendingEvents.push({
        type: 'suspended',
        at: this.nowMs,
        reason: 'PAUSED',
        from: this.phaseValue,
      });
    }
  }

  /** Явна дія користувача «Продовжити». Не діє, поки viewport непридатний. */
  resume(): boolean {
    if (this.suspensionValue === null || !this.viewportOk) return false;
    this.suspensionValue = null;
    this.clock.resume('manual_pause'); // скидає baseline кадру (§5.2: час у фоні не додається)
    this.pendingEvents.push({ type: 'resumed', at: this.nowMs, phase: this.phaseValue });
    return true;
  }

  /** Явний вихід до terminal state (§2.4). Відновлення після reload/crash виконує backend. */
  abandon(reason: CatchAbandonReason = 'user_exit'): void {
    if (TERMINAL_PHASES.has(this.phaseValue)) return;
    this.setPhase('ABANDONED', this.nowMs);
    this.engine = null;
    this.pendingEvents.push({
      type: 'catch_attempt_abandoned',
      at: this.nowMs,
      outcome: 'abandoned',
      failure_reason: reason,
    });
  }

  private suspend(reason: CatchSuspension): void {
    if (!SCENE_PHASES.has(this.phaseValue)) return;
    if (this.suspensionValue === 'VIEWPORT_BLOCKED' && reason === 'PAUSED') return; // блок сильніший
    if (this.suspensionValue === reason) return;
    this.suspensionValue = reason;
    this.clock.suspend('manual_pause');
    this.pendingEvents.push({ type: 'suspended', at: this.nowMs, reason, from: this.phaseValue });
  }

  private setPhase(phase: CatchAttemptPhase, at: number): void {
    this.phaseValue = phase;
    if (!SCENE_PHASES.has(phase)) this.suspensionValue = null;
    this.pendingEvents.push({ type: 'phase_changed', at, phase });
  }

  private enterRoundIntro(at: number): void {
    const r = this.planValue.rounds[this.roundIdx]!;
    this.setPhase('ROUND_INTRO', at);
    if (this.endless) this.scheduler.setSpeedFactor(this.speedFactor);
    this.phaseDeadline = at + CATCH_TIMING_V1.roundIntroMs;
    this.pendingEvents.push({
      type: 'round_started',
      at,
      round_index: r.round_index,
      learning_item_id: r.learning_item_id,
      sense_id: r.sense_id,
      direction: r.direction,
    });
  }

  /** Просунути активний час до `t`, виконуючи переходи фаз точно в їхні дедлайни. */
  private advance(t: number, control: CatchControl, out: CatchAttemptEvent[]): void {
    const flush = () => out.push(...this.drainEvents());
    for (;;) {
      flush();
      if (this.phaseValue === 'ACTIVE_PLAY') {
        this.playUntil(t, control, out);
        if (this.phaseValue === 'ACTIVE_PLAY' || !SCENE_PHASES.has(this.phaseValue)) break;
        continue; // ROUND_SUCCESS: дедлайн може настати в цьому ж кроці
      }
      if (!SCENE_PHASES.has(this.phaseValue) || this.phaseDeadline > t) break;
      const at = this.phaseDeadline;
      if (this.phaseValue === 'ROUND_INTRO') {
        const r = this.planValue.rounds[this.roundIdx]!;
        this.setPhase('ACTIVE_PLAY', at);
        this.activePlayStartedAt = at;
        this.roundStats = emptyStats();
        this.engine = new CatchRoundEngine(
          {
            round_index: r.round_index,
            direction: r.direction,
            target: this.items.get(r.learning_item_id)!,
            distractorPool: this.input.distractorPool,
          },
          this.scheduler,
          at,
          this.endless ? this.livesLeft : null,
        );
      } else if (this.phaseValue === 'ROUND_SUCCESS') {
        if (this.roundIdx + 1 >= CATCH_ROUND_COUNT && this.endless) {
          this.nextCycle();
          this.setPhase('ROUND_TRANSITION', at);
          this.phaseDeadline = at + CATCH_TIMING_V1.transitionMs;
        } else if (this.roundIdx + 1 >= CATCH_ROUND_COUNT) {
          this.setPhase('RECALL_SELECTION', at);
          this.recallTagsValue = buildRecallCloud(
            this.input.items,
            this.recallDistractors,
            this.input.recallRandomInt,
          );
        } else {
          this.setPhase('ROUND_TRANSITION', at);
          this.phaseDeadline = at + CATCH_TIMING_V1.transitionMs;
        }
      } else if (this.phaseValue === 'ROUND_TRANSITION') {
        this.roundIdx++;
        this.enterRoundIntro(at);
      }
    }
    flush();
    this.nowMs = t;
  }

  private playUntil(t: number, control: CatchControl, out: CatchAttemptEvent[]): void {
    const engine = this.engine!;
    for (const e of engine.step(t, control)) {
      const at =
        e.type === 'object_spawned'
          ? t
          : e.type === 'round_success' || e.type === 'game_over'
            ? e.at
            : e.crossing_time;
      out.push({ ...e, at });
      if (e.type === 'object_caught') {
        if (e.outcome === 'correct') this.roundStats.correct_caught++;
        else if (e.outcome === 'wrong') this.roundStats.wrong_caught++;
        else this.roundStats.bombs_caught++;
      } else if (e.type === 'object_missed') {
        this.roundStats.misses++;
      }
    }
    if (engine.lives !== null) this.livesLeft = engine.lives;
    if (engine.state === 'ACTIVE_PLAY') return;
    const endAt = Math.min(t, this.lastTerminalAt(out));
    for (const k of ['correct_caught', 'wrong_caught', 'bombs_caught', 'misses'] as const) {
      this.totals[k] += this.roundStats[k];
    }
    if (engine.state === 'ROUND_SUCCESS') {
      out.push({
        type: 'round_completed',
        at: endAt,
        round_index: this.planValue.rounds[this.roundIdx]!.round_index,
        duration_active_ms: endAt - this.activePlayStartedAt,
        ...this.roundStats,
      });
      this.setPhase('ROUND_SUCCESS', endAt);
      this.phaseDeadline = endAt + CATCH_TIMING_V1.reinforcementMs;
    } else {
      this.setPhase('GAME_OVER', endAt);
      this.pendingEvents.push({
        type: 'catch_attempt_failed',
        at: endAt,
        outcome: 'game_over',
        failure_reason: this.endless ? 'lives_depleted' : 'progress_zero',
      });
    }
    this.engine = null;
  }

  /** D-49: наступний цикл із 10 раундів — нова п'ятірка й новий порядок (детермінований від rng_seed і циклу). */
  private nextCycle(): void {
    this.cycle++;
    const proposed = this.input.endless!.nextItems(this.cycle);
    const ids = new Set(proposed.map((i) => i.learning_item_id));
    if (proposed.length === CATCH_ITEMS_PER_ATTEMPT && ids.size === CATCH_ITEMS_PER_ATTEMPT)
      this.cycleItems = proposed;
    const rng = this.cycleRng!;
    const seed = [rng.nextUint32(), rng.nextUint32()]
      .map((n) => n.toString(16).padStart(8, '0'))
      .join('');
    this.planValue = buildCatchRoundPlan(this.cycleItems, seed);
    this.items = new Map(
      [...this.items.values(), ...this.cycleItems].map((i) => [i.learning_item_id, i]),
    );
    this.roundIdx = -1; // ROUND_TRANSITION → roundIdx++ → 0
  }

  private lastTerminalAt(events: readonly CatchAttemptEvent[]): number {
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i]!;
      if (e.type === 'round_success' || e.type === 'game_over') return e.at;
    }
    return Number.POSITIVE_INFINITY;
  }
}
