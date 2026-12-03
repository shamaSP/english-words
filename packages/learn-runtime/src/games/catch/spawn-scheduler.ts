/**
 * GAME-01 Catch — fair spawn scheduler (`spawn_scheduler_version = 1`), modality і геометрія спавну.
 *
 * Джерела: GAME-01 Catch Spec v1.5 §4.1–4.4 (сцена 390×620 LU, catchLineY = 550, лінійне падіння, spawnCenterY =
 * −8 − visualHeight/2, scheduled_crossing_time), §6 (об'єкти, safe bounds [16 + w/2; 374 − w/2]), §6.2–6.3 (modality),
 * §6.4 (Default Balance Profile v1), §6.5 (fair scheduler), §13 (параметри), §14 (acceptance).
 *
 * Специфікація фіксує правила й вимагає версію, але не дає псевдокоду. Версія 1 визначена тут; де текст мовчить, обрано
 * суворіше прочитання (не послаблює жодного правила):
 *  1. Після кожного успішного спавну (і на старті раунду) — інтервал U[650; 1300] мс із потоку `spawn_scheduler`.
 *  2. Коли час настав і активних < 5 — рішення «що падає», якщо його ще немає:
 *     a) бомба дозволена, якщо в раунді вже ≥ 3 успішні спавни, активних бомб 0 і після останньої бомби ≥ 5 non-bomb;
 *        тоді u < 0.075 → бомба (`spawn_scheduler`);
 *     b) інакше non-bomb: якщо поспіль ≥ 3 wrong → примусово correct (без draw); інакше u < 0.38 → correct, інакше wrong;
 *     c) wrong: дистрактор = pool[bounded(n)] із канонічно відсортованого відфільтрованого пулу (`spawn_scheduler`);
 *     d) non-bomb: u із потоку `modality` береться завжди; піктограма, якщо u < p і в кандидата є валідна піктограма
 *        (для wrong — ще й не та сама, що в target), інакше текст — «probability mass переноситься на text» (§6.2).
 *  3. Геометрія (`spawn_geometry`): до 6 спроб, у кожній X = U[lo; hi], speed = U[105; 200]; спроба відхиляється, якщо
 *     перетинає розширений на 8 LU rect активного об'єкта у верхній зоні (bottom ≤ 120 LU) або, для об'єктів із
 *     горизонтальним перекриттям, нова crossing-time < попередня + 300 мс чи visual boxes зійдуться до catch-line.
 *     Після 6 невдач — відкласти на 120 мс; рішення з п. 2 зберігається (deferred спроба не є успішним спавном).
 *  4. Лічильники cooldown бомби й «wrong поспіль» живуть упродовж attempt; «перші 3 спавни» — у межах раунду.
 * Зміна будь-якого пункту = новий `spawn_scheduler_version` (§6.5).
 */
import { isEligibleDistractor, normalizeForm, type GameContentItem } from '../../content/preflight';
import type { Pcg32 } from '../../prng/pcg32';
import { createDomainRng } from '../../prng/seed';
import type { CatchDirection } from './round-plan';

export const CATCH_SPAWN_SCHEDULER_VERSION = 1;
export const CATCH_BALANCE_PROFILE_VERSION = 1;
export const CATCH_FALLING_PHYSICS_PROFILE_VERSION = 1;

/** Default Balance Profile v1 (Catch §6.4, §13). Налаштовувані значення — версіонуються окремо. */
export interface CatchBalanceProfile {
  readonly bombChance: number;
  readonly correctChance: number;
  readonly maxWrongInRow: number;
  readonly speedLuPerS: readonly [number, number];
  readonly spawnIntervalMs: readonly [number, number];
  readonly pictogramCorrect: Readonly<Record<CatchDirection, number>>;
  readonly pictogramWrong: Readonly<Record<CatchDirection, number>>;
  readonly maxActiveObjects: number;
  readonly minArrivalGapMs: number;
}

export const CATCH_BALANCE_PROFILE_V1: CatchBalanceProfile = {
  bombChance: 0.075,
  correctChance: 0.38,
  maxWrongInRow: 3,
  speedLuPerS: [105, 200],
  spawnIntervalMs: [650, 1300],
  pictogramCorrect: { UA_TO_EN: 0.05, EN_TO_UA: 0.5 },
  pictogramWrong: { UA_TO_EN: 0.28, EN_TO_UA: 0.5 },
  maxActiveObjects: 5,
  minArrivalGapMs: 300,
};

/** Фіксовані правила (Catch §4, §6.5, §13) — не частина balance profile. */
export const CATCH_GEOMETRY = {
  sceneWidth: 390,
  sceneHeight: 620,
  safeMargin: 16,
  catchLineY: 550,
  spawnGap: 8,
  textHeight: 28,
  boxSize: 72,
  upperZoneBottom: 120,
  spawnSafetyExpansion: 8,
  placementRetries: 6,
  deferMs: 120,
  bombFreeFirstSpawns: 3,
  bombCooldownNonBomb: 5,
  maxActiveBombs: 1,
} as const;

export type CatchObjectKind = 'correct' | 'wrong' | 'bomb';
export type CatchObjectModality = 'text' | 'pictogram' | 'bomb';

export interface CatchFallingObject {
  readonly object_id: string;
  /** Монотонний у межах attempt (Catch §4.1). */
  readonly spawn_sequence: number;
  readonly round_index: number;
  readonly kind: CatchObjectKind;
  readonly modality: CatchObjectModality;
  /** Item, якому належить вміст (для bomb — null). */
  readonly learning_item_id: string | null;
  readonly text: string | null;
  readonly pictogram_id: string | null;
  readonly centerX: number;
  readonly spawnCenterY: number;
  readonly visualWidth: number;
  readonly visualHeight: number;
  readonly speedLuPerS: number;
  readonly spawnTimeMs: number;
  /** scheduled_crossing_time (Catch §4.4). */
  readonly crossingTimeMs: number;
}

/** Позиція центру за physics state (Catch §4.4): y(t) = spawnCenterY + speed × (t − spawn). */
export function objectCenterY(o: CatchFallingObject, activeTimeMs: number): number {
  return o.spawnCenterY + (o.speedLuPerS * (activeTimeMs - o.spawnTimeMs)) / 1000;
}

export interface CatchRoundTarget {
  readonly round_index: number;
  readonly direction: CatchDirection;
  readonly target: GameContentItem;
  /** Gameplay distractor pool з preflight (Catch §2.2); фільтрується тут під target і напрямок. */
  readonly distractorPool: readonly GameContentItem[];
}

/**
 * Ширина падаючого тексту в LU при 20 LU / weight 600 (Text Layout Profile v1). Вимірює клієнт завантаженим шрифтом
 * (Catch §4.2–4.3, Shared §3.2); у тестах — підстановка.
 */
export type MeasureFallingText = (text: string) => number;

interface PendingDecision {
  kind: CatchObjectKind;
  modality: CatchObjectModality;
  item: GameContentItem | null;
  text: string | null;
  pictogram_id: string | null;
  visualWidth: number;
  visualHeight: number;
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export class CatchSpawnScheduler {
  private readonly rngScheduler: Pcg32;
  private readonly rngGeometry: Pcg32;
  private readonly rngModality: Pcg32;
  private sequence = 0;
  private wrongInRow = 0;
  private nonBombSinceBomb = Number.POSITIVE_INFINITY;
  private round: CatchRoundTarget | null = null;
  private wrongPool: GameContentItem[] = [];
  private spawnsThisRound = 0;
  private nextSpawnAtMs = 0;
  private pending: PendingDecision | null = null;
  /** D-49: множник швидкості безкінечного режиму (1 — Balance Profile v1 без змін). */
  private speedFactor = 1;

  constructor(
    rngSeedHex: string,
    private readonly measure: MeasureFallingText,
    private readonly profile: CatchBalanceProfile = CATCH_BALANCE_PROFILE_V1,
  ) {
    this.rngScheduler = createDomainRng('catch', rngSeedHex, 'spawn_scheduler');
    this.rngGeometry = createDomainRng('catch', rngSeedHex, 'spawn_geometry');
    this.rngModality = createDomainRng('catch', rngSeedHex, 'modality');
  }

  /**
   * D-49: безкінечна гра розділу «Ігри» — предмети падають швидше (діапазон швидкості × f), а з'являються частіше
   * (інтервал ÷ f). Детерміновано: f залежить лише від номера раунду.
   */
  setSpeedFactor(f: number): void {
    this.speedFactor = Math.max(1, f);
  }

  /** Початок ACTIVE_PLAY раунду (Catch §3, §9). Перший спавн — через інтервал від цього моменту. */
  startRound(round: CatchRoundTarget, nowActiveMs: number): void {
    const textMode = round.direction === 'UA_TO_EN' ? 'text_en' : 'text_uk';
    const visible = (c: GameContentItem) =>
      normalizeForm(
        round.direction === 'UA_TO_EN' ? c.english_display_form : c.ukrainian_display_form,
      );
    const seen = new Set<string>();
    this.wrongPool = [...round.distractorPool]
      .sort(
        (a, b) =>
          compare(a.learning_item_id, b.learning_item_id) || compare(a.sense_id, b.sense_id),
      )
      .filter((c) => {
        if (!isEligibleDistractor(round.target, c, textMode)) return false;
        const key = visible(c);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    if (this.wrongPool.length === 0) {
      // Preflight мав це виключити (Catch §2.2: «доступний gameplay distractor pool»).
      throw new Error('DISTRACTOR_POOL_INSUFFICIENT');
    }
    this.round = round;
    this.spawnsThisRound = 0;
    this.pending = null;
    this.nextSpawnAtMs = nowActiveMs + this.drawInterval();
  }

  /** Для тестів і діагностики. */
  get counters(): {
    wrongInRow: number;
    nonBombSinceBomb: number;
    spawnsThisRound: number;
    nextSpawnAtMs: number;
  } {
    return {
      wrongInRow: this.wrongInRow,
      nonBombSinceBomb: this.nonBombSinceBomb,
      spawnsThisRound: this.spawnsThisRound,
      nextSpawnAtMs: this.nextSpawnAtMs,
    };
  }

  /**
   * Викликається на кожному кроці симуляції. `active` — об'єкти, ще не resolved (не перетнули catch-line).
   * Повертає новий об'єкт або null (ще не час, ліміт активних, або спавн відкладено).
   */
  tick(nowActiveMs: number, active: readonly CatchFallingObject[]): CatchFallingObject | null {
    const round = this.round;
    if (!round) throw new Error('startRound() must be called first');
    if (nowActiveMs < this.nextSpawnAtMs) return null;
    if (active.length >= this.profile.maxActiveObjects) return null; // відкладено до звільнення слота (§6.4)

    this.pending ??= this.decide(round, active);
    const placed = this.place(this.pending, nowActiveMs, active);
    if (!placed) {
      this.nextSpawnAtMs = nowActiveMs + CATCH_GEOMETRY.deferMs;
      return null;
    }
    const d = this.pending;
    this.pending = null;
    this.sequence++;
    this.spawnsThisRound++;
    if (d.kind === 'bomb') {
      this.nonBombSinceBomb = 0;
    } else {
      this.nonBombSinceBomb++;
      this.wrongInRow = d.kind === 'wrong' ? this.wrongInRow + 1 : 0;
    }
    const spawnCenterY = -CATCH_GEOMETRY.spawnGap - d.visualHeight / 2;
    const object: CatchFallingObject = {
      object_id: `catch-obj-${this.sequence}`,
      spawn_sequence: this.sequence,
      round_index: round.round_index,
      kind: d.kind,
      modality: d.modality,
      learning_item_id: d.item?.learning_item_id ?? null,
      text: d.text,
      pictogram_id: d.pictogram_id,
      centerX: placed.x,
      spawnCenterY,
      visualWidth: d.visualWidth,
      visualHeight: d.visualHeight,
      speedLuPerS: placed.speed,
      spawnTimeMs: nowActiveMs,
      crossingTimeMs:
        nowActiveMs + ((CATCH_GEOMETRY.catchLineY - spawnCenterY) / placed.speed) * 1000,
    };
    this.nextSpawnAtMs = nowActiveMs + this.drawInterval();
    return object;
  }

  private drawInterval(): number {
    const [a, b] = this.profile.spawnIntervalMs;
    return this.rngScheduler.uniform(a, b) / this.speedFactor;
  }

  private decide(round: CatchRoundTarget, active: readonly CatchFallingObject[]): PendingDecision {
    const activeBombs = active.filter((o) => o.kind === 'bomb').length;
    const bombEligible =
      this.spawnsThisRound >= CATCH_GEOMETRY.bombFreeFirstSpawns &&
      activeBombs < CATCH_GEOMETRY.maxActiveBombs &&
      this.nonBombSinceBomb >= CATCH_GEOMETRY.bombCooldownNonBomb;
    if (bombEligible && this.rngScheduler.u01() < this.profile.bombChance) {
      const s = CATCH_GEOMETRY.boxSize;
      return {
        kind: 'bomb',
        modality: 'bomb',
        item: null,
        text: null,
        pictogram_id: null,
        visualWidth: s,
        visualHeight: s,
      };
    }

    let kind: 'correct' | 'wrong';
    if (this.wrongInRow >= this.profile.maxWrongInRow) kind = 'correct';
    else kind = this.rngScheduler.u01() < this.profile.correctChance ? 'correct' : 'wrong';

    const item =
      kind === 'correct'
        ? round.target
        : this.wrongPool[this.rngScheduler.boundedUint32(this.wrongPool.length)]!;
    const p = (kind === 'correct' ? this.profile.pictogramCorrect : this.profile.pictogramWrong)[
      round.direction
    ];
    const u = this.rngModality.u01();
    const pictogramAllowed =
      kind === 'correct'
        ? Boolean(item.pictogram_id)
        : isEligibleDistractor(round.target, item, 'pictogram');
    if (u < p && pictogramAllowed) {
      const s = CATCH_GEOMETRY.boxSize;
      return {
        kind,
        modality: 'pictogram',
        item,
        text: null,
        pictogram_id: item.pictogram_id,
        visualWidth: s,
        visualHeight: s,
      };
    }
    // UA→EN: ловимо англійську форму; EN→UA: українську (Catch §3).
    const text =
      round.direction === 'UA_TO_EN' ? item.english_display_form : item.ukrainian_display_form;
    return {
      kind,
      modality: 'text',
      item,
      text,
      pictogram_id: null,
      visualWidth: this.measure(text),
      visualHeight: CATCH_GEOMETRY.textHeight,
    };
  }

  private place(
    d: PendingDecision,
    nowActiveMs: number,
    active: readonly CatchFallingObject[],
  ): { x: number; speed: number } | null {
    const g = CATCH_GEOMETRY;
    const lo = g.safeMargin + d.visualWidth / 2;
    const hi = g.sceneWidth - g.safeMargin - d.visualWidth / 2;
    if (lo > hi) return null; // текст ширший за 358 LU — preflight мав відсіяти (Catch §4.3)
    const spawnCenterY = -g.spawnGap - d.visualHeight / 2;
    const [vMin, vMax] = this.profile.speedLuPerS.map((v) => v * this.speedFactor) as [
      number,
      number,
    ];
    for (let attempt = 0; attempt < g.placementRetries; attempt++) {
      const x = this.rngGeometry.uniform(lo, hi);
      const speed = this.rngGeometry.uniform(vMin, vMax);
      if (this.fits(x, speed, spawnCenterY, d, nowActiveMs, active)) return { x, speed };
    }
    return null;
  }

  private fits(
    x: number,
    speed: number,
    spawnCenterY: number,
    d: PendingDecision,
    nowActiveMs: number,
    active: readonly CatchFallingObject[],
  ): boolean {
    const g = CATCH_GEOMETRY;
    const e = g.spawnSafetyExpansion;
    const halfW = d.visualWidth / 2;
    const halfH = d.visualHeight / 2;
    const crossing = nowActiveMs + ((g.catchLineY - spawnCenterY) / speed) * 1000;
    for (const o of active) {
      const oy = objectCenterY(o, nowActiveMs);
      const oHalfW = o.visualWidth / 2;
      const oHalfH = o.visualHeight / 2;
      // Верхня spawn-зона: rect кандидата з розширенням 8 LU не перетинає rect об'єкта з bottom ≤ 120 LU (§6.5).
      if (oy + oHalfH <= g.upperZoneBottom) {
        const overlapX = Math.abs(x - o.centerX) < halfW + oHalfW + e;
        const overlapY = Math.abs(spawnCenterY - oy) < halfH + oHalfH + e;
        if (overlapX && overlapY) return false;
      }
      // Горизонтально перекривні траєкторії: arrival gap ≥ 300 мс і без зближення boxes до catch-line (§6.5).
      if (Math.abs(x - o.centerX) < halfW + oHalfW) {
        if (crossing < o.crossingTimeMs + this.profile.minArrivalGapMs) return false;
        const minSep = halfH + oHalfH;
        const sepAt = (t: number) =>
          objectCenterY(o, t) - (spawnCenterY + (speed * (t - nowActiveMs)) / 1000);
        // Відстань між центрами лінійна в часі → досить перевірити краї інтервалу [now; crossing попереднього].
        if (sepAt(nowActiveMs) < minSep || sepAt(o.crossingTimeMs) < minSep) return false;
      }
    }
    return true;
  }
}
