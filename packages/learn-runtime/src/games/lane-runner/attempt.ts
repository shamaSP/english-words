/**
 * GAME-03 Lane Runner — спроба: вибір цілі, gate snapshot, фізика, crossing resolve, дистанція, GAME OVER.
 *
 * Джерела: GAME-03 Lane Runner Spec v1.0 §2 (pool known + new_today, eligibility, без повтору тієї самої EN-форми поспіль),
 * §3 (typo-distractors — `typo.ts`), §4 (сцена 390×620, plaques 116×64, decision line Y 454, spawn Y 72, exit Y 635, lane
 * centers), §5 (difficulty tiers за дистанцією), §5.1 (speed ramp), §6 (безперервний рух, один resolve на crossing, точний
 * crossing у кроці, один unresolved gate, наступний gate одразу після resolve), §6.3 (runner 520 LU/s, nearest lane, tie →
 * нижчий індекс), §7 (8.0 m/s активного часу; final distance — у момент crossing останньої дозволеної лімітом помилки), §8, §9 (error events і
 * review), §10 (стани), §11 (PRNG-домени, gate snapshot), §12 (події), §15 (константи); ADR-0009 §4 (outcome: ≥ 1 fact →
 * completed, інакше failed / no_progress), §5 (pool ≥ 5), §7 (домени `lane_runner:v1:<seed>:target_order | lane_placement |
 * distractor_selection`).
 *
 * Тлумачення агента (12.11.2026, N-35):
 * - y gate = верхній край групи plaques (§4.1 «top edge of gate group»); crossing — коли цей y перетинає 454, exit — коли > 635.
 * - Перший gate спавниться в момент старту ACTIVE; наступний — у момент crossing попереднього (§6.2), рух за залишок кроку.
 * - Ціль: рівномірно з eligible item, чия EN-довжина в межах tier (§5), крім попередньої EN-форми (§2.1). Якщо таких немає —
 *   з усіх eligible, крім попередньої форми; якщо й таких немає — з усіх.
 * - Runner стартує на lane 0. Коли новий gate має іншу кількість lanes, цільова lane runner = найближчий центр нової геометрії
 *   до поточної цілі (як у затвердженому прототипі v6_7: ліва → 0, права → 2).
 * - GAME_OVER_PENDING триває 900 мс активного часу (§10: «короткий visual feedback»; число не задано).
 * - Distractors: 2 lanes — один із кандидатів з однією заміною (якщо немає — з двома); 3 lanes — два різні, спершу з однією
 *   заміною. Вибір — `distractor_selection.bounded(n)` з канонічного списку `typo.ts`.
 * - Розділ «Ігри» (`endless`, QA 01.12.2026, власник: «виправ все»): слово, якому пасток ще не можна (D-43: нове слово без
 *   3 правильних виборів) або для якого їх не згенеровано, бере distractors з англійських форм інших слів пулу — справжні
 *   слова бази, без помилок. Відсіюються форми, що збігаються з display/accepted формою цілі або мають той самий переклад.
 *   Порядок — канонічний (за нормалізованою формою). У навчанні (без `endless`) правило §3 не змінюється.
 */
import { ActiveGameClock } from '../../clock/active-clock';
import { normalizeForm, type GameContentItem } from '../../content/preflight';
import { PRNG_ALGORITHM_VERSION, type Pcg32 } from '../../prng/pcg32';
import { createDomainRng } from '../../prng/seed';
import { TYPO_RULESET_VERSION, isLaneRunnerEnglishForm, typoCandidates } from './typo';

/** §15. */
export const LANE_RUNNER_V1 = {
  sceneWidth: 390,
  sceneHeight: 620,
  plaqueWidth: 116,
  plaqueHeight: 64,
  plaqueFontSize: 16,
  maxTextWidth: 96,
  runnerSize: 52,
  gateSpawnY: 72,
  decisionY: 454,
  gateExitY: 635,
  baseGateSpeed: 77,
  maxSpeedMultiplier: 1.2,
  speedRampDistanceM: 300,
  lateralSpeed: 520,
  distanceRateMps: 8,
  /**
   * GAME-03 §8 у редакції D-60 (власник 22.12.2026): у навчанні дозволено 5 помилок, шоста — кінець гри. На 1 000 м
   * (D-58) з лімітом 3 навіть учень із 90 % правильних відповідей здебільшого не добігав до фінішу.
   */
  errorLimit: 6,
  /** Розділ «Ігри» (D-49): забіг на рекорд — три помилки, як і було. */
  endlessErrorLimit: 3,
  newTodayCount: 10,
  /** ADR-0009 §5. */
  // D-30 (15.11.2026): 3 замість стартових 5 (ADR-0009 §5 — версіонований параметр). У першому блоці нового учня
  // лише 5 слів, і одне непридатне слово (напр. «boy»: безпечних пасток немає) закривало гру для всього блоку.
  minPool: 3,
  /** Тлумачення агента (див. шапку). */
  gameOverPendingMs: 900,
  /**
   * D-36 (власник 18.11.2026: «в грі під час вивчення потрібно встановити фінал до якого потрібно дійти щоб закінчити
   * гру»): фініш на 400 м (≈ 50 с, ≈ 10 воріт; проходить 2 і 3 доріжки). Досяг — гра пройдена (completed).
   * D-58 (власник 02.12.2026 19:47: «збільши в грі біг з 400м на 1000»): фініш — 1 000 м (≈ 2 хв, ≈ 25 воріт).
   */
  finishDistanceM: 1000,
} as const;

/** §4.2. */
export const LANE_CENTERS: Readonly<Record<2 | 3, readonly number[]>> = {
  2: [130, 260],
  3: [66, 195, 324],
};

export interface DifficultyTier {
  readonly tier: number;
  readonly lanes: 2 | 3;
  readonly minLen: number;
  readonly maxLen: number;
}

/** §5: межі включно знизу, виключно зверху. */
const TIERS: readonly (DifficultyTier & { fromM: number })[] = [
  { tier: 1, fromM: 0, lanes: 2, minLen: 3, maxLen: 4 },
  { tier: 2, fromM: 80, lanes: 2, minLen: 5, maxLen: 6 },
  { tier: 3, fromM: 160, lanes: 2, minLen: 6, maxLen: 7 },
  { tier: 4, fromM: 240, lanes: 3, minLen: 4, maxLen: 6 },
  { tier: 5, fromM: 340, lanes: 3, minLen: 6, maxLen: 7 },
  { tier: 6, fromM: 460, lanes: 3, minLen: 7, maxLen: 8 },
];

export function difficultyTier(distanceM: number): DifficultyTier {
  let t = TIERS[0]!;
  for (const x of TIERS) if (distanceM >= x.fromM) t = x;
  return { tier: t.tier, lanes: t.lanes, minLen: t.minLen, maxLen: t.maxLen };
}

/**
 * D-49 (власник 27.11.2026: «ігри… мають бути безкінечними і фіксувати рекорди»): у розділі «Ігри» біг без фінішу,
 * швидкість росте довше й вище — до ×1.6 на 1 000 м. Навчальна гра (D-36) — без змін.
 */
export const LANE_RUNNER_ENDLESS = { maxSpeedMultiplier: 1.6, speedRampDistanceM: 1000 } as const;

/** §5.1: 1 + 0.20 × clamp(d / 300, 0, 1); D-49 endless: 1 + 0.60 × clamp(d / 1000, 0, 1). */
export function speedMultiplier(distanceM: number, endless = false): number {
  const [max, ramp] = endless
    ? [LANE_RUNNER_ENDLESS.maxSpeedMultiplier, LANE_RUNNER_ENDLESS.speedRampDistanceM]
    : [LANE_RUNNER_V1.maxSpeedMultiplier, LANE_RUNNER_V1.speedRampDistanceM];
  return 1 + (max - 1) * Math.min(1, Math.max(0, distanceM / ramp));
}

/** §6.3: nearest lane center; рівні відстані → нижчий індекс. */
export function nearestLane(x: number, centers: readonly number[]): number {
  let best = 0;
  for (let i = 1; i < centers.length; i++)
    if (Math.abs(centers[i]! - x) < Math.abs(centers[best]! - x)) best = i;
  return best;
}

export type SourceBucket = 'known' | 'new_today';
export type LaneRunnerItem = GameContentItem & { readonly source_bucket: SourceBucket };

export interface LaneRunnerGate {
  readonly gate_id: string;
  readonly gate_index: number;
  readonly learning_item_id: string;
  readonly sense_id: string;
  readonly source_bucket: SourceBucket;
  readonly target_ua: string;
  readonly correct_en: string;
  readonly options: readonly string[];
  readonly lane_count: 2 | 3;
  readonly lane_centers: readonly number[];
  readonly correct_lane: number;
  readonly difficulty_tier: number;
  readonly spawn_distance_m: number;
  readonly speed_multiplier_at_spawn: number;
  readonly typo_ruleset_version: string;
  /** Верхній край групи plaques, LU. */
  y: number;
  resolved: boolean;
  resolved_lane: number | null;
  correct: boolean | null;
}

export interface LaneRunnerErrorEvent {
  readonly error_index: number;
  readonly learning_item_id: string;
  readonly sense_id: string;
  readonly target_ua: string;
  readonly correct_en: string;
  readonly selected_distractor: string;
  readonly source_bucket: SourceBucket;
  readonly distance_m: number;
}

export type LaneRunnerPhase = 'ACTIVE' | 'GAME_OVER_PENDING' | 'GAME_OVER' | 'ABANDONED';
export type LaneRunnerSuspension = 'PAUSED' | 'VIEWPORT_BLOCKED';

export type LaneRunnerEvent =
  | {
      readonly type: 'lane_runner_attempt_started';
      readonly at: number;
      readonly attempt_id: string;
      readonly attempt_index: number;
      readonly rng_seed: string;
      readonly prng_algorithm_version: string;
      readonly ruleset_version: string;
      readonly pool_known_count: number;
      readonly pool_new_today_count: number;
    }
  | { readonly type: 'phase_changed'; readonly at: number; readonly phase: LaneRunnerPhase }
  | {
      readonly type: 'lane_runner_gate_spawned';
      readonly at: number;
      readonly gate: Readonly<LaneRunnerGate>;
    }
  | {
      readonly type: 'lane_runner_lane_changed';
      readonly at: number;
      readonly from_lane: number;
      readonly to_lane: number;
      readonly input_modality: 'keyboard' | 'pointer';
    }
  | {
      readonly type: 'lane_runner_gate_resolved';
      readonly at: number;
      readonly gate_id: string;
      readonly learning_item_id: string;
      readonly sense_id: string;
      readonly correct: boolean;
      readonly resolved_lane: number;
      readonly correct_lane: number;
      readonly runner_x_at_crossing: number;
      readonly crossing_active_time_ms: number;
      readonly distance_m: number;
      readonly speed_multiplier: number;
    }
  | ({ readonly type: 'lane_runner_error_recorded'; readonly at: number } & LaneRunnerErrorEvent)
  | {
      readonly type: 'lane_runner_game_over';
      readonly at: number;
      readonly final_distance_m: number;
      readonly total_errors: number;
      readonly mistake_sense_ids: readonly string[];
      /** ADR-0009 §4. */
      readonly outcome: 'completed' | 'failed';
      readonly failure_reason: 'no_progress' | null;
      /** D-36: дійшов до фінішу (а не вичерпав ліміт помилок). */
      readonly finished: boolean;
    }
  | { readonly type: 'lane_runner_abandoned'; readonly at: number; readonly failure_reason: string }
  | { readonly type: 'suspended'; readonly at: number; readonly reason: LaneRunnerSuspension }
  | { readonly type: 'resumed'; readonly at: number };

export interface LaneRunnerInput {
  readonly attempt_id: string;
  readonly attempt_index: number;
  readonly rng_seed: string;
  /** known + до 10 new_today (§2.1, ADR-0009 §5). */
  readonly items: readonly LaneRunnerItem[];
  /** Ширина EN-тексту Inter Regular 16 LU (§2.2), виміряна після завантаження шрифту. */
  readonly measurePlaqueText: (text: string) => number;
  /** Чи вміщується UA target у нижню card одним рядком (§2.2). */
  readonly fitsTargetCard: (text: string) => boolean;
  /** Лексикон оркестратора для semantic safety distractors (§3). */
  readonly isRealWord?: (form: string) => boolean;
  /** D-49: розділ «Ігри» — без фінішу (D-36, D-58), швидкість до ×1.6. */
  readonly endless?: boolean;
}

export interface LaneRunnerMistake {
  readonly sense_id: string;
  readonly target_ua: string;
  readonly correct_en: string;
  readonly source_bucket: SourceBucket;
  readonly count: number;
}

interface Eligible {
  readonly item: LaneRunnerItem;
  readonly one: readonly string[];
  readonly two: readonly string[];
}

/** Форми, що видають себе за ціль: display + accepted EN (нормалізовані). */
function targetForms(item: LaneRunnerItem): Set<string> {
  return new Set(
    [
      item.english_display_form,
      ...item.accepted_forms.filter((f) => f.lang === 'en').map((f) => f.value),
    ].map((f) => normalizeForm(f)),
  );
}

/** Eligibility §2.2 + наявність ≥ 2 безпечних distractors (потрібно для 3 lanes). */
export function laneRunnerEligibility(
  input: Pick<
    LaneRunnerInput,
    'items' | 'measurePlaqueText' | 'fitsTargetCard' | 'isRealWord' | 'endless'
  >,
): { eligible: Eligible[]; rejected: { learning_item_id: string; reason: string }[] } {
  const eligible: Eligible[] = [];
  const rejected: { learning_item_id: string; reason: string }[] = [];
  const fits = (it: LaneRunnerItem) =>
    isLaneRunnerEnglishForm(it.english_display_form) &&
    input.measurePlaqueText(it.english_display_form) <= LANE_RUNNER_V1.maxTextWidth;
  // «Ігри» (див. шапку): справжні слова пулу як distractors — канонічний порядок, без дублікатів форми.
  const wordForms = input.endless
    ? [
        ...new Map(
          input.items.filter(fits).map((it) => [normalizeForm(it.english_display_form), it]),
        ),
      ]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([, it]) => it)
    : [];
  for (const item of input.items) {
    const en = item.english_display_form;
    let reason: string | null = null;
    if (!isLaneRunnerEnglishForm(en)) reason = 'en_form';
    else if (input.measurePlaqueText(en) > LANE_RUNNER_V1.maxTextWidth) reason = 'en_width';
    else if (!input.fitsTargetCard(item.ukrainian_display_form)) reason = 'ua_target_card';
    let typos = { oneLetter: [] as readonly string[], twoLetter: [] as readonly string[] };
    if (!reason) {
      typos = typoCandidates(item, input.isRealWord);
      const safeWidth = (w: string) => input.measurePlaqueText(w) <= LANE_RUNNER_V1.maxTextWidth;
      typos = {
        oneLetter: typos.oneLetter.filter(safeWidth),
        twoLetter: typos.twoLetter.filter(safeWidth),
      };
      if (typos.oneLetter.length + typos.twoLetter.length < 2) {
        const own = targetForms(item);
        const ua = normalizeForm(item.ukrainian_display_form);
        const words = wordForms
          .filter(
            (o) =>
              !own.has(normalizeForm(o.english_display_form)) &&
              normalizeForm(o.ukrainian_display_form) !== ua,
          )
          .map((o) => o.english_display_form);
        if (words.length >= 2) typos = { oneLetter: words, twoLetter: [] };
        else reason = 'typo_generation';
      }
    }
    if (reason) rejected.push({ learning_item_id: item.learning_item_id, reason });
    else eligible.push({ item, one: typos.oneLetter, two: typos.twoLetter });
  }
  return { eligible, rejected };
}

const SCENE_PHASES: ReadonlySet<LaneRunnerPhase> = new Set(['ACTIVE', 'GAME_OVER_PENDING']);

export class LaneRunnerAttempt {
  private readonly clock = new ActiveGameClock();
  private readonly rngTarget: Pcg32;
  private readonly rngLane: Pcg32;
  private readonly rngDistractor: Pcg32;
  private readonly pool: readonly Eligible[];
  private phaseValue: LaneRunnerPhase = 'ACTIVE';
  private suspensionValue: LaneRunnerSuspension | null = null;
  private viewportOk = true;
  private nowMs = 0;
  private distance = 0;
  private finalDistance: number | null = null;
  private finishedFlag = false;
  private pendingUntil = 0;
  private gatesValue: LaneRunnerGate[] = [];
  private gateCounter = 0;
  private lastEn: string | null = null;
  private laneCount: 2 | 3 = 2;
  private targetLaneValue = 0;
  private runnerXValue = LANE_CENTERS[2][0]!;
  private errors: LaneRunnerErrorEvent[] = [];
  private correctCount = 0;
  private pending: LaneRunnerEvent[] = [];

  constructor(readonly input: LaneRunnerInput) {
    const { eligible } = laneRunnerEligibility(input);
    if (eligible.length < LANE_RUNNER_V1.minPool) {
      throw new Error(`LEARN_GAME_INPUT_NOT_READY: lane_runner_min_pool (${eligible.length})`);
    }
    // Канонічний порядок пулу: від нього залежить лише PRNG-вибір, не порядок вхідного масиву.
    this.pool = [...eligible].sort((a, b) =>
      a.item.learning_item_id < b.item.learning_item_id
        ? -1
        : a.item.learning_item_id > b.item.learning_item_id
          ? 1
          : 0,
    );
    this.rngTarget = createDomainRng('lane_runner', input.rng_seed, 'target_order');
    this.rngLane = createDomainRng('lane_runner', input.rng_seed, 'lane_placement');
    this.rngDistractor = createDomainRng('lane_runner', input.rng_seed, 'distractor_selection');
    this.pending.push({
      type: 'lane_runner_attempt_started',
      at: 0,
      attempt_id: input.attempt_id,
      attempt_index: input.attempt_index,
      rng_seed: input.rng_seed,
      prng_algorithm_version: PRNG_ALGORITHM_VERSION,
      ruleset_version: TYPO_RULESET_VERSION,
      pool_known_count: this.pool.filter((e) => e.item.source_bucket === 'known').length,
      pool_new_today_count: this.pool.filter((e) => e.item.source_bucket === 'new_today').length,
    });
    this.pending.push({ type: 'phase_changed', at: 0, phase: 'ACTIVE' });
    this.spawnGate(0, LANE_RUNNER_V1.gateSpawnY);
  }

  get phase(): LaneRunnerPhase {
    return this.phaseValue;
  }
  get suspension(): LaneRunnerSuspension | null {
    return this.suspensionValue;
  }
  get activeTimeMs(): number {
    return this.nowMs;
  }
  /** Authoritative float distance; UI — floor (§7). */
  get distanceM(): number {
    return this.finalDistance ?? this.distance;
  }
  /** D-36: дійшов до фінішу. */
  get finished(): boolean {
    return this.finishedFlag;
  }
  /** Яка за ліком помилка завершує гру (навчання — D-60, забіг на рекорд — D-49). */
  get errorLimit(): number {
    return this.input.endless === true
      ? LANE_RUNNER_V1.endlessErrorLimit
      : LANE_RUNNER_V1.errorLimit;
  }
  get errorCount(): number {
    return this.errors.length;
  }
  get errorEvents(): readonly LaneRunnerErrorEvent[] {
    return this.errors;
  }
  get correctGates(): number {
    return this.correctCount;
  }
  get gates(): readonly Readonly<LaneRunnerGate>[] {
    return this.gatesValue;
  }
  get activeGate(): Readonly<LaneRunnerGate> | null {
    return this.gatesValue.find((g) => !g.resolved) ?? null;
  }
  get runnerX(): number {
    return this.runnerXValue;
  }
  get targetLane(): number {
    return this.targetLaneValue;
  }
  get lanes(): 2 | 3 {
    return this.laneCount;
  }
  get speedMultiplier(): number {
    return speedMultiplier(this.distanceM, this.input.endless === true);
  }

  /** §9: «UA → correct EN», групування однакових sense ×N без втрати raw events. */
  get mistakes(): LaneRunnerMistake[] {
    const out = new Map<string, LaneRunnerMistake>();
    for (const e of this.errors) {
      const m = out.get(e.sense_id);
      out.set(e.sense_id, {
        sense_id: e.sense_id,
        target_ua: e.target_ua,
        correct_en: e.correct_en,
        source_bucket: e.source_bucket,
        count: (m?.count ?? 0) + 1,
      });
    }
    return [...out.values()];
  }

  /** ArrowLeft / ArrowRight (§6.3). */
  moveLane(dir: -1 | 1): void {
    this.setLane(this.targetLaneValue + dir, 'keyboard');
  }

  /** Tap / click по lane (§6.3). */
  selectLane(lane: number): void {
    this.setLane(lane, 'pointer');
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
      this.pending.push({ type: 'suspended', at: this.nowMs, reason: 'PAUSED' });
    }
  }
  resume(): boolean {
    if (this.suspensionValue === null || !this.viewportOk) return false;
    this.suspensionValue = null;
    this.clock.resume('manual_pause');
    this.pending.push({ type: 'resumed', at: this.nowMs });
    return true;
  }

  abandon(reason: string): void {
    if (this.phaseValue === 'GAME_OVER' || this.phaseValue === 'ABANDONED') return;
    this.setPhase('ABANDONED');
    this.pending.push({ type: 'lane_runner_abandoned', at: this.nowMs, failure_reason: reason });
  }

  drainEvents(): LaneRunnerEvent[] {
    const out = this.pending;
    this.pending = [];
    return out;
  }

  frame(rafTimestampMs: number): LaneRunnerEvent[] {
    const out = this.drainEvents();
    if (!SCENE_PHASES.has(this.phaseValue)) return out;
    for (const step of this.clock.frame(rafTimestampMs)) {
      this.step(step);
      out.push(...this.drainEvents());
      if (!SCENE_PHASES.has(this.phaseValue)) break;
    }
    return out;
  }

  private setLane(lane: number, modality: 'keyboard' | 'pointer'): void {
    if (this.phaseValue !== 'ACTIVE' || this.suspensionValue) return;
    const to = Math.max(0, Math.min(this.laneCount - 1, lane));
    if (to === this.targetLaneValue) return;
    this.pending.push({
      type: 'lane_runner_lane_changed',
      at: this.nowMs,
      from_lane: this.targetLaneValue,
      to_lane: to,
      input_modality: modality,
    });
    this.targetLaneValue = to;
  }

  private suspend(reason: LaneRunnerSuspension): void {
    if (!SCENE_PHASES.has(this.phaseValue)) return;
    if (this.suspensionValue === 'VIEWPORT_BLOCKED' && reason === 'PAUSED') return;
    if (this.suspensionValue === reason) return;
    this.suspensionValue = reason;
    this.clock.suspend('manual_pause');
    this.pending.push({ type: 'suspended', at: this.nowMs, reason });
  }

  private setPhase(phase: LaneRunnerPhase): void {
    this.phaseValue = phase;
    if (!SCENE_PHASES.has(phase)) this.suspensionValue = null;
    this.pending.push({ type: 'phase_changed', at: this.nowMs, phase });
  }

  /** Позиція runner через τ мс від x0 до цілі з постійною швидкістю (без teleport, §6.3). */
  private runnerAt(x0: number, target: number, tauMs: number): number {
    const step = (LANE_RUNNER_V1.lateralSpeed * tauMs) / 1000;
    return Math.abs(target - x0) <= step ? target : x0 + Math.sign(target - x0) * step;
  }

  private step(dtMs: number): void {
    const t0 = this.nowMs;
    const t1 = t0 + dtMs;
    const dt = dtMs / 1000;
    const x0 = this.runnerXValue;
    const targetX = LANE_CENTERS[this.laneCount][this.targetLaneValue]!;
    const d0 = this.distance;
    // §5.1, §11: швидкість — функція authoritative distance; у кроці береться значення на його початку.
    const speed =
      LANE_RUNNER_V1.baseGateSpeed * speedMultiplier(this.distanceM, this.input.endless === true);
    const active = this.phaseValue === 'ACTIVE';

    if (active) this.distance = d0 + LANE_RUNNER_V1.distanceRateMps * dt; // §7
    // D-36: фініш — далі ворота не вирішуються, після короткої паузи GAME_OVER з finished = true.
    if (active && this.input.endless !== true && this.distance >= LANE_RUNNER_V1.finishDistanceM) {
      const f = (LANE_RUNNER_V1.finishDistanceM - d0) / (this.distance - d0);
      const at = t0 + f * dtMs;
      this.distance = LANE_RUNNER_V1.finishDistanceM;
      this.finalDistance = LANE_RUNNER_V1.finishDistanceM;
      this.finishedFlag = true;
      this.pendingUntil = at + LANE_RUNNER_V1.gameOverPendingMs;
      this.nowMs = at;
      this.setPhase('GAME_OVER_PENDING');
      this.nowMs = t0;
    }
    this.runnerXValue = this.runnerAt(x0, targetX, dtMs);

    const spawned: LaneRunnerGate[] = [];
    for (const g of this.gatesValue) {
      const prevY = g.y;
      g.y = prevY + speed * dt; // §6.1
      if (
        this.phaseValue !== 'ACTIVE' ||
        g.resolved ||
        !(prevY < LANE_RUNNER_V1.decisionY && g.y >= LANE_RUNNER_V1.decisionY)
      )
        continue;
      // §6.4: точний crossing усередині кроку.
      const f = (LANE_RUNNER_V1.decisionY - prevY) / (g.y - prevY);
      const at = t0 + f * dtMs;
      const xAt = this.runnerAt(x0, targetX, f * dtMs);
      const dAt = d0 + LANE_RUNNER_V1.distanceRateMps * f * dt;
      const lane = nearestLane(xAt, g.lane_centers);
      const correct = lane === g.correct_lane;
      g.resolved = true;
      g.resolved_lane = lane;
      g.correct = correct;
      this.nowMs = at;
      this.pending.push({
        type: 'lane_runner_gate_resolved',
        at,
        gate_id: g.gate_id,
        learning_item_id: g.learning_item_id,
        sense_id: g.sense_id,
        correct,
        resolved_lane: lane,
        correct_lane: g.correct_lane,
        runner_x_at_crossing: xAt,
        crossing_active_time_ms: at,
        distance_m: dAt,
        speed_multiplier: speedMultiplier(dAt, this.input.endless === true),
      });
      if (correct) this.correctCount++;
      else {
        const err: LaneRunnerErrorEvent = {
          error_index: this.errors.length + 1,
          learning_item_id: g.learning_item_id,
          sense_id: g.sense_id,
          target_ua: g.target_ua,
          correct_en: g.correct_en,
          selected_distractor: g.options[lane]!,
          source_bucket: g.source_bucket,
          distance_m: dAt,
        };
        this.errors.push(err);
        this.pending.push({ type: 'lane_runner_error_recorded', at, ...err });
      }
      if (this.errors.length >= this.errorLimit) {
        // §7, §8: final distance — у момент crossing помилки, що вичерпала ліміт; новий gate не спавниться.
        this.finalDistance = dAt;
        this.distance = dAt;
        this.pendingUntil = at + LANE_RUNNER_V1.gameOverPendingMs;
        this.setPhase('GAME_OVER_PENDING');
      } else {
        // §6.2: наступний gate одразу; рухається за залишок кроку.
        spawned.push(this.spawnGate(at, LANE_RUNNER_V1.gateSpawnY + speed * (1 - f) * dt, dAt));
      }
    }
    this.gatesValue.push(...spawned.filter((g) => !this.gatesValue.includes(g)));
    // §4.1, §6.1: видалення лише після exit threshold.
    this.gatesValue = this.gatesValue.filter((g) => g.y <= LANE_RUNNER_V1.gateExitY);
    this.nowMs = t1;

    if (this.phaseValue === 'GAME_OVER_PENDING' && t1 >= this.pendingUntil) {
      this.nowMs = this.pendingUntil;
      this.setPhase('GAME_OVER');
      this.pending.push({
        type: 'lane_runner_game_over',
        at: this.pendingUntil,
        final_distance_m: this.finalDistance!,
        total_errors: this.errors.length,
        mistake_sense_ids: [...new Set(this.errors.map((e) => e.sense_id))],
        outcome: this.correctCount >= 1 || this.finishedFlag ? 'completed' : 'failed',
        failure_reason: this.correctCount >= 1 || this.finishedFlag ? null : 'no_progress',
        finished: this.finishedFlag,
      });
      this.nowMs = t1;
    }
  }

  private pickTarget(tier: DifficultyTier): Eligible {
    const notPrev = (e: Eligible) =>
      this.lastEn === null || normalizeForm(e.item.english_display_form) !== this.lastEn;
    const inTier = (e: Eligible) => {
      const n = e.item.english_display_form.length;
      return n >= tier.minLen && n <= tier.maxLen;
    };
    let cands = this.pool.filter((e) => inTier(e) && notPrev(e));
    if (cands.length === 0) cands = this.pool.filter(notPrev);
    if (cands.length === 0) cands = [...this.pool];
    return cands[this.rngTarget.boundedUint32(cands.length)]!;
  }

  private pickDistractors(e: Eligible, n: number): string[] {
    const out: string[] = [];
    for (let k = 0; k < n; k++) {
      const one = e.one.filter((w) => !out.includes(w));
      const pool = one.length > 0 ? one : e.two.filter((w) => !out.includes(w));
      out.push(pool[this.rngDistractor.boundedUint32(pool.length)]!);
    }
    return out;
  }

  private spawnGate(at: number, y: number, distanceAt = this.distance): LaneRunnerGate {
    const tier = difficultyTier(distanceAt);
    const chosen = this.pickTarget(tier);
    this.lastEn = normalizeForm(chosen.item.english_display_form);
    const lanes = tier.lanes;
    const correctLane = this.rngLane.boundedUint32(lanes);
    const wrong = this.pickDistractors(chosen, lanes - 1);
    const options: string[] = [];
    for (let i = 0, w = 0; i < lanes; i++)
      options.push(i === correctLane ? chosen.item.english_display_form : wrong[w++]!);
    if (lanes !== this.laneCount) {
      // §4.2: нова геометрія лише зі спавном нового unresolved gate; runner — до найближчого центру.
      const curTarget = LANE_CENTERS[this.laneCount][this.targetLaneValue]!;
      this.laneCount = lanes;
      this.targetLaneValue = nearestLane(curTarget, LANE_CENTERS[lanes]);
    }
    this.gateCounter++;
    const g: LaneRunnerGate = {
      gate_id: `lr-gate-${this.gateCounter}`,
      gate_index: this.gateCounter,
      learning_item_id: chosen.item.learning_item_id,
      sense_id: chosen.item.sense_id,
      source_bucket: chosen.item.source_bucket,
      target_ua: chosen.item.ukrainian_display_form,
      correct_en: chosen.item.english_display_form,
      options,
      lane_count: lanes,
      lane_centers: LANE_CENTERS[lanes],
      correct_lane: correctLane,
      difficulty_tier: tier.tier,
      spawn_distance_m: distanceAt,
      speed_multiplier_at_spawn: speedMultiplier(distanceAt, this.input.endless === true),
      typo_ruleset_version: TYPO_RULESET_VERSION,
      y,
      resolved: false,
      resolved_lane: null,
      correct: null,
    };
    if (at === 0) this.gatesValue.push(g);
    this.pending.push({ type: 'lane_runner_gate_spawned', at, gate: { ...g } });
    return g;
  }
}
