/**
 * Візуальні переходи сцени Catch — лише рендер, логіку спроби не змінюють (Catch §8: «швидка анімація зникнення
 * об'єкта», «коротка негативна анімація»; §4.4: missed object може завершити exit-анімацію нижче платформи;
 * §8 таблиця: «Перехід — очищення поля» 300 ms).
 *
 * Усі тривалості рахуються від активного годинника спроби (pause-aware, Catch §5.2): на паузі анімації завмирають.
 * Під час ACTIVE_PLAY платформа малюється рівно там, де її бачить логіка (без згладжування), щоб ловлення
 * відповідало картинці; згладжується лише повернення платформи в центр між раундами.
 */
import type { CatchAttemptEvent, CatchAttemptPhase, CatchFallingObject } from '@ew/learn-runtime';

export type GhostKind = 'correct' | 'wrong' | 'bomb' | 'missed' | 'cleared';

/** Тривалості exit-анімацій, ms. Не довші за перехід між раундами (300 ms, Catch §8). */
export const GHOST_MS: Readonly<Record<GhostKind, number>> = {
  correct: 220,
  wrong: 260,
  bomb: 300,
  missed: 300,
  cleared: 300,
};

/** Поява повідомлень сцени й підпису-цілі, ms. */
export const FADE_IN_MS = 180;
/** Згасання «Раунд пройдено» під час переходу (Catch §8: перехід 300 ms). */
export const FADE_OUT_MS = 300;
/** Стала часу згладжування платформи між раундами, ms. */
const PLATFORM_TAU_MS = 70;

export interface Ghost {
  readonly o: CatchFallingObject;
  /** Y центру в момент зникнення. */
  readonly y: number;
  readonly kind: GhostKind;
  readonly at: number;
}

export interface GhostFrame {
  readonly o: CatchFallingObject;
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  readonly opacity: number;
  readonly kind: GhostKind;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const easeOut = (t: number): number => 1 - (1 - t) * (1 - t);

/** Кадр exit-анімації об'єкта, що зник з поля; `null` — анімацію завершено. */
export function ghostFrame(
  g: Ghost,
  now: number,
  platformCenterX: number,
  platformTopY: number,
): GhostFrame | null {
  const dur = GHOST_MS[g.kind];
  const t = clamp01((now - g.at) / dur);
  if (t >= 1) return null;
  const e = easeOut(t);
  switch (g.kind) {
    case 'correct':
      // Слово «заходить» у платформу: зменшується й тягнеться до її центру.
      return {
        o: g.o,
        kind: g.kind,
        x: g.o.centerX + (platformCenterX - g.o.centerX) * e,
        y: g.y + (platformTopY - g.y) * e,
        scale: 1 - 0.6 * e,
        opacity: 1 - e,
      };
    case 'wrong':
      // Коротке тремтіння й згасання.
      return {
        o: g.o,
        kind: g.kind,
        x: g.o.centerX + Math.sin(t * Math.PI * 6) * 5 * (1 - t),
        y: g.y,
        scale: 1,
        opacity: 1 - e,
      };
    case 'bomb':
      return { o: g.o, kind: g.kind, x: g.o.centerX, y: g.y, scale: 1 + 0.35 * e, opacity: 1 - e };
    case 'missed':
      // §4.4: падає далі з тією самою швидкістю й згасає нижче платформи.
      return {
        o: g.o,
        kind: g.kind,
        x: g.o.centerX,
        y: g.y + (g.o.speedLuPerS * (now - g.at)) / 1000,
        scale: 1,
        opacity: 1 - t,
      };
    case 'cleared':
      return { o: g.o, kind: g.kind, x: g.o.centerX, y: g.y - 10 * e, scale: 1, opacity: 1 - e };
  }
}

export function fadeIn(elapsedMs: number, durMs = FADE_IN_MS): number {
  return easeOut(clamp01(elapsedMs / durMs));
}

export function fadeOut(elapsedMs: number, durMs = FADE_OUT_MS): number {
  return 1 - easeOut(clamp01(elapsedMs / durMs));
}

/**
 * Стан візуальних переходів однієї спроби. Події спроби подаються в `onEvent`, кадр — в `update`.
 * Нічого не повертає в логіку гри.
 */
export class CatchSceneMotion {
  private readonly outcomes = new Map<string, GhostKind>();
  private readonly ghosts = new Map<string, Ghost>();
  private prev = new Map<string, { o: CatchFallingObject; y: number }>();
  private lastNow: number | null = null;
  private platformShown: number | null = null;
  phaseAt = 0;
  /** «ua — en» останнього пройденого раунду: згасає під час переходу, а не зникає. */
  lastSuccess = '';

  constructor(readonly attemptId: string) {}

  rememberSuccess(title: string): void {
    this.lastSuccess = title;
  }

  onEvent(e: CatchAttemptEvent): void {
    if (e.type === 'object_caught') this.outcomes.set(e.object_id, e.outcome);
    else if (e.type === 'object_missed') this.outcomes.set(e.object_id, 'missed');
    else if (e.type === 'phase_changed') this.phaseAt = e.at;
  }

  /**
   * Порівнює активні об'єкти з попереднім кадром: зниклі стають «привидами» з exit-анімацією.
   * Повертає видимих привидів і X платформи для малювання.
   */
  update(
    now: number,
    phase: CatchAttemptPhase,
    objects: readonly { o: CatchFallingObject; y: number }[],
    platformLeft: number,
    platformWidth: number,
    platformTopY: number,
    reducedMotion: boolean,
  ): { ghosts: GhostFrame[]; platformLeft: number } {
    const current = new Map(objects.map((v) => [v.o.object_id, v]));
    if (!reducedMotion) {
      for (const [id, v] of this.prev) {
        if (current.has(id) || this.ghosts.has(id)) continue;
        this.ghosts.set(id, { o: v.o, y: v.y, kind: this.outcomes.get(id) ?? 'cleared', at: now });
      }
    }
    this.prev = current;

    const dt = this.lastNow === null ? 0 : Math.max(0, now - this.lastNow);
    this.lastNow = now;
    if (phase === 'ACTIVE_PLAY' || reducedMotion || this.platformShown === null) {
      this.platformShown = platformLeft;
    } else {
      const k = 1 - Math.exp(-dt / PLATFORM_TAU_MS);
      this.platformShown += (platformLeft - this.platformShown) * k;
      if (Math.abs(platformLeft - this.platformShown) < 0.3) this.platformShown = platformLeft;
    }

    const cx = this.platformShown + platformWidth / 2;
    const frames: GhostFrame[] = [];
    for (const [id, g] of this.ghosts) {
      const f = ghostFrame(g, now, cx, platformTopY);
      if (f) frames.push(f);
      else this.ghosts.delete(id);
    }
    return { ghosts: frames, platformLeft: this.platformShown };
  }
}
