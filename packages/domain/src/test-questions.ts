/**
 * Формальні питання TEST для Stage 1 single-word — ТЗ v1.2 §9.4–9.6, §9.10, §6.8, §20.11; ADR-0011.
 *
 * Канали (§9.5): A EN→UA, B UA→EN, C IMAGE/AUDIO. Для першого GREEN потрібні всі три.
 * Вправа для каналу залежить від literacy mode (§9.5, §7.6):
 *  - independent_reader: A EX-02 (EN → 4 UA), B EX-06 (UA → EN input, productive recall), C EX-03 (IMAGE → 4 EN);
 *  - emerging_reader:    A EX-02, B EX-01 (UA → 4 EN, «selection до готовності до повного typing»), C EX-03;
 *  - pre_reader (без читання, mastery_scope = oral): A AUDIO-IMAGE (англійське аудіо → 4 картинки),
 *    B UA-AUDIO-EN-AUDIO (українське аудіо → 4 англійські аудіо), C IMAGE-EN-AUDIO (картинка → 4 англійські аудіо).
 * Якщо в слова немає піктограми, канал C для читачів — AUDIO-UA (англійське аудіо → 4 UA) (§9.6: для абстрактних —
 * AUDIO/інший валідний формат).
 *
 * Чистий модуль: варіанти — детерміновано від seed (question_token), таймер — від явних входів.
 */
import type { LiteracyMode } from './vocabulary-queue';

export const TEST_CHANNELS = ['EN_TO_UA', 'UA_TO_EN', 'IMAGE_OR_AUDIO'] as const;
export type TestChannel = (typeof TEST_CHANNELS)[number];

export type TestExercise =
  | 'EX-01'
  | 'EX-02'
  | 'EX-03'
  | 'EX-06'
  | 'AUDIO-UA'
  | 'AUDIO-IMAGE'
  | 'UA-AUDIO-EN-AUDIO'
  | 'IMAGE-EN-AUDIO'
  /** D-39 «Склади з букв» (канал B): українське слово → англійське з плиток (букви слова + 2 зайві). */
  | 'LETTERS'
  /** D-39 «Правильне написання» (канал B): українське слово → 1 правильне + 3 англійські з типовими помилками. */
  | 'SPELLING';

/** Чим відповідає учень: вибір одного з 4 варіантів, введення тексту (EX-06) або плитки букв (LETTERS). */
export type TestInputKind = 'choice' | 'typed' | 'letters';

export const TEST_QUESTIONS_V1 = {
  version: 'test-questions-v1',
  optionsCount: 4,
} as const;

/** Item, з якого будується питання (опубліковані дані, зафіксовані на час циклу). */
export interface TestItem {
  readonly learningItemId: string;
  readonly english: string;
  readonly ukrainian: string;
  readonly difficultyLevel: number;
  readonly semanticGroup: string | null;
  readonly imageUrl: string | null;
  readonly audioEnUrl: string | null;
  readonly audioUkUrl: string | null;
  /** accepted_answers (lang en / uk) + accepted_spelling_variants (§6.8: синонімів не вигадуємо). */
  readonly acceptedEn: readonly string[];
  readonly acceptedUk: readonly string[];
}

export function exerciseFor(
  channel: TestChannel,
  mode: LiteracyMode,
  item: Pick<TestItem, 'imageUrl' | 'audioEnUrl'>,
): TestExercise | null {
  if (mode === 'pre_reader') {
    if (!item.audioEnUrl) return null;
    if (channel === 'EN_TO_UA') return item.imageUrl ? 'AUDIO-IMAGE' : null;
    if (channel === 'UA_TO_EN') return 'UA-AUDIO-EN-AUDIO';
    return item.imageUrl ? 'IMAGE-EN-AUDIO' : null;
  }
  if (channel === 'EN_TO_UA') return 'EX-02';
  if (channel === 'UA_TO_EN') return mode === 'independent_reader' ? 'EX-06' : 'EX-01';
  if (item.imageUrl) return 'EX-03';
  return item.audioEnUrl ? 'AUDIO-UA' : null;
}

export const inputKindOf = (e: TestExercise): TestInputKind =>
  e === 'EX-06' ? 'typed' : e === 'LETTERS' ? 'letters' : 'choice';

/** Слово можна скласти з плиток / показати з помилками: лише латинські букви, 3–12 символів. */
const spellable = (w: string) => /^[a-z]{3,12}$/.test(w.toLowerCase());

export interface QuestionOptions {
  /** Словник справжніх англійських слів (ENABLE на сервері, D-26) — дистрактор не може бути справжнім словом. */
  readonly isWord: (w: string) => boolean;
  /** PRACTICE для стійкого слова independent-читача: дозволено повний друк (D-39 п. 3). */
  readonly allowTyping?: boolean;
}

/**
 * Вправа конкретного питання — D-39 «Перевірка 2.0» (власник 19.11, 24.11): формати чергуються детерміновано від
 * `question_token`, щоб перевірка не була одноманітною й менше вимагала друку.
 *  - A (EN → UA): «Вибери переклад» (EX-02) або «Послухай і обери переклад» (AUDIO-UA), якщо є озвучка.
 *  - B (UA → EN) для читачів: «Склади з букв» (LETTERS), «Правильне написання» (SPELLING), «Обери англійське
 *    слово» (EX-01); повний друк (EX-06) — лише коли `allowTyping` (PRACTICE, стійке слово).
 *  - C — як `exerciseFor` (картинка або аудіо).
 * pre_reader — без змін (усні вправи). Повертає null, якщо канал неможливий (як `exerciseFor`).
 */
export function exerciseForQuestion(
  channel: TestChannel,
  mode: LiteracyMode,
  item: Pick<TestItem, 'imageUrl' | 'audioEnUrl' | 'english'>,
  token: string,
  opts: QuestionOptions,
): TestExercise | null {
  const base = exerciseFor(channel, mode, item);
  if (base === null || mode === 'pre_reader') return base;
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(u01(token, 'format') * xs.length)]!;
  if (channel === 'EN_TO_UA') return item.audioEnUrl ? pick(['EX-02', 'AUDIO-UA'] as const) : base;
  if (channel === 'UA_TO_EN') {
    const c: TestExercise[] = [];
    if (spellable(item.english)) {
      c.push('LETTERS');
      if (misspellings(item.english, token, opts.isWord).length === 3) c.push('SPELLING');
    }
    if (c.length === 0 || mode === 'emerging_reader') c.push('EX-01');
    if (opts.allowTyping && mode === 'independent_reader') c.push('EX-06');
    return pick(c);
  }
  return base;
}

/** Чи можна перевірити item усіма трьома каналами в цьому режимі (інакше CONTENT_NOT_TESTABLE). */
export function testableIn(mode: LiteracyMode, item: TestItem): boolean {
  return TEST_CHANNELS.every((c) => exerciseFor(c, mode, item) !== null);
}

// ---------------------------------------------------------------- deterministic options
function u01(seed: string, label: string): number {
  let h = 0x811c9dc5;
  const s = `${seed}:${label}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  let t = (h + 0x6d2b79f5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function shuffle<T>(xs: readonly T[], seed: string, label: string): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(u01(seed, `${label}:${i}`) * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** Нормалізація §6.8: NFC, trim, один пробіл, case-folding, прямий апостроф. */
export function normalizeTyped(s: string): string {
  return s
    .normalize('NFC')
    .replace(/[‘’ʼ`´]/g, "'")
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase('en');
}

/**
 * Чи має український переклад слова ще одне англійське слово в базі (велосипед — bike / bicycle, місяць — moon /
 * month). Тоді повний друк (EX-06) нечесний: учень пише правильне слово, а зараховано може бути лише інше. Синоніми
 * не додаємо до прийнятих відповідей (ТЗ §6.8), а даємо вправу, де потрібне слово видно з букв чи варіантів.
 */
export function ambiguousTranslation(
  target: Pick<TestItem, 'learningItemId' | 'ukrainian' | 'english'>,
  pool: readonly Pick<TestItem, 'learningItemId' | 'ukrainian' | 'acceptedUk' | 'english'>[],
): boolean {
  const plain = (s: string) => normalizeTyped(s.replace(/\u0301/g, ''));
  const prompt = plain(target.ukrainian);
  return pool.some(
    (x) =>
      x.learningItemId !== target.learningItemId &&
      normalizeTyped(x.english) !== normalizeTyped(target.english) &&
      [x.ukrainian, ...x.acceptedUk].some((u) => plain(u) === prompt),
  );
}

// ---------------------------------------------------------------- D-39: плитки букв і слова з помилками
const VOWELS = 'aeiou';
const PHONETIC: readonly (readonly [string, string])[] = [
  ['ph', 'f'],
  ['ck', 'k'],
  ['c', 'k'],
  ['k', 'c'],
  ['ee', 'ea'],
  ['ea', 'ee'],
  ['oo', 'u'],
  ['y', 'i'],
  ['i', 'y'],
  ['s', 'c'],
  ['ou', 'ow'],
  ['ow', 'ou'],
  ['wh', 'w'],
  ['tion', 'shun'],
];

/** Усі кандидати-помилки слова за правилами D-39 (подвоєння, перестановка, голосна, фонетика, німа буква). */
function misspellingCandidates(w: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < w.length; i++) {
    // подвоєння / втрата подвоєння
    if (w[i] === w[i + 1]) out.push(w.slice(0, i) + w.slice(i + 1));
    else if (!VOWELS.includes(w[i]!) && i > 0) out.push(w.slice(0, i + 1) + w[i] + w.slice(i + 1));
    // перестановка сусідніх букв (не першої — слово лишається впізнаваним)
    if (i > 0 && i < w.length - 1 && w[i] !== w[i + 1])
      out.push(w.slice(0, i) + w[i + 1] + w[i] + w.slice(i + 2));
    // заміна голосної
    if (VOWELS.includes(w[i]!))
      for (const v of VOWELS) if (v !== w[i]) out.push(w.slice(0, i) + v + w.slice(i + 1));
  }
  for (const [a, b] of PHONETIC) {
    const j = w.indexOf(a);
    if (j >= 0) out.push(w.slice(0, j) + b + w.slice(j + a.length));
  }
  // німа буква
  if (w.startsWith('kn') || w.startsWith('wr')) out.push(w.slice(1));
  if (w.endsWith('e') && w.length > 3) out.push(w.slice(0, -1));
  return out;
}

/**
 * Регістр помилок — як у правильної форми («Monday» → «Munday», «JPEG» → «JPAG»): інакше велика літера видавала б
 * відповідь. null — інший регістр («iPhone»), який для помилки не відтворити.
 */
function caseLike(word: string): ((w: string) => string) | null {
  const lower = word.toLowerCase();
  if (word === lower) return (w) => w;
  if (word === word.toUpperCase()) return (w) => w.toUpperCase();
  const capitalized = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);
  return word === capitalized(lower) ? capitalized : null;
}

/**
 * 3 англійські форми з типовими помилками (D-39 «Правильне написання», спільне правило з Platform Jump D-35):
 * не справжні слова (`isWord`), різні між собою, довжина ±1 від правильного, різні типи помилок, якщо можна.
 * Детерміновано від seed; регістр — як у слова (caseLike). Менше 3 — формат для слова не видається.
 */
export function misspellings(word: string, seed: string, isWord: (w: string) => boolean): string[] {
  const w = word.toLowerCase();
  const withCase = caseLike(word);
  if (!spellable(w) || !withCase) return [];
  const uniq = [...new Set(misspellingCandidates(w))].filter(
    (x) => x !== w && Math.abs(x.length - w.length) <= 1 && x.length >= 2 && !isWord(x),
  );
  return shuffle(uniq.sort(), seed, 'misspell').slice(0, 3).map(withCase);
}

/** Плитки «Склади з букв» (D-39): букви слова + 2 зайві, детерміновано перемішані. */
export function letterTiles(word: string, seed: string): string[] {
  const w = word.toLowerCase();
  const extraPool = 'abcdefghiklmnoprstuwy'.split('').filter((c) => !w.includes(c));
  const extra = shuffle(extraPool, seed, 'extra').slice(0, 2);
  return shuffle([...w.split(''), ...extra], seed, 'tiles');
}

/** Детермінований id варіанта-помилки (UUID-форма; правильний варіант — сам learning_item_id). */
export function misspellingOptionId(seed: string, text: string): string {
  const hex = (label: string) => {
    let h = 0x811c9dc5;
    const s = `${seed}:${text}:${label}`;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
    return h.toString(16).padStart(8, '0');
  };
  const a = hex('a'),
    b = hex('b'),
    c = hex('c'),
    d = hex('d');
  return `${a}-${b.slice(0, 4)}-8${b.slice(5, 8)}-a${c.slice(1, 4)}-${c.slice(4, 8)}${d}`;
}

/**
 * 3 дистрактори для питання: з інших семантичних груп (картинки й значення не близькі), без збігу показаного тексту
 * чи прийнятих відповідей з правильним; спершу того ж рівня складності, потім будь-які. Для вправ із
 * картинками/аудіо — лише item, де є відповідне медіа.
 */
export function chooseDistractors(
  target: TestItem,
  pool: readonly TestItem[],
  exercise: TestExercise,
  seed: string,
): TestItem[] {
  const needImage = exercise === 'AUDIO-IMAGE';
  const needAudio = exercise === 'UA-AUDIO-EN-AUDIO' || exercise === 'IMAGE-EN-AUDIO';
  const tUk = new Set([target.ukrainian, ...target.acceptedUk].map(normalizeTyped));
  const tEn = new Set([target.english, ...target.acceptedEn].map(normalizeTyped));
  const base = [...pool]
    .sort((a, b) => (a.learningItemId < b.learningItemId ? -1 : 1))
    .filter(
      (x) =>
        x.learningItemId !== target.learningItemId &&
        (!needImage || x.imageUrl) &&
        (!needAudio || x.audioEnUrl) &&
        !tUk.has(normalizeTyped(x.ukrainian)) &&
        !tEn.has(normalizeTyped(x.english)),
    );
  const otherGroup = base.filter(
    (x) => target.semanticGroup == null || x.semanticGroup !== target.semanticGroup,
  );
  const sameLevel = otherGroup.filter((x) => x.difficultyLevel === target.difficultyLevel);
  const n = TEST_QUESTIONS_V1.optionsCount - 1;
  const tiers = [sameLevel, otherGroup, base];
  const picked: TestItem[] = [];
  for (const tier of tiers) {
    for (const x of shuffle(tier, seed, 'distractors')) {
      if (picked.length === n) break;
      if (!picked.includes(x)) picked.push(x);
    }
  }
  return picked;
}

/** Порядок варіантів (правильний серед них) — детерміновано від seed. */
export function optionOrder(
  target: TestItem,
  distractors: readonly TestItem[],
  seed: string,
): TestItem[] {
  return shuffle([target, ...distractors], seed, 'options');
}

// ---------------------------------------------------------------- evaluation
export type TestCorrectness = 'correct' | 'incorrect' | 'timeout';

export type TestAnswer =
  | { readonly kind: 'choice'; readonly selectedItemId: string }
  | { readonly kind: 'typed'; readonly text: string }
  | { readonly kind: 'timeout' };

/**
 * Перевірка на сервері. Вибір: правильний, лише якщо обрано сам item (дистрактори на результат не впливають).
 * Typed (EX-06): після нормалізації §6.8 — точний збіг з англійською формою, accepted_answers (en) чи
 * accepted_spelling_variants; typo не дає PASS у TEST (§6.8). Пізня відповідь = timeout (§9.10).
 */
export function evaluateTestAnswer(
  target: TestItem,
  exercise: TestExercise,
  answer: TestAnswer,
  late: boolean,
): { correctness: TestCorrectness; normalized: string | null } {
  if (answer.kind === 'timeout' || late) return { correctness: 'timeout', normalized: null };
  if (inputKindOf(exercise) !== 'choice') {
    if (answer.kind !== 'typed') return { correctness: 'incorrect', normalized: null };
    const n = normalizeTyped(answer.text);
    const ok = [target.english, ...target.acceptedEn].some((a) => normalizeTyped(a) === n);
    return { correctness: ok ? 'correct' : 'incorrect', normalized: n };
  }
  if (answer.kind !== 'choice') return { correctness: 'incorrect', normalized: null };
  return {
    correctness: answer.selectedItemId === target.learningItemId ? 'correct' : 'incorrect',
    normalized: answer.selectedItemId,
  };
}

// ---------------------------------------------------------------- adaptive timer (§9.10)
export type TimerMode = 'adaptive' | 'extended_x2' | 'untimed';

/** ТЗ §9.6: базовий час і межі; для oral-вправ — ADR-0011 §3 (за аналогією з EX-03 та EX-05). */
export const TEST_TIMER_V1 = {
  version: 'test-timer-v1',
  table: {
    'EX-01': { base: 10_000, min: 6_000, max: 16_000 },
    'EX-02': { base: 8_000, min: 5_000, max: 14_000 },
    'EX-03': { base: 8_000, min: 5_000, max: 14_000 },
    'EX-06': { base: 15_000, min: 8_000, max: 25_000 },
    'AUDIO-UA': { base: 8_000, min: 5_000, max: 14_000 },
    'AUDIO-IMAGE': { base: 8_000, min: 5_000, max: 14_000 },
    // Учень має прослухати 4 англійські варіанти: як EX-05 (аудіо + дія).
    'UA-AUDIO-EN-AUDIO': { base: 18_000, min: 10_000, max: 30_000 },
    'IMAGE-EN-AUDIO': { base: 18_000, min: 10_000, max: 30_000 },
    // D-39 п. 4: у «Склади з букв» смужки таймера немає (ліміт null); рядок — лише для повноти таблиці.
    LETTERS: { base: 30_000, min: 15_000, max: 45_000 },
    SPELLING: { base: 10_000, min: 6_000, max: 16_000 },
  } satisfies Record<TestExercise, { base: number; min: number; max: number }>,
  /** Вік ≤ межі → коефіцієнт (§9.10). Невідомий вік → 1.00. */
  age: [
    [7, 1.3],
    [10, 1.2],
    [13, 1.1],
  ] as readonly (readonly [number, number])[],
  difficulty: { 1: 0.9, 2: 1.0, 3: 1.1, 4: 1.2 } as Record<number, number>,
  /** «Приблизно останні 10» відповідей цього типу; адаптація лише від 5 відповідей. */
  window: 10,
  minWindow: 5,
  /** ≥95 %: «швидкі» — медіана часу < 60 % ліміту, «дуже швидкі» — < 40 %. */
  fastShare: 0.6,
  veryFastShare: 0.4,
  /** Мережевий запас для перевірки «пізньої» відповіді на сервері. */
  lateGraceMs: 1_500,
} as const;

export interface RecentAnswer {
  readonly correct: boolean;
  readonly responseTimeMs: number | null;
  readonly timeLimitMs: number | null;
}

function adaptation(recent: readonly RecentAnswer[]): number {
  const w = recent.slice(-TEST_TIMER_V1.window);
  if (w.length < TEST_TIMER_V1.minWindow) return 1;
  const acc = w.filter((r) => r.correct).length / w.length;
  if (acc < 0.7) return 1.1;
  if (acc < 0.8) return 1.05;
  if (acc < 0.95) return 1;
  const shares = w
    .filter((r) => r.correct && r.responseTimeMs != null && r.timeLimitMs)
    .map((r) => r.responseTimeMs! / r.timeLimitMs!)
    .sort((a, b) => a - b);
  if (shares.length === 0) return 1;
  const median = shares[Math.floor(shares.length / 2)]!;
  if (median < TEST_TIMER_V1.veryFastShare) return 0.9;
  if (median < TEST_TIMER_V1.fastShare) return 0.95;
  return 1;
}

/**
 * Ліміт часу (мс) або `null` для untimed. ТЗ §9.10: базовий × вік × складність × адаптація, у межах min/max;
 * extended_x2 — подвоєний ліміт.
 */
export function timeLimitMs(input: {
  exercise: TestExercise;
  mode: TimerMode;
  age: number | null;
  difficultyLevel: number;
  recent: readonly RecentAnswer[];
}): number | null {
  // D-39 п. 4: «Склади з букв» — без видимого таймера, пізня відповідь не є помилкою.
  if (input.mode === 'untimed' || input.exercise === 'LETTERS') return null;
  const t = TEST_TIMER_V1.table[input.exercise];
  let age = 1;
  if (input.age != null)
    for (const [max, k] of TEST_TIMER_V1.age)
      if (input.age <= max) {
        age = k;
        break;
      }
  const diff = TEST_TIMER_V1.difficulty[input.difficultyLevel] ?? 1;
  const raw = t.base * age * diff * adaptation(input.recent);
  const limit = Math.round(Math.min(t.max, Math.max(t.min, raw)));
  return input.mode === 'extended_x2' ? limit * 2 : limit;
}

/**
 * Порядок питань кількох циклів — D-39 п. 2: слова й канали перемішані (детерміновано від seed), те саме слово й
 * та сама вправа двічі поспіль не йдуть, якщо можна обрати інакше (§9.4: перевірки одного item не поспіль).
 */
export function interleave<
  T extends { readonly channel: TestChannel; readonly itemId: string; readonly exercise: string },
>(perItem: readonly (readonly T[])[], seed = 'session'): T[] {
  const rest = shuffle(perItem.flat(), seed, 'mix');
  const out: T[] = [];
  const left = (id: string) => rest.filter((q) => q.itemId === id).length;
  while (rest.length) {
    const prev = out[out.length - 1];
    const ok = (q: T, strict: boolean) =>
      !prev || (q.itemId !== prev.itemId && (!strict || q.exercise !== prev.exercise));
    // Спершу слово, якого лишилось найбільше (інакше в кінці лишаться питання одного слова поспіль).
    const best = (strict: boolean) => {
      let bi = -1;
      for (let i = 0; i < rest.length; i++)
        if (ok(rest[i]!, strict) && (bi < 0 || left(rest[i]!.itemId) > left(rest[bi]!.itemId)))
          bi = i;
      return bi;
    };
    let i = best(true);
    if (i < 0) i = best(false);
    if (i < 0) i = 0;
    out.push(rest.splice(i, 1)[0]!);
  }
  return out;
}
