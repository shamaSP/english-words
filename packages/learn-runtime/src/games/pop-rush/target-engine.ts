/**
 * GAME-02 Pop Rush — рушій однієї target-сесії (ACTIVE_TARGET → TARGET_END або ENERGY_DEPLETED).
 *
 * Джерела: GAME-02 Pop Rush Spec v1.0 §5.1 (EXPANDED рівно один раз), §8 (correct/wrong tap, expired), §15 (події),
 * §16 — і D-32 / ERRATA E-16 (власник 16.11.2026), що замінює §5, §11, §14 у частині таймера:
 *  - кожне слово має ФІКСОВАНИЙ таймер виживання `surviveMs`; натискання його не змінюють; дотягнув до 0 — слово
 *    пройдене (TARGET_END), далі наступне;
 *  - окремо йде шкала енергії (у мс): спадає 1 мс за 1 мс активного часу; correct +`correctBonusMs` (cap
 *    `energyCapMs`), wrong −`wrongPenaltyMs`; енергія 0 → ENERGY_DEPLETED, кінець гри;
 *  - енергія переходить між словами (attempt передає залишок у наступну сесію); у preview і на паузі не спадає.
 *
 * Час — активний ігровий час attempt (Shared §8): пауза/preview не рухають його, тож рушій не знає про паузу.
 * Енергія зберігається як момент вичерпання `energyEndMs` (energy(t) = energyEndMs − t).
 * Порядок у `advance(now)`:
 *  1. Натискання з `at ≤ now` у порядку (at, черга надходження). Tap зараховується, якщо сесія ще не завершена,
 *     `at` не пізніше за кінець сесії (min(surviveEnd, energyEnd)) і об'єкт живий у момент `at`.
 *     Correct: energyEnd := at + min(cap, energy(at) + bonus). Wrong: energyEnd := at + max(0, energy(at) − penalty).
 *  2. Об'єкти з expiresAt ≤ now зникають (`object_expired`).
 *  3. Кінець: якщо energyEnd < surviveEnd і now ≥ energyEnd → `energy_depleted` (at = energyEnd);
 *     інакше now ≥ surviveEnd → `target_session_completed` (нічия на користь дитини). Об'єкти очищуються.
 *  4. Інакше: перехід у EXPANDED, потім wave scheduler.
 */
import type { PopRushObject, PopRushTargetContext, PopRushWaveScheduler } from './wave-scheduler';

/**
 * D-32 / E-16: баланс Pop Rush v2 (замінює §5/§14 v1: 20 s на слово, +1 s, wrong 0).
 * Числа підібрано симуляцією ботів (`test/pop-rush-balance.test.ts`): уважна дитина ~100 % перемог, середня ~90 %,
 * повільна ~60 %; «тисну все підряд», «вгадую навмання» і бездіяльність — програш. Спроба ≈ 90 с замість ≥ 210 с.
 */
export const POP_RUSH_TIMER = {
  /** Скільки треба протриматися на кожному слові. */
  surviveMs: 8_000,
  /** Енергія на старті спроби. */
  energyStartMs: 10_000,
  /** Максимум шкали енергії. */
  energyCapMs: 15_000,
  /** Правильне натискання. */
  correctBonusMs: 4_000,
  /** Неправильне натискання. */
  wrongPenaltyMs: 3_000,
  /** §5.1 v1 — 10 s при сесії 20 s; пропорційно скорочено до половини сесії. */
  distractorExpandAtMs: 4_000,
} as const;

export type PopRushTimerProfile = { readonly [K in keyof typeof POP_RUSH_TIMER]: number };

export type PopRushTargetEvent =
  | { readonly type: 'object_spawned'; readonly at: number; readonly object: PopRushObject }
  | {
      readonly type: 'object_tapped';
      readonly at: number;
      readonly object: PopRushObject;
      readonly correct: boolean;
      readonly energy_before_ms: number;
      readonly energy_delta_ms: number;
      readonly energy_after_ms: number;
    }
  | { readonly type: 'object_expired'; readonly at: number; readonly object: PopRushObject }
  | {
      readonly type: 'distractor_pool_expanded';
      readonly at: number;
      readonly target_session_index: number;
    }
  | {
      readonly type: 'target_session_completed';
      readonly at: number;
      readonly target_session_index: number;
      readonly correct_taps: number;
      readonly wrong_taps: number;
      readonly active_elapsed_ms: number;
      readonly energy_left_ms: number;
    }
  | {
      readonly type: 'energy_depleted';
      readonly at: number;
      readonly target_session_index: number;
      readonly correct_taps: number;
      readonly wrong_taps: number;
      readonly active_elapsed_ms: number;
    };

interface PendingTap {
  readonly object_id: string;
  readonly at: number;
  readonly order: number;
}

export class PopRushTargetEngine {
  private readonly surviveEndMs: number;
  private energyEndMs: number;
  private lastNowMs: number;
  private objects: PopRushObject[] = [];
  private taps: PendingTap[] = [];
  private tapOrder = 0;
  private expandedFlag = false;
  private ended: 'survived' | 'depleted' | null = null;
  private correctTaps = 0;
  private wrongTaps = 0;

  constructor(
    readonly ctx: PopRushTargetContext,
    private readonly scheduler: PopRushWaveScheduler,
    readonly startMs: number,
    /** Енергія на початку цієї сесії (залишок попередньої). */
    energyMs: number = POP_RUSH_TIMER.energyStartMs,
    readonly timer: PopRushTimerProfile = POP_RUSH_TIMER,
  ) {
    this.surviveEndMs = startMs + timer.surviveMs;
    this.energyEndMs = startMs + Math.max(0, Math.min(timer.energyCapMs, energyMs));
    this.lastNowMs = startMs;
    scheduler.startTarget(ctx, startMs);
  }

  get isEnded(): boolean {
    return this.ended !== null;
  }
  /** `survived` — слово пройдене; `depleted` — енергія скінчилась (кінець гри). */
  get outcome(): 'survived' | 'depleted' | null {
    return this.ended;
  }
  get expanded(): boolean {
    return this.expandedFlag;
  }
  get activeObjects(): readonly PopRushObject[] {
    return this.objects;
  }
  get stats(): { correct_taps: number; wrong_taps: number } {
    return { correct_taps: this.correctTaps, wrong_taps: this.wrongTaps };
  }
  /** Скільки ще протриматися на цьому слові, мс (≥ 0). */
  get surviveRemainingMs(): number {
    return Math.max(0, this.surviveEndMs - this.lastNowMs);
  }
  /** Енергія на момент останнього `advance`, мс (≥ 0). */
  get energyMs(): number {
    return Math.max(0, this.energyEndMs - this.lastNowMs);
  }
  get elapsedMs(): number {
    return this.lastNowMs - this.startMs;
  }

  /** Валідна user activation (§8). Обробляється на найближчому `advance`. */
  tap(object_id: string, atActiveMs: number): void {
    if (this.ended !== null) return;
    this.taps.push({ object_id, at: atActiveMs, order: this.tapOrder++ });
  }

  advance(nowActiveMs: number): PopRushTargetEvent[] {
    if (this.ended !== null) return [];
    if (nowActiveMs < this.lastNowMs) throw new RangeError('active time must not go backwards');
    const events: PopRushTargetEvent[] = [];
    const t = this.timer;

    // 1. Input до перевірки кінця (§5 v1 — порядок збережено).
    const due = this.taps
      .filter((x) => x.at <= nowActiveMs)
      .sort((a, b) => a.at - b.at || a.order - b.order);
    this.taps = this.taps.filter((x) => x.at > nowActiveMs);
    for (const tap of due) {
      // Після фактичного кінця сесії (вичерпання енергії або таймера слова) — ігнор.
      if (tap.at > Math.min(this.surviveEndMs, this.energyEndMs)) continue;
      const o = this.objects.find((x) => x.object_id === tap.object_id);
      if (!o || tap.at < o.spawnTimeMs || tap.at >= o.expiresAtMs) continue;
      this.objects = this.objects.filter((x) => x !== o);
      const before = this.energyEndMs - tap.at;
      const correct = o.kind === 'correct';
      // D-32: correct +bonus (cap), wrong −penalty (не нижче 0).
      const after = correct
        ? Math.min(t.energyCapMs, before + t.correctBonusMs)
        : Math.max(0, before - t.wrongPenaltyMs);
      this.energyEndMs = tap.at + after;
      if (correct) this.correctTaps++;
      else this.wrongTaps++;
      events.push({
        type: 'object_tapped',
        at: tap.at,
        object: o,
        correct,
        energy_before_ms: before,
        energy_delta_ms: after - before,
        energy_after_ms: after,
      });
    }

    this.lastNowMs = nowActiveMs;

    // 2. Expired objects (§8) — без штрафу; повільність карає сам спад енергії.
    const expired = this.objects.filter((o) => o.expiresAtMs <= nowActiveMs);
    if (expired.length) {
      this.objects = this.objects.filter((o) => o.expiresAtMs > nowActiveMs);
      for (const o of expired)
        events.push({ type: 'object_expired', at: o.expiresAtMs, object: o });
    }

    // 3. Кінець сесії: енергія раніше за таймер слова → кінець гри; інакше слово пройдене.
    const depleted = this.energyEndMs < this.surviveEndMs && nowActiveMs >= this.energyEndMs;
    if (depleted || nowActiveMs >= this.surviveEndMs) {
      this.objects = [];
      this.taps = [];
      const base = {
        target_session_index: this.ctx.target_session_index,
        correct_taps: this.correctTaps,
        wrong_taps: this.wrongTaps,
      };
      if (depleted) {
        this.ended = 'depleted';
        events.push({
          type: 'energy_depleted',
          at: this.energyEndMs,
          ...base,
          active_elapsed_ms: this.energyEndMs - this.startMs,
        });
      } else {
        this.ended = 'survived';
        events.push({
          type: 'target_session_completed',
          at: this.surviveEndMs,
          ...base,
          active_elapsed_ms: this.surviveEndMs - this.startMs,
          energy_left_ms: this.energyEndMs - this.surviveEndMs,
        });
      }
      return events;
    }

    // 4. EXPANDED phase (§5.1, §10.2) і wave scheduler (§9).
    if (!this.expandedFlag && nowActiveMs - this.startMs >= t.distractorExpandAtMs) {
      this.expandedFlag = true;
      events.push({
        type: 'distractor_pool_expanded',
        at: this.startMs + t.distractorExpandAtMs,
        target_session_index: this.ctx.target_session_index,
      });
    }
    for (const o of this.scheduler.tick(nowActiveMs, this.objects, this.expandedFlag)) {
      this.objects.push(o);
      events.push({ type: 'object_spawned', at: nowActiveMs, object: o });
    }
    return events;
  }
}

/** §11: ceil(ms × 10) / 10 секунд; після кінця — 0.0. Повертає рядок з комою (uk). */
export function formatPopRushRemaining(remainingMs: number): string {
  if (remainingMs <= 0) return '0,0';
  const tenths = Math.ceil(remainingMs / 100);
  return (tenths / 10).toFixed(1).replace('.', ',');
}
