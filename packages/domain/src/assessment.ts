/**
 * Вхідний контроль (entrance assessment) — ТЗ v1.2 §10, §9.11, §20.10 з виправленням D-02 / ERRATA E-15:
 * алгоритм затвердженого прототипу v4 (`docs/sources/originals/assessment/entrance_assessment_prototype_v4.html`)
 * — warm-up до 18 правильних + безперервна оцінка `ability` з адаптивним підбором; 3 помилки — стоп, максимум 30.
 * Параметри — `ASSESSMENT_V4_1` (ADR-0010). Зміна будь-якого числа = нова `algorithmVersion`.
 *
 * Відмінності від коду прототипу (свідомі, ADR-0010 §3):
 *  - замість `Math.random()` — детермінований генератор від persisted seed сесії (CLAUDE.md, ТЗ §20.9);
 *  - замість `CURRENT_YEAR` — рік із серверного годинника, переданий ззовні;
 *  - EX-01/EX-02 не більше 2 однакових поспіль (ТЗ §10.2 п. 3); сусідні питання — з різних семантичних груп,
 *    якщо є з чого обирати (EC-ASMT-018); дистрактори — з інших семантичних груп (однозначність картинок);
 *  - pre_reader — oral/visual варіант «аудіо → 4 зображення» (ТЗ §9.11), без читання.
 *
 * Чистий модуль: без часу, мережі й глобальної випадковості. Стан серіалізується в `assessment_sessions.snapshot`.
 */
import type { LiteracyMode } from './vocabulary-queue';

export const ASSESSMENT_V4_1 = {
  algorithmVersion: 'entrance-assessment-v4.1',
  rngVersion: 'fnv1a32-mulberry32-v1',
  /** Прототип v4: WARMUP_CORRECT_TARGET. */
  warmupCorrectTarget: 18,
  /** ТЗ §10.2 п. 6, §20.10 hard_cap; прототип HARD_CAP. */
  hardCap: 30,
  /** ТЗ §10.2 п. 5: 3 помилки — стоп (учню не показується). */
  maxErrors: 3,
  /** Прототип: ранній стоп сильного учня (EC-ASMT-005, EC-ASMT-017). */
  upperBoundStop: { minCorrect: 18, minAbility: 3.92, minShown: 24 },
  abilityRange: [1.0, 4.0],
  targetRange: [1.05, 4.0],
  /** Логістична модель відповіді: P(correct) = 1 / (1 + e^(−slope·(ability − d))). */
  logisticSlope: 1.65,
  learningRate: { warm_up: 0.16, adaptive: 0.34 },
  warmup: { startOffset: -0.42, growth: 0.28, targetMax: 2.15 },
  /** Стеля складності під час warm-up: min(max_, max(min_, prior + offset)). */
  warmupCeiling: { min: 1.55, max: 1.85, priorOffset: 0.12 },
  /** Кожне 4-те питання адаптивної фази — «пошук межі». */
  exploration: { every: 4, high: 0.18, low: 0.02 },
  candidateTopN: 7,
  distractors: { count: 3, samePosMaxDelta: 0.75, anyMaxDelta: 0.85 },
  /** Межі band за прототипом getBand: <1.75 → 1, <2.50 → 2, <3.25 → 3, інакше 4. */
  bandUpperBounds: [1.75, 2.5, 3.25],
  /** Прототип agePriorFor: вік ≤ межі → prior. */
  agePriors: [
    [7, 1.15],
    [10, 1.35],
    [13, 1.65],
    [16, 1.9],
    [Number.POSITIVE_INFINITY, 2.1],
  ] as readonly (readonly [number, number])[],
  /** Прототип: ability до введення профілю; у нас — коли рік народження невідомий. */
  defaultPrior: 1.2,
  /** Результат: середнє останніх 10 правильних, мінус запас від верхньої спостереженої складності. */
  comfortableWindow: 10,
  upperMargin: 0.18,
  /** ТЗ §10.2 п. 3. */
  maxSameExerciseInRow: 2,
  /** ТЗ §10.3: без heartbeat 10 хв → Expired. */
  heartbeatTimeoutMs: 10 * 60 * 1000,
} as const;

/**
 * v4.2 (18.11, ADR-0010 §4): словник виріс до 1 600+ слів, 86 українських значень повторюються.
 *  - пул сесії — детермінована вибірка до `poolPerLevel` слів кожного рівня складності (застосовує application/db);
 *  - дистрактор не може мати той самий переклад чи ту саму англійську форму, що правильна відповідь.
 * Решта параметрів — як у v4.1.
 */
export const ASSESSMENT_V4_2 = {
  ...ASSESSMENT_V4_1,
  algorithmVersion: 'entrance-assessment-v4.2',
  poolPerLevel: 80,
} as const;

/**
 * D-31: у словнику Stage 1 є лише цілий `difficulty_level` (1–4) і CEFR, `frequency_rank` порожній.
 * Безперервна складність прототипу (1.00–4.00) = нижня межа band рівня + зсув за CEFR усередині band.
 * Band 1 [1.00; 1.75), 2 [1.75; 2.50), 3 [2.50; 3.25), 4 [3.25; 4.00] — ті самі межі, що й `bandOf`.
 */
export const ASSESSMENT_DIFFICULTY_V1 = {
  version: 'assessment-difficulty-v1',
  bandStart: [1.0, 1.75, 2.5, 3.25],
  cefrOffset: { A1: 0.1, A2: 0.3, B1: 0.5, B2: 0.65, C1: 0.7, C2: 0.7 } as Record<string, number>,
  unknownCefrOffset: 0.3,
} as const;

export function assessmentDifficulty(level: number, cefr: string | null | undefined): number {
  if (!Number.isInteger(level) || level < 1 || level > 4)
    throw new RangeError('difficulty_level 1..4');
  const { bandStart, cefrOffset, unknownCefrOffset } = ASSESSMENT_DIFFICULTY_V1;
  const off = (cefr ? cefrOffset[cefr.toUpperCase()] : undefined) ?? unknownCefrOffset;
  return round2(bandStart[level - 1]! + off);
}

export type AssessmentExerciseType = 'EX-01' | 'EX-02' | 'AUDIO-IMAGE';
export type AssessmentPhase = 'warm_up' | 'adaptive';
export type AssessmentStopReason = 'max_errors' | 'hard_cap' | 'upper_bound' | 'pool_exhausted';

/** Item пулу, зафіксованого в snapshot сесії (ТЗ §10.2 п. 1; контент незмінний у межах активності). */
export interface AssessmentPoolItem {
  readonly learningItemId: string;
  readonly difficulty: number;
  readonly semanticGroup: string | null;
  readonly pos: string | null;
  /** Нормалізовані показані форми (v4.2): дистрактор з тим самим перекладом чи англійською формою відкидається. */
  readonly englishKey?: string;
  readonly ukrainianKey?: string;
}

export interface AssessmentQuestion {
  /** 1-based номер показаного питання. */
  readonly index: number;
  readonly learningItemId: string;
  readonly exerciseType: AssessmentExerciseType;
  readonly phase: AssessmentPhase;
  readonly difficulty: number;
  readonly abilityBefore: number;
  /** learning_item_id варіантів у порядку показу (правильний серед них). */
  readonly optionIds: readonly string[];
}

export interface AssessmentAnswerRecord {
  readonly index: number;
  readonly learningItemId: string;
  readonly exerciseType: AssessmentExerciseType;
  readonly phase: AssessmentPhase;
  readonly difficulty: number;
  readonly correct: boolean;
  readonly timeout: boolean;
  readonly abilityBefore: number;
  readonly abilityAfter: number;
}

export interface AssessmentState {
  readonly algorithmVersion: string;
  readonly seed: string;
  readonly literacyMode: LiteracyMode;
  readonly agePrior: number;
  readonly ability: number;
  readonly correct: number;
  readonly wrong: number;
  readonly shown: number;
  readonly consecutiveCorrect: number;
  readonly history: readonly AssessmentAnswerRecord[];
  readonly current: AssessmentQuestion | null;
  readonly stop: AssessmentStopReason | null;
}

export type AssessmentAnswer =
  { readonly kind: 'select'; readonly learningItemId: string } | { readonly kind: 'timeout' };

// ---------------------------------------------------------------- helpers
const P = ASSESSMENT_V4_2;

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}
function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}
function clamp(v: number, a: number, b: number): number {
  return Math.max(a, Math.min(b, v));
}

/** Ключ показаної форми для порівняння (v4.2): NFC, без наголосу U+0301, нижній регістр, один пробіл. */
export function assessmentTextKey(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\u0301/g, '')
    .normalize('NFC')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/** Band 1–4 за прототипом getBand. */
export function bandOf(d: number): 1 | 2 | 3 | 4 {
  const [b1, b2, b3] = P.bandUpperBounds;
  if (d < b1) return 1;
  if (d < b2) return 2;
  if (d < b3) return 3;
  return 4;
}

/** Вік — з року народження (єдине, що зберігаємо, ТЗ §3.1) і року серверного годинника. */
export function agePriorFor(birthYear: number | null, currentYear: number): number {
  if (birthYear == null) return P.defaultPrior;
  const age = currentYear - birthYear;
  for (const [max, prior] of P.agePriors) if (age <= max) return prior;
  return P.defaultPrior;
}

/**
 * Детермінований u01 ∈ [0, 1) від (seed, номер питання, мітка): FNV-1a 32 → mulberry32 (один крок).
 * Не криптографічний — лише відтворюваність replay (ТЗ §20.9: випадковість лише з persisted seed).
 */
export function assessmentU01(seed: string, index: number, label: string): number {
  let h = 0x811c9dc5;
  const s = `${seed}:${index}:${label}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  let t = (h + 0x6d2b79f5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Детермінований Фішер–Єйтс. */
function shuffled<T>(xs: readonly T[], seed: string, index: number, label: string): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(assessmentU01(seed, index, `${label}:${i}`) * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

function sortedPool(pool: readonly AssessmentPoolItem[]): AssessmentPoolItem[] {
  return [...pool].sort((x, y) => (x.learningItemId < y.learningItemId ? -1 : 1));
}

// ---------------------------------------------------------------- selection
function isWarmUp(s: AssessmentState): boolean {
  return s.correct < P.warmupCorrectTarget;
}

/** Прототип targetDifficulty. */
export function targetDifficulty(s: AssessmentState): number {
  if (isWarmUp(s)) {
    const progress = s.correct / P.warmupCorrectTarget;
    return clamp(
      s.agePrior + P.warmup.startOffset + progress * P.warmup.growth,
      P.targetRange[0],
      P.warmup.targetMax,
    );
  }
  const exploration = s.shown % P.exploration.every === 0 ? P.exploration.high : P.exploration.low;
  return clamp(s.ability + exploration, P.targetRange[0], P.targetRange[1]);
}

function nextExerciseType(s: AssessmentState): AssessmentExerciseType {
  if (s.literacyMode === 'pre_reader') return 'AUDIO-IMAGE';
  const last = s.history.slice(-P.maxSameExerciseInRow).map((h) => h.exerciseType);
  if (last.length === P.maxSameExerciseInRow && last.every((t) => t === last[0])) {
    return last[0] === 'EX-01' ? 'EX-02' : 'EX-01';
  }
  return assessmentU01(s.seed, s.shown + 1, 'exercise') < 0.5 ? 'EX-01' : 'EX-02';
}

function distractorsFor(
  item: AssessmentPoolItem,
  pool: readonly AssessmentPoolItem[],
  seed: string,
  index: number,
): AssessmentPoolItem[] {
  const { count, samePosMaxDelta, anyMaxDelta } = P.distractors;
  // v4.2: два правильні варіанти неможливі — ні того самого перекладу, ні тієї самої англійської форми.
  const clash = (x: AssessmentPoolItem) =>
    (item.englishKey != null && x.englishKey === item.englishKey) ||
    (item.ukrainianKey != null && x.ukrainianKey === item.ukrainianKey);
  const others = pool.filter(
    (x) =>
      x.learningItemId !== item.learningItemId &&
      !clash(x) &&
      (item.semanticGroup == null || x.semanticGroup !== item.semanticGroup),
  );
  let p = others.filter(
    (x) => x.pos === item.pos && Math.abs(x.difficulty - item.difficulty) <= samePosMaxDelta,
  );
  if (p.length < count)
    p = others.filter((x) => Math.abs(x.difficulty - item.difficulty) <= anyMaxDelta);
  if (p.length < count) p = others;
  if (p.length < count)
    p = pool.filter((x) => x.learningItemId !== item.learningItemId && !clash(x));
  // v4.2: усі 4 варіанти попарно різні — і з правильною відповіддю, і між собою (два «добрий» серед дистракторів).
  const picked: AssessmentPoolItem[] = [];
  const seenEn = new Set(item.englishKey != null ? [item.englishKey] : []);
  const seenUa = new Set(item.ukrainianKey != null ? [item.ukrainianKey] : []);
  // Якщо в найближчому шарі не вистачило різних — добираємо з ширших (той самий детермінований порядок).
  const tiers = [
    p,
    others,
    pool.filter((x) => x.learningItemId !== item.learningItemId && !clash(x)),
  ];
  for (const x of tiers.flatMap((t) => shuffled(t, seed, index, 'distractors'))) {
    if (picked.length === count) break;
    if (picked.includes(x)) continue;
    if (
      (x.englishKey != null && seenEn.has(x.englishKey)) ||
      (x.ukrainianKey != null && seenUa.has(x.ukrainianKey))
    )
      continue;
    picked.push(x);
    if (x.englishKey != null) seenEn.add(x.englishKey);
    if (x.ukrainianKey != null) seenUa.add(x.ukrainianKey);
  }
  return picked;
}

/** Прототип chooseItem; `null` — пул вичерпано. */
function chooseQuestion(
  s: AssessmentState,
  pool: readonly AssessmentPoolItem[],
): AssessmentQuestion | null {
  const asked = new Set(s.history.map((h) => h.learningItemId));
  if (s.current) asked.add(s.current.learningItemId);
  const warm = isWarmUp(s);
  const target = targetDifficulty(s);
  const fresh = pool.filter((x) => !asked.has(x.learningItemId));
  if (fresh.length === 0) return null;
  let candidates = fresh;
  if (warm) {
    const c = P.warmupCeiling;
    const ceiling = Math.min(c.max, Math.max(c.min, s.agePrior + c.priorOffset));
    const capped = fresh.filter((x) => x.difficulty <= ceiling);
    if (capped.length) candidates = capped;
  }
  // EC-ASMT-018: тематичний кластер не має підказувати — сусідні питання з різних груп, якщо є вибір.
  const prevGroup = s.history.at(-1)?.learningItemId
    ? pool.find((x) => x.learningItemId === s.history.at(-1)!.learningItemId)?.semanticGroup
    : null;
  if (prevGroup != null) {
    const mixed = candidates.filter((x) => x.semanticGroup !== prevGroup);
    if (mixed.length) candidates = mixed;
  }
  const ranked = [...candidates].sort(
    (a, b) =>
      Math.abs(a.difficulty - target) - Math.abs(b.difficulty - target) ||
      (a.learningItemId < b.learningItemId ? -1 : 1),
  );
  const top = ranked.slice(0, Math.min(P.candidateTopN, ranked.length));
  const index = s.shown + 1;
  const item = top[Math.floor(assessmentU01(s.seed, index, 'item') * top.length)]!;
  const options = shuffled(
    [item, ...distractorsFor(item, pool, s.seed, index)],
    s.seed,
    index,
    'options',
  );
  return {
    index,
    learningItemId: item.learningItemId,
    exerciseType: nextExerciseType(s),
    phase: warm ? 'warm_up' : 'adaptive',
    difficulty: item.difficulty,
    abilityBefore: round3(s.ability),
    optionIds: options.map((o) => o.learningItemId),
  };
}

function withNextQuestion(
  s: AssessmentState,
  pool: readonly AssessmentPoolItem[],
): AssessmentState {
  const q = chooseQuestion(s, pool);
  if (!q) return { ...s, current: null, stop: 'pool_exhausted' };
  return { ...s, current: q, shown: s.shown + 1 };
}

// ---------------------------------------------------------------- public API
export interface StartAssessmentInput {
  /** Persisted seed сесії (16 hex), генерує application з криптографічного джерела. */
  readonly seed: string;
  readonly literacyMode: LiteracyMode;
  readonly birthYear: number | null;
  /** Рік серверного годинника в profile_timezone. */
  readonly currentYear: number;
}

/** ТЗ §10.2 п. 2 + прототип resetAssessment: ability = age prior; перше питання вже обране. */
export function startAssessment(
  input: StartAssessmentInput,
  poolIn: readonly AssessmentPoolItem[],
): AssessmentState {
  const pool = sortedPool(poolIn);
  const agePrior = agePriorFor(input.birthYear, input.currentYear);
  const s: AssessmentState = {
    algorithmVersion: P.algorithmVersion,
    seed: input.seed,
    literacyMode: input.literacyMode,
    agePrior,
    ability: agePrior,
    correct: 0,
    wrong: 0,
    shown: 0,
    consecutiveCorrect: 0,
    history: [],
    current: null,
    stop: null,
  };
  return withNextQuestion(s, pool);
}

export type AnswerAssessmentResult =
  | { readonly ok: true; readonly state: AssessmentState; readonly correct: boolean }
  | { readonly ok: false; readonly error: 'not_active' | 'invalid_option' };

/** Прототип answer + updateAbility + умови зупинки (ТЗ §10.2 п. 5–6). */
export function answerAssessment(
  s: AssessmentState,
  poolIn: readonly AssessmentPoolItem[],
  answer: AssessmentAnswer,
): AnswerAssessmentResult {
  const q = s.current;
  if (!q || s.stop) return { ok: false, error: 'not_active' };
  if (answer.kind === 'select' && !q.optionIds.includes(answer.learningItemId)) {
    return { ok: false, error: 'invalid_option' };
  }
  const timeout = answer.kind === 'timeout';
  // ТЗ §9.11: таймаут = одна з трьох помилок.
  const correct = !timeout && answer.learningItemId === q.learningItemId;
  const expected = 1 / (1 + Math.exp(-P.logisticSlope * (s.ability - q.difficulty)));
  const ability = clamp(
    s.ability + P.learningRate[q.phase] * ((correct ? 1 : 0) - expected),
    P.abilityRange[0],
    P.abilityRange[1],
  );
  const record: AssessmentAnswerRecord = {
    index: q.index,
    learningItemId: q.learningItemId,
    exerciseType: q.exerciseType,
    phase: q.phase,
    difficulty: q.difficulty,
    correct,
    timeout,
    abilityBefore: q.abilityBefore,
    abilityAfter: round3(ability),
  };
  const next: AssessmentState = {
    ...s,
    ability,
    correct: s.correct + (correct ? 1 : 0),
    wrong: s.wrong + (correct ? 0 : 1),
    consecutiveCorrect: correct ? s.consecutiveCorrect + 1 : 0,
    history: [...s.history, record],
    current: null,
  };
  const u = P.upperBoundStop;
  let stop: AssessmentStopReason | null = null;
  if (next.wrong >= P.maxErrors) stop = 'max_errors';
  else if (next.shown >= P.hardCap) stop = 'hard_cap';
  else if (next.correct >= u.minCorrect && next.ability >= u.minAbility && next.shown >= u.minShown)
    stop = 'upper_bound';
  if (stop) return { ok: true, state: { ...next, stop }, correct };
  return { ok: true, state: withNextQuestion(next, sortedPool(poolIn)), correct };
}

export interface AssessmentResult {
  /** Цілий band 1–4 для `learning_contexts.placement_difficulty` (ТЗ §10.2 п. 7). */
  readonly placementDifficulty: 1 | 2 | 3 | 4;
  readonly comfortable: number;
  readonly upper: number;
  readonly recommended: number;
  /** ТЗ §10.2 п. 8: лише фактично правильні item; неперевірені не інферуються (EC-ASMT-016). */
  readonly committedItemIds: readonly string[];
}

/** Прототип comfortableDifficulty + internalResult. */
export function assessmentResult(s: AssessmentState): AssessmentResult {
  const good = s.history.filter((h) => h.correct);
  const recent = good.slice(-P.comfortableWindow);
  const comfortable = recent.length
    ? recent.reduce((a, h) => a + h.difficulty, 0) / recent.length
    : s.agePrior;
  const upper = s.history.length ? Math.max(...s.history.map((h) => h.difficulty)) : s.agePrior;
  const recommended = clamp(Math.min(comfortable, upper - P.upperMargin), 1, 4);
  return {
    placementDifficulty: bandOf(recommended),
    comfortable: round3(comfortable),
    upper: round3(upper),
    recommended: round3(recommended),
    committedItemIds: good.map((h) => h.learningItemId),
  };
}

/**
 * Колонки `assessment_sessions` (Arch v1.4 App E) з безперервного стану: current_difficulty — band поточної
 * ability; confirmed_difficulty — 0 до завершення, після — placement (ERRATA E-15).
 */
export function assessmentColumns(s: AssessmentState): {
  currentDifficulty: number;
  confirmedDifficulty: number;
  consecutiveCorrect: number;
  totalErrors: number;
  shownCount: number;
} {
  return {
    currentDifficulty: bandOf(s.ability),
    confirmedDifficulty: s.stop ? assessmentResult(s).placementDifficulty : 0,
    consecutiveCorrect: s.consecutiveCorrect,
    totalErrors: s.wrong,
    shownCount: s.shown,
  };
}
