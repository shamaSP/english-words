/**
 * Pause-aware active game clock і крок симуляції.
 *
 * Джерела:
 * - Shared Contract v1.0 §8: gameplay рухається за active game clock, не за wall-clock; Manual Pause, hidden,
 *   background та system interruption зупиняють годинник; timed transitions — pause-aware, після resume
 *   відновлюється залишок таймера; `active_game_time_ms` фіксується окремо від `occurred_at`.
 * - Shared Contract v1.0 §16: після resume не «наздоганяти» background-час одним великим кроком.
 * - GAME-01 Catch Spec v1.5 §4.1 (і таблиця параметрів): rAF — лише render clock; симуляція обробляє delta
 *   частинами ≤ 16.67 ms; raw frame delta clamp-иться до 50 ms.
 *
 * Чистий модуль: час передає викликач (timestamp із requestAnimationFrame), DOM і Date.now тут немає.
 */

/** Причини зупинки (Shared §8). `game_state` — гра сама не дозволяє перебіг часу (напр., модальне вікно правил). */
export type SuspendReason =
  'manual_pause' | 'hidden' | 'background' | 'interruption' | 'game_state';

export interface ClockConfig {
  /** Максимальна тривалість одного кроку симуляції, мс (Catch §4.1). */
  readonly maxSubstepMs: number;
  /** Максимальна сира дельта кадру, мс (Catch §4.1). */
  readonly maxFrameDeltaMs: number;
}

export const DEFAULT_CLOCK_CONFIG: ClockConfig = { maxSubstepMs: 16.67, maxFrameDeltaMs: 50 };

export class ActiveGameClock {
  private readonly config: ClockConfig;
  private readonly reasons = new Set<SuspendReason>();
  private lastFrameMs: number | null = null;
  private activeMs = 0;

  constructor(config: ClockConfig = DEFAULT_CLOCK_CONFIG) {
    if (!(config.maxSubstepMs > 0) || !(config.maxFrameDeltaMs >= config.maxSubstepMs)) {
      throw new RangeError('expected 0 < maxSubstepMs <= maxFrameDeltaMs');
    }
    this.config = config;
  }

  /** Скільки активного часу минуло від старту attempt (`active_game_time_ms`). */
  get activeTimeMs(): number {
    return this.activeMs;
  }

  get suspended(): boolean {
    return this.reasons.size > 0;
  }

  get suspendReasons(): ReadonlySet<SuspendReason> {
    return this.reasons;
  }

  /** Причини незалежні: годинник іде, лише коли знято всі (напр., вкладку повернули, але ручна пауза лишилась). */
  suspend(reason: SuspendReason): void {
    this.reasons.add(reason);
    this.lastFrameMs = null;
  }

  resume(reason: SuspendReason): void {
    this.reasons.delete(reason);
    // Наступний кадр лише відмічає відлік: час паузи/фону не потрапляє в симуляцію (Shared §16).
    this.lastFrameMs = null;
  }

  /**
   * Обробити кадр із render-годинника. Повертає тривалості кроків симуляції (кожен ≤ maxSubstepMs),
   * сума яких = clamp(delta, 0, maxFrameDeltaMs). Під час паузи та на першому кадрі після неї — порожньо.
   */
  frame(nowMs: number): number[] {
    if (!Number.isFinite(nowMs)) throw new RangeError('frame timestamp must be finite');
    if (this.suspended) {
      this.lastFrameMs = null;
      return [];
    }
    const previous = this.lastFrameMs;
    this.lastFrameMs = nowMs;
    if (previous === null) return [];
    // Від'ємна дельта (некоректний timestamp) не повертає час назад.
    const delta = Math.min(Math.max(nowMs - previous, 0), this.config.maxFrameDeltaMs);
    return this.advance(delta);
  }

  private advance(deltaMs: number): number[] {
    const steps: number[] = [];
    let remaining = deltaMs;
    while (remaining > 1e-9) {
      const step = Math.min(this.config.maxSubstepMs, remaining);
      steps.push(step);
      remaining -= step;
    }
    this.activeMs += deltaMs;
    return steps;
  }
}

/**
 * Pause-aware таймери на активному часі (Shared §8: timed transitions; залишок зберігається через паузу,
 * бо відлік іде лише за `activeTimeMs`). Таймер спрацьовує в тому кроці, де активний час досягає дедлайну.
 */
export class ActiveTimers<Id extends string = string> {
  private readonly deadlines = new Map<Id, number>();

  /** (Пере)запустити таймер `id` на `durationMs` активного часу від `nowActiveMs`. */
  start(id: Id, durationMs: number, nowActiveMs: number): void {
    if (!(durationMs >= 0) || !Number.isFinite(durationMs))
      throw new RangeError('durationMs must be >= 0');
    this.deadlines.set(id, nowActiveMs + durationMs);
  }

  cancel(id: Id): void {
    this.deadlines.delete(id);
  }

  has(id: Id): boolean {
    return this.deadlines.has(id);
  }

  /** Залишок активного часу, мс (для UI й відновлення після resume). */
  remaining(id: Id, nowActiveMs: number): number | null {
    const deadline = this.deadlines.get(id);
    return deadline === undefined ? null : Math.max(deadline - nowActiveMs, 0);
  }

  /**
   * Забрати таймери, що спрацювали до `nowActiveMs` включно. Порядок детермінований:
   * за дедлайном, при рівності — за id (не залежить від порядку запуску чи рендеру).
   */
  collectDue(nowActiveMs: number): Id[] {
    const due = [...this.deadlines]
      .filter(([, deadline]) => deadline <= nowActiveMs + 1e-9)
      .sort(([ia, a], [ib, b]) => a - b || (ia < ib ? -1 : ia > ib ? 1 : 0))
      .map(([id]) => id);
    for (const id of due) this.deadlines.delete(id);
    return due;
  }
}
