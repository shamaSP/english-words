/**
 * GAME-02 Pop Rush — перебіг однієї спроби: 10 target-сесій із preview, recall і результат.
 *
 * Джерела: GAME-02 Pop Rush Spec v1.0 §4 (TARGET_PREVIEW → ACTIVE_TARGET → TARGET_END → NEXT_TARGET), §4.1 (preview
 * 1000 мс pause-aware, неінтерактивний), §5 (таймер — `target-engine.ts`), §10.1 (BASE містить інші LearningItem блоку
 * + зовнішні дистрактори), §12 (recall 12 тегів, рівно 5, ≥ 4/5; circle_incomplete при навмисному виході до 10/10),
 * §12.1, §13 (машина станів; PAUSED / VIEWPORT_BLOCKED — ортогональний шар, нічого не скидає), §15 (події, pop_accuracy).
 * D-32 / ERRATA E-16 (власник 16.11.2026): шкала енергії живе через усю спробу — стартує з `energyStartMs`,
 * залишок сесії переходить у наступну (preview її не витрачає); енергія 0 → RESULT_FAILED `energy_depleted`
 * без recall. Пройдені до того слова лишаються пройденими (їхні факти показів уже надіслано).
 *
 * Прочитання там, де текст мовчить:
 * - READY → Start — дія UI до створення attempt; спроба стартує одразу з TARGET_PREVIEW сесії 1.
 * - TARGET_END і NEXT_TARGET миттєві: у момент expiry одразу починається preview наступної сесії або RECALL_SELECT.
 * - Пауза як у Catch / Shared §8: auto-pause на hidden, відновлення лише явною дією; блок viewport сильніший за паузу.
 * - Recall (§12) за правилами, ідентичними Catch §10: спільний модуль `../catch/recall`.
 */
import { ActiveGameClock } from '../../clock/active-clock';
import type { GameContentItem } from '../../content/preflight';
import { PRNG_ALGORITHM_VERSION, type Pcg32 } from '../../prng/pcg32';
import { createDomainRng } from '../../prng/seed';
import {
  CATCH_RECALL_PASS_THRESHOLD as RECALL_PASS,
  CATCH_RECALL_TARGETS as RECALL_TARGETS,
  buildRecallCloud,
  recallTagResult,
  selectRecallDistractors,
  type RecallRandomInt,
  type RecallTag,
  type RecallTagResult,
} from '../catch/recall';
import {
  POP_RUSH_TIMER,
  PopRushTargetEngine,
  type PopRushTargetEvent,
  type PopRushTimerProfile,
} from './target-engine';
import {
  POP_RUSH_ITEMS_PER_ATTEMPT,
  POP_RUSH_TARGET_ORDER_VERSION,
  POP_RUSH_TARGET_SESSIONS,
  buildPopRushTargetPlan,
  type PopRushTargetPlan,
  type PopRushTargetSession,
} from './target-plan';
import {
  POP_RUSH_BALANCE_PROFILE_VERSION,
  POP_RUSH_SCHEDULER_VERSION,
  PopRushWaveScheduler,
  type MeasurePlaqueText,
} from './wave-scheduler';

/** Pop Rush §4.1, §14. */
export const POP_RUSH_PREVIEW_MS = 1000;

export type PopRushAttemptPhase =
  | 'TARGET_PREVIEW'
  | 'ACTIVE_TARGET'
  | 'RECALL_SELECT'
  | 'RECALL_CHECKED'
  | 'RESULT_SUCCESS'
  | 'RESULT_FAILED'
  | 'ABANDONED';

const SCENE_PHASES: ReadonlySet<PopRushAttemptPhase> = new Set(['TARGET_PREVIEW', 'ACTIVE_TARGET']);
const TERMINAL_PHASES: ReadonlySet<PopRushAttemptPhase> = new Set([
  'RESULT_SUCCESS',
  'RESULT_FAILED',
  'ABANDONED',
]);

export type PopRushSuspension = 'PAUSED' | 'VIEWPORT_BLOCKED';
export type PopRushFailureReason =
  | 'recall_failed'
  | 'circle_incomplete'
  | 'energy_depleted'
  /** D-50: безкінечна гра — закінчилися життя. */
  | 'lives_depleted';
export type PopRushAbandonReason = 'reload_recovery' | 'crash_recovery' | 'superseded_attempt';

export type PopRushAttemptEvent =
  | {
      readonly type: 'pop_attempt_started';
      readonly at: number;
      readonly attempt_id: string;
      readonly attempt_index: number;
      readonly rng_seed: string;
      readonly prng_algorithm_version: string;
      readonly target_order_version: string;
      readonly scheduler_version: number;
      readonly balance_profile_version: number;
      readonly target_plan: readonly PopRushTargetSession[];
    }
  | { readonly type: 'phase_changed'; readonly at: number; readonly phase: PopRushAttemptPhase }
  | ({ readonly type: 'pop_target_preview_started'; readonly at: number } & PopRushTargetSession)
  | {
      readonly type: 'pop_target_session_started';
      readonly at: number;
      readonly target_session_index: number;
      readonly survive_ms: number;
      readonly energy_start_ms: number;
    }
  | PopRushTargetEvent
  | {
      readonly type: 'recall_submitted';
      readonly at: number;
      readonly selected_learning_item_ids: readonly string[];
      readonly selected_sense_ids: readonly string[];
      readonly correct_count: number;
      readonly passed: boolean;
    }
  | {
      readonly type: 'pop_attempt_completed';
      readonly at: number;
      readonly recall_correct_count: number;
      readonly pop_accuracy: number | null;
    }
  | {
      readonly type: 'pop_attempt_failed';
      readonly at: number;
      readonly failure_reason: PopRushFailureReason;
    }
  | { readonly type: 'next_game_unlocked'; readonly at: number }
  /** D-50: безкінечна гра — неправильне натискання забрало життя. */
  | { readonly type: 'pop_life_lost'; readonly at: number; readonly lives_left: number }
  | {
      readonly type: 'pop_attempt_abandoned';
      readonly at: number;
      readonly failure_reason: PopRushAbandonReason;
    }
  | {
      readonly type: 'suspended';
      readonly at: number;
      readonly reason: PopRushSuspension;
      readonly from: PopRushAttemptPhase;
    }
  | { readonly type: 'resumed'; readonly at: number; readonly phase: PopRushAttemptPhase };

export interface PopRushAttemptInput {
  readonly attempt_id: string;
  readonly attempt_index: number;
  /** 16 hex із CSPRNG (Shared §7) — створює викликач. */
  readonly rng_seed: string;
  /** 5 item після preflight (§2). */
  readonly items: readonly GameContentItem[];
  /** Зовнішні валідні дистрактори BASE pool (§10.1). Інші item блоку додаються автоматично. */
  readonly baseDistractors: readonly GameContentItem[];
  /** Додаткові кандидати EXPANDED phase (§10.2). */
  readonly expandedDistractors: readonly GameContentItem[];
  readonly measurePlaqueText: MeasurePlaqueText;
  /** Recall-кандидати поза сесією, упорядковані оркестратором (§12); runtime бере перші 7 валідних. */
  readonly recallDistractorCandidates: readonly GameContentItem[];
  /** Незміщене ціле з CSPRNG — порядок тегів для кожного показу. */
  readonly recallRandomInt: RecallRandomInt;
  /** D-32: профіль таймера й енергії; за замовчуванням `POP_RUSH_TIMER` (параметр — для тестів балансу). */
  readonly timer?: PopRushTimerProfile;
  /** D-49: безкінечна гра розділу «Ігри»; без нього — навчальна гра з 10 слів і recall. */
  readonly endless?: PopRushEndless;
}

/**
 * D-49 + D-50 (власник 27.11.2026 07:57: «в швидкій вибір додаємо 5 життів за кожен неправильний вибір забираємо
 * життя і потрібно переосмислити механіку гри повністю»; вибір у чаті: «Ціль + бульбашки, 3 влучання», пропуск —
 * без покарання). Безкінечна гра розділу «Ігри»: ціль угорі, бульбашки зі словами з'являються й зникають; 3 правильні
 * натискання — наступне слово (кожні 10 — нова п'ятірка). Таймера слова й шкали сили немає. Неправильне натискання
 * −1 життя, 5 життів; правильна бульбашка, що зникла, нічого не забирає. Кожні 5 слів бульбашки на 10 % швидші, до ×1.7.
 * Рекорд — правильні вибори.
 */
export const POP_RUSH_ENDLESS = {
  lives: 5,
  hitsPerWord: 3,
  speedStepWords: 5,
  speedStep: 0.1,
  maxSpeedFactor: 1.7,
} as const;

/** Профіль таймера безкінечної гри: слово не закінчується за часом, сила не витрачається (D-50). */
const ENDLESS_TIMER: PopRushTimerProfile = {
  ...POP_RUSH_TIMER,
  surviveMs: 1e12,
  energyStartMs: 1e12,
  energyCapMs: 1e12,
  wrongPenaltyMs: 0,
};

export function popRushEndlessSpeedFactor(wordsDone: number): number {
  const E = POP_RUSH_ENDLESS;
  return Math.min(E.maxSpeedFactor, 1 + E.speedStep * Math.floor(wordsDone / E.speedStepWords));
}

export interface PopRushEndless {
  /** П'ятірка слів для циклу `cycle` (≥ 1). Не 5 різних слів — повторюється попередня п'ятірка. */
  readonly nextItems: (cycle: number) => readonly GameContentItem[];
}

export interface PopRushResult {
  readonly status: 'success' | 'failed';
  readonly failure_reason: PopRushFailureReason | null;
  readonly completed_sessions: number;
  readonly correct_taps: number;
  readonly wrong_taps: number;
  /** §15.1: ціле у відсотках або null (UI: «—»). */
  readonly pop_accuracy: number | null;
  readonly recall_correct: number | null;
}

/** pop_accuracy = correct / (correct + wrong) × 100 (§15.1); expired не входять. */
export function popAccuracy(correct: number, wrong: number): number | null {
  const d = correct + wrong;
  return d === 0 ? null : Math.round((correct / d) * 100);
}

export class PopRushAttempt {
  private planValue: PopRushTargetPlan;
  private cycle = 0;
  private cycleItems: readonly GameContentItem[];
  private readonly cycleRng: Pcg32 | null;
  private readonly clock = new ActiveGameClock();
  private readonly scheduler: PopRushWaveScheduler;
  private items: ReadonlyMap<string, GameContentItem>;
  private readonly recallDistractors: readonly GameContentItem[];
  private phaseValue: PopRushAttemptPhase = 'TARGET_PREVIEW';
  private suspensionValue: PopRushSuspension | null = null;
  private viewportOk = true;
  private sessionIdx = 0;
  private previewDeadline = 0;
  private engineValue: PopRushTargetEngine | null = null;
  /** D-32: енергія між сесіями (залишок попередньої). */
  private energyCarryMs: number;
  private readonly timer: PopRushTimerProfile;
  private completed = 0;
  private correctTaps = 0;
  /** D-50: життя й влучання в поточне слово (лише безкінечна гра). */
  private livesLeft: number = POP_RUSH_ENDLESS.lives;
  private hits = 0;
  private sessionWrong = 0;
  private wrongTaps = 0;
  private nowMs = 0;
  private pending: PopRushAttemptEvent[] = [];
  private recallTagsValue: RecallTag[] = [];
  private readonly selected = new Set<string>();
  private recallCorrect: number | null = null;
  private failure: PopRushFailureReason | null = null;

  constructor(readonly input: PopRushAttemptInput) {
    // D-49: у безкінечній грі recall немає.
    const recall = input.endless
      ? ({ ok: true, distractors: [] } as const)
      : selectRecallDistractors(input.items, input.recallDistractorCandidates);
    if (!recall.ok) throw new Error(`LEARN_GAME_INPUT_NOT_READY: ${recall.reason}`);
    this.recallDistractors = recall.distractors;
    this.timer = input.endless ? ENDLESS_TIMER : (input.timer ?? POP_RUSH_TIMER);
    this.energyCarryMs = this.timer.energyStartMs;
    this.planValue = buildPopRushTargetPlan(input.items, input.rng_seed);
    this.cycleItems = input.items;
    this.cycleRng = input.endless
      ? createDomainRng('pop_rush', input.rng_seed, 'target_order')
      : null;
    this.scheduler = new PopRushWaveScheduler(input.rng_seed, input.measurePlaqueText);
    this.items = new Map(input.items.map((i) => [i.learning_item_id, i]));
    this.pending.push({
      type: 'pop_attempt_started',
      at: 0,
      attempt_id: input.attempt_id,
      attempt_index: input.attempt_index,
      rng_seed: input.rng_seed,
      prng_algorithm_version: PRNG_ALGORITHM_VERSION,
      target_order_version: POP_RUSH_TARGET_ORDER_VERSION,
      scheduler_version: POP_RUSH_SCHEDULER_VERSION,
      balance_profile_version: POP_RUSH_BALANCE_PROFILE_VERSION,
      target_plan: this.planValue.sessions,
    });
    this.enterPreview(0);
  }

  get phase(): PopRushAttemptPhase {
    return this.phaseValue;
  }
  get suspension(): PopRushSuspension | null {
    return this.suspensionValue;
  }
  get activeTimeMs(): number {
    return this.nowMs;
  }
  get plan(): PopRushTargetPlan {
    return this.planValue;
  }
  /** D-49: безкінечна гра розділу «Ігри». */
  get endless(): boolean {
    return this.input.endless !== undefined;
  }
  /** D-50: життя безкінечної гри (5 → 0). */
  get lives(): number {
    return this.livesLeft;
  }
  /** D-50: влучання в поточне слово (0…3). */
  get hitsOnWord(): number {
    return this.hits;
  }
  /** Правильні натискання за гру (рекорд безкінечної гри, D-50). */
  get correctChoices(): number {
    return this.correctTaps;
  }
  /** Номер поточного слова-цілі від початку гри (1…). */
  get wordNumber(): number {
    return this.cycle * POP_RUSH_TARGET_SESSIONS + this.sessionIdx + 1;
  }
  get session(): PopRushTargetSession | null {
    return this.planValue.sessions[this.sessionIdx] ?? null;
  }
  get engine(): PopRushTargetEngine | null {
    return this.engineValue;
  }
  /** Завершені target-сесії 0…10 (§11). */
  /** Енергія зараз (мс): у сесії — з рушія, між сесіями — перенесений залишок. */
  get energyMs(): number {
    return this.engineValue ? this.engineValue.energyMs : this.energyCarryMs;
  }
  get completedSessions(): number {
    return this.completed;
  }
  get previewRemainingMs(): number | null {
    return this.phaseValue === 'TARGET_PREVIEW'
      ? Math.max(0, this.previewDeadline - this.nowMs)
      : null;
  }
  get recallTags(): readonly RecallTag[] {
    return this.recallTagsValue;
  }
  get selectedRecallIds(): ReadonlySet<string> {
    return this.selected;
  }
  get canSubmitRecall(): boolean {
    return this.phaseValue === 'RECALL_SELECT' && this.selected.size === RECALL_TARGETS;
  }

  item(learningItemId: string): GameContentItem | undefined {
    return this.items.get(learningItemId);
  }

  /** Tap по об'єкту (§8): момент — поточний активний час; обробляється на наступному кроці. */
  tap(objectId: string): void {
    if (this.phaseValue !== 'ACTIVE_TARGET' || this.suspensionValue) return;
    this.engineValue?.tap(objectId, this.nowMs);
  }

  toggleRecallTag(learningItemId: string): boolean {
    if (this.phaseValue !== 'RECALL_SELECT') return false;
    if (!this.recallTagsValue.some((t) => t.learning_item_id === learningItemId)) return false;
    if (this.selected.has(learningItemId)) {
      this.selected.delete(learningItemId);
      return true;
    }
    if (this.selected.size >= RECALL_TARGETS) return false;
    this.selected.add(learningItemId);
    return true;
  }

  submitRecall(): boolean {
    if (!this.canSubmitRecall) return false;
    const chosen = this.recallTagsValue.filter((t) => this.selected.has(t.learning_item_id));
    const correct = chosen.filter((t) => t.is_target).length;
    const passed = correct >= RECALL_PASS;
    this.recallCorrect = correct;
    this.pending.push({
      type: 'recall_submitted',
      at: this.nowMs,
      selected_learning_item_ids: chosen.map((t) => t.learning_item_id).sort(),
      selected_sense_ids: chosen.map((t) => t.sense_id).sort(),
      correct_count: correct,
      passed,
    });
    this.setPhase('RECALL_CHECKED', this.nowMs);
    return true;
  }

  recallResult(learningItemId: string): RecallTagResult | null {
    if (this.phaseValue === 'RECALL_SELECT' || this.recallCorrect === null) return null;
    const tag = this.recallTagsValue.find((t) => t.learning_item_id === learningItemId);
    return tag ? recallTagResult(tag, this.selected.has(learningItemId)) : null;
  }

  /** «Продовжити» після feedback (§12: feedback до явної дії). */
  continueAfterRecall(): boolean {
    if (this.phaseValue !== 'RECALL_CHECKED' || this.recallCorrect === null) return false;
    if (this.recallCorrect >= RECALL_PASS) {
      this.setPhase('RESULT_SUCCESS', this.nowMs);
      this.pending.push({
        type: 'pop_attempt_completed',
        at: this.nowMs,
        recall_correct_count: this.recallCorrect,
        pop_accuracy: popAccuracy(this.correctTaps, this.wrongTaps),
      });
      this.pending.push({ type: 'next_game_unlocked', at: this.nowMs });
    } else {
      this.fail('recall_failed');
    }
    return true;
  }

  /** Навмисний вихід / restart до 10/10 → FAILED: circle_incomplete (§12.1). */
  exitEarly(): void {
    if (TERMINAL_PHASES.has(this.phaseValue) || this.completed >= POP_RUSH_TARGET_SESSIONS) return;
    this.engineValue = null;
    this.fail('circle_incomplete');
  }

  /** Технічне переривання (reload/crash) → ABANDONED за Shared Contract (§12.1). */
  abandon(reason: PopRushAbandonReason): void {
    if (TERMINAL_PHASES.has(this.phaseValue)) return;
    this.engineValue = null;
    this.setPhase('ABANDONED', this.nowMs);
    this.pending.push({ type: 'pop_attempt_abandoned', at: this.nowMs, failure_reason: reason });
  }

  get result(): PopRushResult | null {
    if (this.phaseValue !== 'RESULT_SUCCESS' && this.phaseValue !== 'RESULT_FAILED') return null;
    return {
      status: this.phaseValue === 'RESULT_SUCCESS' ? 'success' : 'failed',
      failure_reason: this.failure,
      completed_sessions: this.completed,
      correct_taps: this.correctTaps,
      wrong_taps: this.wrongTaps,
      pop_accuracy: popAccuracy(this.correctTaps, this.wrongTaps),
      recall_correct: this.recallCorrect,
    };
  }

  drainEvents(): PopRushAttemptEvent[] {
    const out = this.pending;
    this.pending = [];
    return out;
  }

  /** Кадр render-годинника (rAF timestamp). */
  frame(rafTimestampMs: number): PopRushAttemptEvent[] {
    const events = this.drainEvents();
    if (!SCENE_PHASES.has(this.phaseValue)) return events;
    for (const step of this.clock.frame(rafTimestampMs)) {
      this.advance(this.nowMs + step, events);
      if (!SCENE_PHASES.has(this.phaseValue)) break;
    }
    return events;
  }

  pause(): void {
    this.suspend('PAUSED');
  }
  onHidden(): void {
    this.suspend('PAUSED');
  }
  setViewportEligible(ok: boolean): void {
    this.viewportOk = ok;
    if (!ok) this.suspend('VIEWPORT_BLOCKED');
    else if (this.suspensionValue === 'VIEWPORT_BLOCKED') {
      this.suspensionValue = 'PAUSED';
      this.pending.push({
        type: 'suspended',
        at: this.nowMs,
        reason: 'PAUSED',
        from: this.phaseValue,
      });
    }
  }
  resume(): boolean {
    if (this.suspensionValue === null || !this.viewportOk) return false;
    this.suspensionValue = null;
    this.clock.resume('manual_pause');
    this.pending.push({ type: 'resumed', at: this.nowMs, phase: this.phaseValue });
    return true;
  }

  private suspend(reason: PopRushSuspension): void {
    if (!SCENE_PHASES.has(this.phaseValue)) return;
    if (this.suspensionValue === 'VIEWPORT_BLOCKED' && reason === 'PAUSED') return;
    if (this.suspensionValue === reason) return;
    this.suspensionValue = reason;
    this.clock.suspend('manual_pause');
    this.pending.push({ type: 'suspended', at: this.nowMs, reason, from: this.phaseValue });
  }

  private fail(reason: PopRushFailureReason): void {
    this.failure = reason;
    this.setPhase('RESULT_FAILED', this.nowMs);
    this.pending.push({ type: 'pop_attempt_failed', at: this.nowMs, failure_reason: reason });
  }

  private setPhase(phase: PopRushAttemptPhase, at: number): void {
    this.phaseValue = phase;
    if (!SCENE_PHASES.has(phase)) this.suspensionValue = null;
    this.pending.push({ type: 'phase_changed', at, phase });
  }

  private enterPreview(at: number): void {
    const s = this.planValue.sessions[this.sessionIdx]!;
    this.setPhase('TARGET_PREVIEW', at);
    this.previewDeadline = at + POP_RUSH_PREVIEW_MS;
    this.pending.push({ type: 'pop_target_preview_started', at, ...s });
  }

  private startSession(at: number): void {
    const s = this.planValue.sessions[this.sessionIdx]!;
    const target = this.items.get(s.learning_item_id)!;
    // §10.1: BASE = інші LearningItem блоку + зовнішні валідні дистрактори.
    const others = this.cycleItems.filter((i) => i.learning_item_id !== target.learning_item_id);
    const timer = this.timer;
    if (this.endless) {
      this.scheduler.setSpeedFactor(popRushEndlessSpeedFactor(this.completed));
      this.hits = 0;
      this.sessionWrong = 0;
    }
    this.setPhase('ACTIVE_TARGET', at);
    this.engineValue = new PopRushTargetEngine(
      {
        target_session_index: s.target_session_index,
        direction: s.direction,
        target,
        basePool: [...others, ...this.input.baseDistractors],
        expandedPool: this.input.expandedDistractors,
      },
      this.scheduler,
      at,
      this.energyCarryMs,
      timer,
    );
    this.pending.push({
      type: 'pop_target_session_started',
      at,
      target_session_index: s.target_session_index,
      survive_ms: this.timer.surviveMs,
      energy_start_ms: this.energyCarryMs,
    });
  }

  /**
   * D-50: події рушія в безкінечній грі. Повертає true, якщо слово завершено (3 влучання) і цикл `advance` має
   * продовжитися з preview наступного; false — слово триває або гру завершено.
   */
  private advanceEndless(
    engine: PopRushTargetEngine,
    evs: readonly PopRushTargetEvent[],
    out: PopRushAttemptEvent[],
  ): boolean {
    for (const e of evs) {
      out.push(e);
      if (e.type !== 'object_tapped') continue;
      if (e.correct) {
        this.correctTaps++;
        this.hits++;
      } else {
        this.wrongTaps++;
        this.sessionWrong++;
        this.livesLeft--;
        out.push({ type: 'pop_life_lost', at: e.at, lives_left: this.livesLeft });
        if (this.livesLeft <= 0) {
          this.engineValue = null;
          this.nowMs = e.at;
          this.fail('lives_depleted');
          return false;
        }
      }
      if (this.hits >= POP_RUSH_ENDLESS.hitsPerWord) {
        const s = this.planValue.sessions[this.sessionIdx]!;
        out.push({
          type: 'target_session_completed',
          at: e.at,
          target_session_index: s.target_session_index,
          correct_taps: this.hits,
          wrong_taps: this.sessionWrong,
          active_elapsed_ms: e.at - engine.startMs,
          energy_left_ms: 0,
        });
        this.completed++;
        this.engineValue = null;
        if (this.sessionIdx + 1 >= POP_RUSH_TARGET_SESSIONS) this.nextCycle();
        else this.sessionIdx++;
        this.enterPreview(e.at);
        return true;
      }
    }
    return false;
  }

  /** D-49: наступні 10 слів-цілей — нова п'ятірка й новий порядок (детермінований від rng_seed і циклу). */
  private nextCycle(): void {
    this.cycle++;
    const proposed = this.input.endless!.nextItems(this.cycle);
    if (
      proposed.length === POP_RUSH_ITEMS_PER_ATTEMPT &&
      new Set(proposed.map((i) => i.learning_item_id)).size === POP_RUSH_ITEMS_PER_ATTEMPT
    )
      this.cycleItems = proposed;
    const rng = this.cycleRng!;
    const seed = [rng.nextUint32(), rng.nextUint32()]
      .map((n) => n.toString(16).padStart(8, '0'))
      .join('');
    this.planValue = buildPopRushTargetPlan(this.cycleItems, seed);
    this.items = new Map(
      [...this.items.values(), ...this.cycleItems].map((i) => [i.learning_item_id, i]),
    );
    this.sessionIdx = 0;
  }

  private advance(t: number, out: PopRushAttemptEvent[]): void {
    const flush = () => out.push(...this.drainEvents());
    for (;;) {
      flush();
      if (this.phaseValue === 'TARGET_PREVIEW') {
        if (this.previewDeadline > t) break;
        this.startSession(this.previewDeadline);
        continue;
      }
      if (this.phaseValue !== 'ACTIVE_TARGET') break;
      const engine = this.engineValue!;
      const evs = engine.advance(t);
      if (this.endless) {
        if (this.advanceEndless(engine, evs, out)) continue;
        break;
      }
      out.push(...evs);
      for (const e of evs) {
        if (e.type === 'object_tapped') {
          if (e.correct) this.correctTaps++;
          else this.wrongTaps++;
        }
      }
      if (!engine.isEnded) break;
      if (engine.outcome === 'depleted') {
        // D-32: енергія 0 → кінець гри.
        const at = evs.find((e) => e.type === 'energy_depleted')!.at;
        this.energyCarryMs = 0;
        this.engineValue = null;
        this.nowMs = at;
        this.fail('energy_depleted');
        break;
      }
      // TARGET_END → NEXT_TARGET (§4, §13).
      const done = evs.find((e) => e.type === 'target_session_completed')!;
      const end = done.at;
      if (done.type === 'target_session_completed') this.energyCarryMs = done.energy_left_ms;
      this.completed++;
      this.engineValue = null;
      if (this.endless && this.sessionIdx + 1 >= POP_RUSH_TARGET_SESSIONS) {
        this.nextCycle();
        this.enterPreview(end);
        continue;
      }
      if (!this.endless && this.completed >= POP_RUSH_TARGET_SESSIONS) {
        this.setPhase('RECALL_SELECT', end);
        this.recallTagsValue = buildRecallCloud(
          this.input.items,
          this.recallDistractors,
          this.input.recallRandomInt,
        );
        break;
      }
      this.sessionIdx++;
      this.enterPreview(end);
    }
    flush();
    this.nowMs = t;
  }
}
