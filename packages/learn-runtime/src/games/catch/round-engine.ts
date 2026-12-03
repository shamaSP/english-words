/**
 * GAME-01 Catch — рушій одного раунду в стані ACTIVE_PLAY: платформа, колізії, прогрес.
 *
 * Джерела: GAME-01 Catch Spec v1.5 §4.1 (колізія за centerX у момент першого перетину catchLineY = 550; порядок подій
 * у кроці — crossing_time, потім spawn_sequence; після terminal transition решта колізій кроку не застосовується),
 * §4.2 (платформа 112×28 LU, ліва межа 0…278), §5 (keyboard 290 LU/s без інерції; pointer/touch — слідування за X;
 * clamp у сцені), §7 (старт 40 %, +10 / −10, бомба × 0.10, clamp і негайні ROUND_SUCCESS / GAME_OVER; пропуск — 0),
 * §9 (платформа по центру на початку раунду), §15 (object_caught, object_missed).
 *
 * Порядок у кроці [prev; now]: (1) платформа рухається; (2) перетини, що сталися в (prev; now], застосовуються у
 * стабільному порядку; позиція платформи в момент перетину — лінійна інтерполяція в межах кроку («у момент
 * перетину», §4.1); (3) лише якщо раунд триває — scheduler може створити новий об'єкт (§7: clamp/terminal до
 * будь-якого наступного spawn). Чистий модуль: час і керування передає викликач.
 */
import {
  CATCH_GEOMETRY,
  objectCenterY,
  type CatchFallingObject,
  type CatchRoundTarget,
} from './spawn-scheduler';
import type { CatchSpawnScheduler } from './spawn-scheduler';

export const CATCH_PLATFORM = {
  width: 112,
  height: 28,
  topY: 536,
  minLeft: 0,
  maxLeft: 278,
  keyboardSpeedLuPerS: 290,
} as const;

export const CATCH_PROGRESS = {
  start: 40,
  correct: 10,
  wrong: -10,
  bombFactor: 0.1,
  max: 100,
  min: 0,
} as const;

/** Керування на кроці; хто керує — вирішує InputOwnership (Shared §9, Catch §5). */
export type CatchControl =
  | { readonly kind: 'none' }
  /** −1 ліворуч, 0 стоїть, +1 праворуч (←/→, A/D). */
  | { readonly kind: 'keyboard'; readonly direction: -1 | 0 | 1 }
  /** X курсора чи пальця в LU сцени; центр платформи слідує за ним. */
  | { readonly kind: 'pointer'; readonly x: number };

export type CatchRoundState = 'ACTIVE_PLAY' | 'ROUND_SUCCESS' | 'GAME_OVER';

export type CatchRoundEvent =
  | { readonly type: 'object_spawned'; readonly object: CatchFallingObject }
  | {
      readonly type: 'object_caught';
      readonly object_id: string;
      readonly outcome: 'correct' | 'wrong' | 'bomb';
      readonly progress_before: number;
      readonly progress_after: number;
      readonly crossing_time: number;
    }
  | {
      readonly type: 'object_missed';
      readonly object_id: string;
      readonly object_type: 'text' | 'pictogram' | 'bomb';
      readonly correct: boolean;
      readonly crossing_time: number;
    }
  | { readonly type: 'round_success'; readonly at: number }
  | { readonly type: 'game_over'; readonly at: number };

const clampLeft = (left: number): number =>
  Math.min(Math.max(left, CATCH_PLATFORM.minLeft), CATCH_PLATFORM.maxLeft);

/** UI-підпис прогресу (§7): ціле у відсотках; для 0 < p < 1 — «<1%». */
export function formatCatchProgress(progress: number): string {
  if (progress > 0 && progress < 1) return '<1%';
  return `${Math.round(progress)}%`;
}

export class CatchRoundEngine {
  private progressValue: number = CATCH_PROGRESS.start;
  private stateValue: CatchRoundState = 'ACTIVE_PLAY';
  private platformLeftValue = (CATCH_GEOMETRY.sceneWidth - CATCH_PLATFORM.width) / 2;
  private active: CatchFallingObject[] = [];
  private lastMs: number;

  /** D-50: життя безкінечної гри; null — навчальна гра (кінець — шкала 0 %). */
  private livesValue: number | null;

  constructor(
    round: CatchRoundTarget,
    private readonly scheduler: CatchSpawnScheduler,
    startActiveMs: number,
    /**
     * D-50 (власник 27.11.2026: «в лови слова теж потрібно додати 3 життя»; вибір у чаті: «Кожне неправильне слово
     * чи бомба»): безкінечна гра — неправильне слово чи бомба забирає життя й не змінює шкалу; 0 життів — GAME OVER.
     */
    lives: number | null = null,
  ) {
    this.livesValue = lives;
    this.lastMs = startActiveMs;
    scheduler.startRound(round, startActiveMs);
  }

  get progress(): number {
    return this.progressValue;
  }

  /** D-50: життя, що лишилися (null — навчальна гра). */
  get lives(): number | null {
    return this.livesValue;
  }

  get state(): CatchRoundState {
    return this.stateValue;
  }

  get platformLeft(): number {
    return this.platformLeftValue;
  }

  /** Активні (ще не resolved) об'єкти — для рендеру. Після terminal-стану порожньо (§8.1). */
  get activeObjects(): readonly CatchFallingObject[] {
    return this.active;
  }

  /** Один крок симуляції до `nowActiveMs` (≤ 16.67 мс від попереднього — ActiveGameClock). */
  step(nowActiveMs: number, control: CatchControl): CatchRoundEvent[] {
    if (this.stateValue !== 'ACTIVE_PLAY') return [];
    if (nowActiveMs < this.lastMs) throw new RangeError('active time must not go backwards');
    const prev = this.lastMs;
    const dt = nowActiveMs - prev;
    this.lastMs = nowActiveMs;

    // (1) Платформа.
    let from = this.platformLeftValue;
    let to = from;
    if (control.kind === 'pointer') {
      from = to = clampLeft(control.x - CATCH_PLATFORM.width / 2);
    } else if (control.kind === 'keyboard') {
      to = clampLeft(from + (control.direction * CATCH_PLATFORM.keyboardSpeedLuPerS * dt) / 1000);
    }
    this.platformLeftValue = to;
    const leftAt = (t: number): number => (dt === 0 ? to : from + ((to - from) * (t - prev)) / dt);

    // (2) Перетини catch-line у (prev; now], стабільно впорядковані (§4.1).
    const events: CatchRoundEvent[] = [];
    const crossing = this.active
      .filter((o) => o.crossingTimeMs > prev && o.crossingTimeMs <= nowActiveMs)
      .sort((a, b) => a.crossingTimeMs - b.crossingTimeMs || a.spawn_sequence - b.spawn_sequence);
    const resolved = new Set<string>();
    for (const o of crossing) {
      resolved.add(o.object_id);
      const left = leftAt(o.crossingTimeMs);
      const caught = o.centerX >= left && o.centerX <= left + CATCH_PLATFORM.width;
      if (!caught) {
        events.push({
          type: 'object_missed',
          object_id: o.object_id,
          object_type: o.modality,
          correct: o.kind === 'correct',
          crossing_time: o.crossingTimeMs,
        });
        continue;
      }
      const before = this.progressValue;
      const withLives = this.livesValue !== null;
      let after =
        o.kind === 'correct'
          ? before + CATCH_PROGRESS.correct
          : withLives
            ? before
            : o.kind === 'wrong'
              ? before + CATCH_PROGRESS.wrong
              : before * CATCH_PROGRESS.bombFactor;
      let terminal: CatchRoundEvent | null = null;
      if (withLives && o.kind !== 'correct') {
        this.livesValue = Math.max(0, this.livesValue! - 1);
        if (this.livesValue === 0) {
          this.stateValue = 'GAME_OVER';
          terminal = { type: 'game_over', at: o.crossingTimeMs };
        }
      } else if (after <= CATCH_PROGRESS.min) {
        after = CATCH_PROGRESS.min;
        this.stateValue = 'GAME_OVER';
        terminal = { type: 'game_over', at: o.crossingTimeMs };
      } else if (o.kind === 'correct' && after >= CATCH_PROGRESS.max) {
        after = CATCH_PROGRESS.max;
        this.stateValue = 'ROUND_SUCCESS';
        terminal = { type: 'round_success', at: o.crossingTimeMs };
      }
      this.progressValue = after;
      events.push({
        type: 'object_caught',
        object_id: o.object_id,
        outcome: o.kind,
        progress_before: before,
        progress_after: after,
        crossing_time: o.crossingTimeMs,
      });
      if (terminal) {
        events.push(terminal);
        // Після terminal transition інші об'єкти більше не впливають на логіку (§4.1, §8.1).
        this.active = [];
        return events;
      }
    }
    this.active = this.active.filter((o) => !resolved.has(o.object_id));

    // (3) Новий об'єкт — лише в активному раунді.
    const spawned = this.scheduler.tick(nowActiveMs, this.active);
    if (spawned) {
      this.active.push(spawned);
      events.push({ type: 'object_spawned', object: spawned });
    }
    return events;
  }

  /** Центр об'єкта в поточний момент — для рендеру (physics state, §4.4). */
  objectY(o: CatchFallingObject): number {
    return objectCenterY(o, this.lastMs);
  }
}
