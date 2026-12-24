/**
 * GAME-02 Pop Rush — wave scheduler (`scheduler_version = 2`), modality, BASE/EXPANDED distractors і no-overlap placement.
 *
 * Джерела: GAME-02 Pop Rush Spec v1.0 §6 (поле, плашки 28 LU, padding 24/12, min 96×66, max 366 LU; піктограма 100×100),
 * §7 (no-overlap, gap 14 LU, 40 спроб, потім defer), §8 (lifetime 1.8–2.6 s), §9 (wave-based scheduler), §9.1 (modality
 * 80/20), §9.2 (порядок кроків wave), §10 (BASE → EXPANDED, recent wrong), §14 (Default Balance Profile v1), §16;
 * ADR-0009 §7 (домени `pop_rush:v1:<seed>:spawn_scheduler | spawn_geometry | modality`).
 *
 * Псевдокод v2 (Shared §7.2: порядок draw фіксується в грі; зміна = нова версія). Кроки 1–7 дослівно за §9.2:
 *  0. Перша wave target-сесії — у момент старту ACTIVE_TARGET (t = 0). Далі — через 680 мс активного часу після wave,
 *     у якій base candidate розміщено.
 *  1. Активних ≥ 5 → wave не створюється, defer 120 мс (жодного draw).
 *  2–4. Якщо немає відкладеного рішення: force_correct = перша wave сесії АБО wrong_base_wave_streak ≥ 2.
 *     Не force → `spawn_scheduler.u01() < 0.43` → correct. Далі `modality.u01()` (завжди один draw):
 *     u < 0.20 і піктограма доступна → pictogram, інакше text. Для wrong — конкретний sense:
 *     `spawn_scheduler.bounded(n)` з поточного пулу (див. нижче). Потім lifetime = `spawn_scheduler.uniform(1800, 2600)`.
 *  5. Placement (`spawn_geometry`): до 40 спроб, у кожній left = U[zone.left; zone.right − w], top = U[zone.top;
 *     zone.bottom − h]; кандидат валідний, якщо rect у зоні й не перетинає rect жодного активного, розширений на 14 LU.
 *     Невдача → defer 120 мс; рішення зберігається (і correct, і wrong), streak не змінюється.
 *  6. Після успішного placement: streak := correct ? 0 : streak + 1.
 *  7. Extra wrong: `spawn_scheduler.u01()` береться завжди після кроку 6; якщо u < extraWrongChance і активних (разом із
 *     щойно розміщеним base) < 5 — рішення wrong (кроки 3–4 без correctness) і placement (крок 5). Невдале placement
 *     extra — просто пропуск (без defer). Extra не впливає на streak і correct guarantee.
 *
 * Пул wrong (§10): BASE — `basePool`; після `target_active_elapsed ≥ 10 s` — BASE ∪ `expandedPool`. Пул фільтрується
 * семантично під target і modality (Shared §4, `isEligibleDistractor`), дедуплікується за видимою формою й канонічно
 * сортується. Recency: у BASE не можна повторити останню wrong-форму, у EXPANDED — останні 4; якщо після цього
 * кандидатів немає — вікно звужується до 1, потім знімається (послаблюється лише recency, не семантика, §10.2).
 * Вибір modality=pictogram для wrong, коли піктограмних кандидатів немає, переходить у text (§9.1: «eligible pictogram»).
 *
 * v2 (E-39, N-37 п. 6): wrong-вираз (той самий текст або та сама піктограма), що вже стоїть на полі, не кандидат —
 * ця заборона сильніша за recency й не послаблюється. Якщо вільних виразів немає зовсім: base — defer 120 мс без
 * рішення (streak не змінюється), extra — пропуск. Правильних об'єктів заборона не стосується: ціль на полі одна.
 *
 * Тлумачення агента (рішення 11.11.2026 за дорученням власника; N-35 до видачі номера):
 *  - extraWrongChance = 0.30 (§9.2 п. 7 «MAY», у §14 значення немає);
 *  - gameplay spawn zone = x 12…378, y 72…512 LU (12 LU scene margin). Власник 17.11.2026: картка з цільовим словом —
 *    знизу, а не зверху (відступ від GAME-02 §6, у межах D-32 / E-16): HUD y 0…60, поле 72…512, target-card y 524…608.
 *    Висота поля та сама, що й у v1 (440 LU), тож баланс не змінюється.
 */
import { isEligibleDistractor, normalizeForm, type GameContentItem } from '../../content/preflight';
import type { Pcg32 } from '../../prng/pcg32';
import { createDomainRng } from '../../prng/seed';
import type { PopRushDirection } from './target-plan';

export const POP_RUSH_SCHEDULER_VERSION = 2;
/** 2 — D-32 / E-16: таймер виживання + шкала енергії (`target-engine.ts`); хвилі без змін. */
export const POP_RUSH_BALANCE_PROFILE_VERSION = 2;

/** Default Balance Profile v1 (Pop Rush §14) + extraWrongChance (рішення агента, див. шапку). */
export interface PopRushBalanceProfile {
  readonly waveIntervalMs: number;
  readonly baseCorrectChance: number;
  readonly maxWrongBaseWavesBeforeForcedCorrect: number;
  readonly objectLifetimeMs: readonly [number, number];
  readonly pictogramChance: number;
  readonly extraWrongChance: number;
  readonly maxActiveObjects: number;
  readonly recentWrongWindowBase: number;
  readonly recentWrongWindowExpanded: number;
}

export const POP_RUSH_BALANCE_PROFILE_V1: PopRushBalanceProfile = {
  waveIntervalMs: 680,
  baseCorrectChance: 0.43,
  maxWrongBaseWavesBeforeForcedCorrect: 2,
  objectLifetimeMs: [1800, 2600],
  pictogramChance: 0.2,
  extraWrongChance: 0.3,
  maxActiveObjects: 5,
  recentWrongWindowBase: 1,
  recentWrongWindowExpanded: 4,
};

/** Фіксовані правила геометрії (Pop Rush §6–§7, §14) + зона спавну (рішення агента). */
export const POP_RUSH_GEOMETRY = {
  sceneWidth: 390,
  sceneHeight: 620,
  sceneMargin: 12,
  spawnZone: { left: 12, top: 72, right: 378, bottom: 512 },
  textSize: 28,
  textPaddingX: 24,
  textPaddingY: 12,
  textMinWidth: 96,
  textMinHeight: 66,
  maxVisualWidth: 366,
  pictogramBox: 100,
  safetyGap: 14,
  placementAttempts: 40,
  deferMs: 120,
} as const;

export type PopRushObjectKind = 'correct' | 'wrong';
export type PopRushModality = 'text' | 'pictogram';

export interface PopRushObject {
  readonly object_id: string;
  /** Монотонний у межах attempt. */
  readonly spawn_sequence: number;
  readonly target_session_index: number;
  readonly kind: PopRushObjectKind;
  /** base candidate wave або extra wrong (§9.2 п. 7). */
  readonly role: 'base' | 'extra';
  readonly modality: PopRushModality;
  readonly learning_item_id: string;
  readonly sense_id: string;
  readonly text: string | null;
  readonly pictogram_id: string | null;
  /** Ліве-верхній кут visualRect у LU сцени. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly spawnTimeMs: number;
  readonly expiresAtMs: number;
}

export interface PopRushTargetContext {
  readonly target_session_index: number;
  readonly direction: PopRushDirection;
  readonly target: GameContentItem;
  /** BASE pool (§10.1): інші LearningItem блоку + зовнішні валідні дистрактори. */
  readonly basePool: readonly GameContentItem[];
  /** Додаткові кандидати EXPANDED phase (§10.2). */
  readonly expandedPool: readonly GameContentItem[];
}

/** Ширина тексту в LU при 28 LU (Pop Rush §6.2), виміряна клієнтом завантаженим шрифтом. */
export type MeasurePlaqueText = (text: string) => number;

/** Розмір текстової плашки за §6.2: auto-width із padding 24 LU, min 96×66; null — не вміщується в 366 LU. */
export function popRushPlaqueSize(textWidth: number): { width: number; height: number } | null {
  const g = POP_RUSH_GEOMETRY;
  const width = Math.max(g.textMinWidth, Math.ceil(textWidth) + 2 * g.textPaddingX);
  if (width > g.maxVisualWidth) return null;
  const height = Math.max(g.textMinHeight, g.textSize + 2 * g.textPaddingY);
  return { width, height };
}

interface Decision {
  readonly kind: PopRushObjectKind;
  readonly modality: PopRushModality;
  readonly item: GameContentItem;
  readonly text: string | null;
  readonly pictogram_id: string | null;
  readonly width: number;
  readonly height: number;
  readonly lifetimeMs: number;
  readonly visibleKey: string;
}

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export class PopRushWaveScheduler {
  private readonly rngScheduler: Pcg32;
  private readonly rngGeometry: Pcg32;
  private readonly rngModality: Pcg32;
  private sequence = 0;
  private ctx: PopRushTargetContext | null = null;
  private firstWave = true;
  private wrongBaseStreak = 0;
  private recentWrong: string[] = [];
  private nextWaveAtMs = 0;
  /** D-49: множник темпу безкінечної гри (1 — Balance Profile без змін). */
  private speedFactor = 1;
  private pending: Decision | null = null;

  /**
   * D-49: безкінечна гра розділу «Ігри» — бульбашки живуть коротше й з'являються частіше (÷ f). Детерміновано: f
   * залежить лише від кількості пройдених слів.
   */
  setSpeedFactor(f: number): void {
    this.speedFactor = Math.max(1, f);
  }

  constructor(
    rngSeedHex: string,
    private readonly measure: MeasurePlaqueText,
    private readonly profile: PopRushBalanceProfile = POP_RUSH_BALANCE_PROFILE_V1,
  ) {
    this.rngScheduler = createDomainRng('pop_rush', rngSeedHex, 'spawn_scheduler');
    this.rngGeometry = createDomainRng('pop_rush', rngSeedHex, 'spawn_geometry');
    this.rngModality = createDomainRng('pop_rush', rngSeedHex, 'modality');
  }

  /** Старт ACTIVE_TARGET (§4): лічильники fairness і recency — у межах target-сесії (§9: «перша wave після preview»). */
  startTarget(ctx: PopRushTargetContext, nowActiveMs: number): void {
    this.ctx = ctx;
    this.firstWave = true;
    this.wrongBaseStreak = 0;
    this.recentWrong = [];
    this.pending = null;
    this.nextWaveAtMs = nowActiveMs;
  }

  get counters(): { wrongBaseStreak: number; nextWaveAtMs: number; recentWrong: string[] } {
    return {
      wrongBaseStreak: this.wrongBaseStreak,
      nextWaveAtMs: this.nextWaveAtMs,
      recentWrong: [...this.recentWrong],
    };
  }

  /**
   * Крок wave scheduler. `active` — живі об'єкти поточної сесії; `expanded` — чи настала EXPANDED phase (§5.1, §10.2).
   * Повертає 0, 1 або 2 нові об'єкти (base і, можливо, extra wrong).
   */
  tick(nowActiveMs: number, active: readonly PopRushObject[], expanded: boolean): PopRushObject[] {
    const ctx = this.ctx;
    if (!ctx) throw new Error('startTarget() must be called first');
    if (nowActiveMs < this.nextWaveAtMs) return [];
    const p = this.profile;
    // §9.2 п. 1
    if (active.length >= p.maxActiveObjects) {
      this.nextWaveAtMs = nowActiveMs + POP_RUSH_GEOMETRY.deferMs;
      return [];
    }
    // §9.2 п. 2–4
    if (!this.pending) {
      const force =
        this.firstWave || this.wrongBaseStreak >= p.maxWrongBaseWavesBeforeForcedCorrect;
      const correct = force || this.rngScheduler.u01() < p.baseCorrectChance;
      this.pending = correct ? this.decideCorrect(ctx) : this.decideWrong(ctx, expanded, active);
    }
    // §9.2 п. 5; E-39 — немає вільного wrong-виразу (pending = null)
    const base = this.pending && this.place(this.pending, active);
    if (!this.pending || !base) {
      this.nextWaveAtMs = nowActiveMs + POP_RUSH_GEOMETRY.deferMs;
      return [];
    }
    const d = this.pending;
    this.pending = null;
    this.firstWave = false;
    // §9.2 п. 6
    this.wrongBaseStreak = d.kind === 'correct' ? 0 : this.wrongBaseStreak + 1;
    const out = [this.emit(ctx, d, base, 'base', nowActiveMs)];
    // §9.2 п. 7
    const uExtra = this.rngScheduler.u01();
    if (uExtra < p.extraWrongChance && active.length + out.length < p.maxActiveObjects) {
      const extra = this.decideWrong(ctx, expanded, [...active, ...out]);
      const rect = extra && this.place(extra, [...active, ...out]);
      if (extra && rect) out.push(this.emit(ctx, extra, rect, 'extra', nowActiveMs));
    }
    this.nextWaveAtMs = nowActiveMs + p.waveIntervalMs / this.speedFactor;
    return out;
  }

  private emit(
    ctx: PopRushTargetContext,
    d: Decision,
    rect: Rect,
    role: 'base' | 'extra',
    now: number,
  ): PopRushObject {
    this.sequence++;
    if (d.kind === 'wrong') {
      this.recentWrong.push(d.visibleKey);
      if (this.recentWrong.length > this.profile.recentWrongWindowExpanded)
        this.recentWrong.shift();
    }
    return {
      object_id: `pop-obj-${this.sequence}`,
      spawn_sequence: this.sequence,
      target_session_index: ctx.target_session_index,
      kind: d.kind,
      role,
      modality: d.modality,
      learning_item_id: d.item.learning_item_id,
      sense_id: d.item.sense_id,
      text: d.text,
      pictogram_id: d.pictogram_id,
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      spawnTimeMs: now,
      expiresAtMs: now + d.lifetimeMs,
    };
  }

  private textOf(ctx: PopRushTargetContext, item: GameContentItem): string {
    // §9.1: UA→EN — англійська форма; EN→UA — українська.
    return ctx.direction === 'UA_TO_EN' ? item.english_display_form : item.ukrainian_display_form;
  }

  private visibleKeyText(ctx: PopRushTargetContext, item: GameContentItem): string {
    return `${ctx.direction === 'UA_TO_EN' ? 'en' : 'uk'}:${normalizeForm(this.textOf(ctx, item))}`;
  }

  private drawLifetime(): number {
    const [a, b] = this.profile.objectLifetimeMs;
    return this.rngScheduler.uniform(a, b) / this.speedFactor;
  }

  private textDecision(
    ctx: PopRushTargetContext,
    kind: PopRushObjectKind,
    item: GameContentItem,
  ): Omit<Decision, 'lifetimeMs'> {
    const text = this.textOf(ctx, item);
    const size = popRushPlaqueSize(this.measure(text));
    if (!size) {
      // Pop Rush §2.1, §6.2: display-form ширша за 366 LU не eligible — preflight мав її замінити.
      throw new Error(`POP_RUSH_TEXT_NOT_ELIGIBLE: ${text}`);
    }
    return {
      kind,
      modality: 'text',
      item,
      text,
      pictogram_id: null,
      ...size,
      visibleKey: this.visibleKeyText(ctx, item),
    };
  }

  private pictogramDecision(
    kind: PopRushObjectKind,
    item: GameContentItem,
  ): Omit<Decision, 'lifetimeMs'> {
    const s = POP_RUSH_GEOMETRY.pictogramBox;
    return {
      kind,
      modality: 'pictogram',
      item,
      text: null,
      pictogram_id: item.pictogram_id,
      width: s,
      height: s,
      visibleKey: `p:${item.pictogram_id}`,
    };
  }

  private decideCorrect(ctx: PopRushTargetContext): Decision {
    const u = this.rngModality.u01();
    const d =
      u < this.profile.pictogramChance && ctx.target.pictogram_id
        ? this.pictogramDecision('correct', ctx.target)
        : this.textDecision(ctx, 'correct', ctx.target);
    return { ...d, lifetimeMs: this.drawLifetime() };
  }

  private wrongCandidates(
    ctx: PopRushTargetContext,
    expanded: boolean,
    modality: PopRushModality,
  ): { item: GameContentItem; key: string }[] {
    const source = expanded ? [...ctx.basePool, ...ctx.expandedPool] : [...ctx.basePool];
    const sorted = source.sort(
      (a, b) => compare(a.learning_item_id, b.learning_item_id) || compare(a.sense_id, b.sense_id),
    );
    const mode =
      modality === 'pictogram' ? 'pictogram' : ctx.direction === 'UA_TO_EN' ? 'text_en' : 'text_uk';
    const seenKey = new Set<string>();
    const seenSense = new Set<string>();
    const out: { item: GameContentItem; key: string }[] = [];
    for (const c of sorted) {
      if (!isEligibleDistractor(ctx.target, c, mode)) continue;
      const key = modality === 'pictogram' ? `p:${c.pictogram_id}` : this.visibleKeyText(ctx, c);
      if (seenKey.has(key) || seenSense.has(c.sense_id)) continue;
      seenKey.add(key);
      seenSense.add(c.sense_id);
      out.push({ item: c, key });
    }
    return out;
  }

  /** Ключ видимого виразу об'єкта, що вже на полі (той самий формат, що й `Decision.visibleKey`). */
  private visibleKeyOf(ctx: PopRushTargetContext, o: PopRushObject): string {
    return o.modality === 'pictogram'
      ? `p:${o.pictogram_id}`
      : `${ctx.direction === 'UA_TO_EN' ? 'en' : 'uk'}:${normalizeForm(o.text ?? '')}`;
  }

  /** null — усі wrong-вирази пулу вже на полі (E-39). */
  private decideWrong(
    ctx: PopRushTargetContext,
    expanded: boolean,
    active: readonly PopRushObject[],
  ): Decision | null {
    const onField = new Set(
      active.filter((o) => o.kind === 'wrong').map((o) => this.visibleKeyOf(ctx, o)),
    );
    const free = (c: { key: string }) => !onField.has(c.key);
    const u = this.rngModality.u01();
    let modality: PopRushModality = u < this.profile.pictogramChance ? 'pictogram' : 'text';
    let pool = this.wrongCandidates(ctx, expanded, modality).filter(free);
    if (modality === 'pictogram' && pool.length === 0) modality = 'text';
    if (modality === 'text') {
      const all = this.wrongCandidates(ctx, expanded, 'text');
      if (all.length === 0) throw new Error('DISTRACTOR_POOL_INSUFFICIENT');
      pool = all.filter(free);
      if (pool.length === 0) return null;
    }
    const window = expanded
      ? this.profile.recentWrongWindowExpanded
      : this.profile.recentWrongWindowBase;
    let choices: typeof pool = [];
    for (const w of [window, 1, 0]) {
      const recent = new Set(w > 0 ? this.recentWrong.slice(-w) : []);
      choices = pool.filter((c) => !recent.has(c.key));
      if (choices.length > 0) break;
    }
    const chosen = choices[this.rngScheduler.boundedUint32(choices.length)]!;
    const d =
      modality === 'pictogram'
        ? this.pictogramDecision('wrong', chosen.item)
        : this.textDecision(ctx, 'wrong', chosen.item);
    return { ...d, lifetimeMs: this.drawLifetime() };
  }

  private place(d: Decision, active: readonly Rect[]): Rect | null {
    const g = POP_RUSH_GEOMETRY;
    const z = g.spawnZone;
    const maxX = z.right - d.width;
    const maxY = z.bottom - d.height;
    if (maxX < z.left || maxY < z.top) return null;
    for (let i = 0; i < g.placementAttempts; i++) {
      const x = this.rngGeometry.uniform(z.left, maxX);
      const y = this.rngGeometry.uniform(z.top, maxY);
      const rect = { x, y, width: d.width, height: d.height };
      if (active.every((o) => !rectsTooClose(rect, o, g.safetyGap))) return rect;
    }
    return null;
  }
}

/** true, якщо `a` перетинає `b`, розширений на `gap` з усіх боків (§7: expandedRect). */
export function rectsTooClose(a: Rect, b: Rect, gap: number): boolean {
  return (
    a.x < b.x + b.width + gap &&
    b.x - gap < a.x + a.width &&
    a.y < b.y + b.height + gap &&
    b.y - gap < a.y + a.height
  );
}
