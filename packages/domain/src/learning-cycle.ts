/**
 * Цикл навчання v2 — D-41, ADR-0015. Уточнення власника 26.11 21:00: «коли я клікаю «Вивчити слова», мені має
 * показувати карточки словами і видавати не всі підряд ігри, а рандомно … певну кількість ігор. … я можу вивчити 10
 * слів, і тоді перевірка. Якщо я не проходжу перевірку, то значить я не вивчив ці слова. І мені знову дають ігри в
 * рандомному порядку, не ті самі, для того, щоб вчити ці слова.»
 *
 *   блок 5 слів → картки → 1 випадкова гра → блок 5 слів → картки → 1 випадкова гра → перевірка
 *   (10 нових + вивчені; з D-57 — ≤ 21 питання, вивчених не більше, ніж нових) → вгадано → листок; не вгадано → слово знову LEARNING → блок повторення (картки + гра, у яку
 *   з цими словами ще не грали) → перевірка → наступні 10 слів.
 *
 * Перша редакція — власник 26.11.2026 14:36 («на 5 слів рандомно 1 гра … перевірятися мають 20 слів. якщо учень
 * незнає ще 20 слів то всі що знає»; вибір у чаті: «Два блоки по 5 = 10 на день», «1 питання на слово»).
 *
 * Відступи від ТЗ v1.2 (ERRATA E-21): §8.5 (≥ 6 експозицій у ≥ 2 іграх) → одна гра на блок; §9.4 (три канали A/B/C
 * для першого GREEN) → одне питання каналом, обраним випадково з доступних; §20.8 — порядок дій (nextActivityV2).
 * §9.7 (провал → цільове LEARN) — як у ТЗ: блок повторення з іншою грою. Чисті функції, без runtime.
 *
 * Перегляд 27.11 (D-45, D-46, ERRATA E-23; власник 27.11 01:56 + вибір у чаті): перше GREEN нового слова — два питання
 * різних типів в одній перевірці (EN→UA і UA→EN), обидва правильні (`checkChannels`); листок — лише після перевірки
 * (READY_FOR_TEST листка не дає); денної стелі немає (D-44), але прострочені повторення — перед новим десятком слів.
 *
 * Перегляд 02.12 (D-52, ERRATA E-27; власник 02.12 08:17): «Обов'язкова десятка — раз на день … якщо ≥ 7, завтрашня
 * обов'язкова десятка відкриється завтра. Сьогодні ще можна за бажанням вчити додаткові десятки. 1-3 слова йдуть далі
 * на вивчення але в якісь наступній 10, якщо менше 7 слів то повторне вивчення, не пускати далі». Тож після перевірки
 * десятка зарахована, коли невгаданих ≤ 3 (`CARRY_V1`): вони не блокують нові слова й ідуть у наступний блок;
 * невгаданих > 3 — блок повторення й повторна перевірка, як у D-41, доки їх не стане ≤ 3.
 */
import {
  type SchedulerInput,
  type NextAction,
  computeBacklog,
  plusFiveGate,
  SCHEDULER_V1,
} from './session-scheduler';
import type { Instant, WordState } from './word-state';

/**
 * D-41: перевірка — після 10 нових слів (2 блоки по 5), розмір — 20 слів (нові + вивчені); менше, якщо стільки слів
 * учень ще не має.
 */
export const CHECK_V1 = { version: 'check-v3-short30', size: 20, newWords: 10 } as const;

/**
 * D-57 (власник 02.12.2026 19:20: «потрібно спростити на 30% перевірку, вона занадто довга на 5 слів виглядає просто
 * безкінечною»). Було: нове слово — 2 питання (D-46), решту до 20 слів займали вивчені (по 1 питанню) — 10 нових →
 * 30 питань, 5 нових → 25. Стало (−30 %):
 *  - питань не більше `maxQuestions` = 21 (30 × 0,7): 10 нових → 20 + 1 вивчене;
 *  - вивчених не більше, ніж нових слів: 5 нових → 10 + 5 = 15 питань (було 25), 3 → 9;
 *  - перевірка лише з вивчених (нових немає) — `reviewOnlySize` = 14 слів (20 × 0,7).
 * Нові слова не скорочуються: кожне READY_FOR_TEST має пройти перевірку, щоб отримати листок (D-45, D-46).
 */
export const CHECK_SHORT_V1 = {
  version: 'check-short-v1-30pct',
  maxQuestions: 21,
  questionsPerNew: 2,
  reviewOnlySize: 14,
} as const;

/** D-57: скільки вивчених слів додати до перевірки з `newCount` новими. */
export function checkReviewSlots(newCount: number): number {
  if (newCount === 0) return CHECK_SHORT_V1.reviewOnlySize;
  const left = CHECK_SHORT_V1.maxQuestions - CHECK_SHORT_V1.questionsPerNew * newCount;
  return Math.max(0, Math.min(newCount, left));
}

/**
 * D-52 / ERRATA E-27 (власник 02.12): десятка зарахована, коли після перевірки вивчено ≥ 7 з 10 — тобто невгаданих
 * (LEARNING поза відкритим блоком) не більше `maxCarry`. Такі слова переходять у наступний блок нових слів (спершу
 * вони, решта — нові); більше `maxCarry` — блок повторення (D-41, ТЗ §9.7).
 */
export const CARRY_V1 = {
  version: 'carry-v1-7of10',
  passMin: 7,
  maxCarry: CHECK_V1.newWords - 7,
} as const;

/**
 * D-52 (власник 02.12 09:08): «якщо після гри гравець не обрав 5 слів які вивчав гра рахується як не закінчена і не
 * зараховується, якщо гравець зайшов з іншого пристрою то вивчення слів починається з початку». Гру блоку зараховано,
 * лише коли в «Які слова ти вчив?» вибрано всі слова блоку й жодного зайвого. Тільки тоді слова блоку, які гра
 * показала (qualified), стають READY_FOR_TEST (замість «після першого показу» — ERRATA E-27 до E-21).
 */
export const RECALL_V1 = { version: 'recall-v1-all-block-words' } as const;

export function blockRecallResult(
  selected: readonly string[],
  blockItemIds: readonly string[],
): { passed: boolean; correct: number; need: number } {
  const targets = new Set(blockItemIds);
  const picked = new Set(selected);
  const correct = [...picked].filter((id) => targets.has(id)).length;
  const need = targets.size;
  return { passed: need > 0 && correct === need && picked.size === need, correct, need };
}

/**
 * D-54 / ERRATA E-28 (власник 02.12.2026 13:15: «Забуті слова мають повертатися до невивчених»): слово, що «впало» в
 * повторенні (ТЗ §20.4 yellow → fallen; листок опадає, fall_count + 1), одразу стає LEARNING — невивченим — і проходить
 * звичайний цикл D-52: картки → гра → вибір слів → перевірка з двома питаннями різних типів (D-46; це й «2 різні канали»
 * відновлення ТЗ §20.11). Замість RELEARNING / READY_FOR_RETEST (екрана relearning немає, N-40 п. 4). Так само слова,
 * що вже лежать у FALLEN / RELEARNING / READY_FOR_RETEST.
 */
export const FORGOTTEN_V1 = { version: 'forgotten-to-learning-v1' } as const;

const FORGOTTEN_STATES: ReadonlySet<string> = new Set(['fallen', 'relearning', 'ready_for_retest']);

/** D-54: стан, у якому слово зберігається й планується: забуте → `learning`, решта без змін. */
export function forgottenToLearning<S extends string>(state: S): S | 'learning' {
  return FORGOTTEN_STATES.has(state) ? 'learning' : state;
}

/** D-52: чи можна відкласти невгадані слова до наступної десятки (≤ `CARRY_V1.maxCarry`) замість повторення. */
export function canCarryMissed(missedCount: number): boolean {
  return missedCount <= CARRY_V1.maxCarry;
}

/** FNV-1a → [0, 1): детермінований вибір від persisted seed (ТЗ §20.9; без Math.random). */
export function seededU01(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 0x01000193) >>> 0;
  let t = (h + 0x6d2b79f5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/**
 * D-41 «1 питання на слово»: канал першої перевірки слова — один, випадковий (від id циклу) серед каналів, доступних
 * для literacy mode і медіа слова. Так перевірки чергують EN→UA, UA→EN і картинку/звук між словами.
 */
export function checkChannel<C extends string>(available: readonly C[], seed: string): C {
  if (available.length === 0) throw new Error('checkChannel: no available channel');
  return available[Math.floor(seededU01(`check-channel:${seed}`) * available.length)]!;
}

/**
 * D-46 «2 питання різних типів» (власник 27.11, ERRATA E-23 до ТЗ §9.4 і E-21): канали першої перевірки нового слова.
 * Пріоритет — пара `prefer` (EN→UA + UA→EN: переклад і написання/букви). Якщо одного з них немає для literacy mode
 * чи медіа слова — два різні доступні канали (вибір від seed). Лише один доступний канал — лише він.
 */
export const CHECK_CHANNELS_V2 = { version: 'check-channels-v2-two-types', count: 2 } as const;

export function checkChannels<C extends string>(
  available: readonly C[],
  seed: string,
  prefer: readonly [C, C],
): C[] {
  if (available.length === 0) throw new Error('checkChannels: no available channel');
  const uniq = [...new Set(available)];
  if (uniq.includes(prefer[0]) && uniq.includes(prefer[1])) return [prefer[0], prefer[1]];
  if (uniq.length <= CHECK_CHANNELS_V2.count) return uniq;
  const first = checkChannel(uniq, seed);
  const rest = uniq.filter((c) => c !== first);
  return [first, checkChannel(rest, `${seed}:2`)];
}

/** Слово, яке вже має листок (або мало його): кандидат на «старі слова» перевірки. */
export interface CheckLearnedWord {
  readonly learningItemId: string;
  readonly state: WordState;
  readonly dueAt: Instant | null;
  /** Чи можна перевіряти зараз (SUSPECT — після ≥ 2 інших item, ТЗ §9.8; YELLOW — коли настав due_at). */
  readonly actionable: boolean;
}

export interface CheckPlan {
  readonly version: string;
  /** Нові слова (READY_FOR_TEST): одне питання → GREEN + листок або чекає наступної перевірки. */
  readonly newItemIds: readonly string[];
  /** Вивчені слова (PRACTICE): одне питання; помилка знижує листок за ТЗ §9.8. */
  readonly reviewItemIds: readonly string[];
}

/**
 * План перевірки (D-41; розмір — D-57): спершу всі нові слова (найдавніші першими, ≤ size), далі вивчені — стільки,
 * скільки дає `checkReviewSlots` (не більше нових слів і разом ≤ 21 питання; лише вивчені — 14):
 *   1) SUSPECT / YELLOW, які вже можна перевіряти (ТЗ §20.8 крок 3);
 *   2) GREEN, у яких настав due_at, — найдавніші першими (§20.8 крок 4, FSRS);
 *   3) інші GREEN — у випадковому порядку від seed (D-41: «мають попадатися ще старі»; рання FSRS-review).
 * FALLEN / RELEARNING не беруться: екрана relearning немає (N-40 п. 4).
 */
export function planCheck(input: {
  readonly readyItemIds: readonly string[];
  readonly learned: readonly CheckLearnedWord[];
  readonly now: Instant;
  readonly seed: string;
  readonly size?: number;
}): CheckPlan {
  const size = input.size ?? CHECK_V1.size;
  const newItemIds = input.readyItemIds.slice(0, size);
  const taken = new Set(newItemIds);
  const free = input.learned.filter((w) => !taken.has(w.learningItemId) && w.actionable);
  const byDue = (a: CheckLearnedWord, b: CheckLearnedWord) =>
    (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity) ||
    (a.learningItemId < b.learningItemId ? -1 : a.learningItemId > b.learningItemId ? 1 : 0);
  const confirm = free.filter((w) => w.state === 'suspect' || w.state === 'yellow').sort(byDue);
  const due = free
    .filter((w) => w.state === 'green' && w.dueAt != null && w.dueAt <= input.now)
    .sort(byDue);
  const rest = free
    .filter((w) => w.state === 'green' && !(w.dueAt != null && w.dueAt <= input.now))
    .map((w) => ({ w, k: seededU01(`check-review:${input.seed}:${w.learningItemId}`) }))
    .sort((a, b) => a.k - b.k)
    .map((x) => x.w);
  // D-57: вивчених — не більше, ніж нових, і разом не довше 21 питання; лише вивчені — 14.
  const reviewSlots = Math.min(
    Math.max(0, size - newItemIds.length),
    checkReviewSlots(newItemIds.length),
  );
  const reviewItemIds = [...confirm, ...due, ...rest]
    .slice(0, reviewSlots)
    .map((w) => w.learningItemId);
  return { version: CHECK_V1.version, newItemIds, reviewItemIds };
}

/** Вхід планувальника v2: як v1, плюс слова відкритого блоку й слова, що чекають повторної перевірки. */
export interface SchedulerInputV2 extends SchedulerInput {
  /**
   * Item відкритого блоку — блоку, у грі якого ще є незіграні слова (D-41). `activeBlockId` = null, коли всі слова
   * блоку вже зіграно (або перевірено), — тоді можна відкривати наступний блок.
   */
  readonly activeBlockItemIds: readonly string[];
  /** READY_FOR_TEST-слова, які вже не вгадали в перевірці й повторно вивчили: перевірити до нових слів. */
  readonly retestItemIds?: readonly string[];
  /**
   * D-52: скільки слів учень почав за поточний learning day у блоках нових слів (з перенесеними невгаданими).
   * Обов'язкова десятка дня виконана, коли їх ≥ денної цілі й жодне слово не чекає перевірки. Без значення —
   * `newItemsToday` (як до D-52).
   */
  readonly blockItemsToday?: number;
  /**
   * Чи дасть черга хоч одне нове слово (docs/CLASS_WORD_LISTS_PLAN.md B2): `false` — база класу вичерпана для учня.
   * Тоді новий блок не пропонується, а слова, що чекають перевірки, перевіряються, хоч їх менше 10 (інакше короткий
   * список зупиняє навчання). Без значення — `true` (як раніше).
   */
  readonly newWordsAvailable?: boolean;
}

export const SCHEDULER_V2 = { algorithmVersion: 'session-scheduler-v2-check20' } as const;

function oldest<T extends { queueEnteredAt: Instant | null; learningItemId: string }>(
  xs: readonly T[],
): T | undefined {
  return [...xs].sort(
    (a, b) =>
      (a.queueEnteredAt ?? Infinity) - (b.queueEnteredAt ?? Infinity) ||
      (a.learningItemId < b.learningItemId ? -1 : a.learningItemId > b.learningItemId ? 1 : 0),
  )[0];
}

/**
 * Learning Session Scheduler v2 (D-41). Замінює порядок ТЗ §20.8 у продукті (v1 лишається для тест-векторів TV-12/13):
 *  1. Відкритий блок (є незіграні слова) — `learn`: картки й одна гра.
 *  2. Слова, не вгадані в перевірці (LEARNING поза відкритим блоком), коли їх більше 3 (D-52: вивчено < 7 з 10), —
 *     `learn`: блок повторення (картки + інша гра). До 3 таких слів не блокують — ідуть у наступний новий блок.
 *  3. Повторно вивчені слова (READY_FOR_TEST після провалу) — `test`.
 *  4. Зіграно ≥ 10 нових слів — `test` (перевірка 20 слів).
 *  5. D-46: перед новим десятком (жодне слово не чекає перевірки) — прострочені повторення (`confirm` / `practice`).
 *  6. Новий блок, поки backlog ≤ ліміту. D-44: денна ціль 10 — мінімум, не стеля (ERRATA E-22 до ТЗ §8.4).
 *     D-52: `targetStatus = reached` — обов'язкову десятку дня вже зараховано (≥ 10 слів у блоках за день і жодне не
 *     чекає перевірки): далі — додаткові десятки за бажанням учня.
 *  7. Новий блок неможливий (backlog або вичерпана база — `newWordsAvailable = false`): перевірка слів, що чекають
 *     (`test`, навіть менше 10), далі повторення, done.
 * Посеред десятка повторення не переривають цикл: прострочені слова входять у перевірку (planCheck).
 */
export function nextActivityV2(input: SchedulerInputV2): NextAction {
  if (!input.contextAvailable) return { kind: 'immediate_stop' };
  const cfg = input.config ?? SCHEDULER_V1.config;
  const items = input.items.filter((i) => i.actionable !== false);
  const ready = items.filter((i) => i.state === 'ready_for_test' || i.state === 'ready_for_retest');

  if (input.activeBlockId) {
    const inBlock = new Set(input.activeBlockItemIds);
    const l = oldest(items.filter((i) => i.state === 'learning' && inBlock.has(i.learningItemId)));
    if (l) return { kind: 'learn', learningItemId: l.learningItemId, priority: 60 };
    return { kind: 'resume_block', blockId: input.activeBlockId, priority: 10 };
  }
  // D-52: невгаданих ≤ 3 (вивчено ≥ 7 з 10) — десятку зараховано, вони підуть у наступний блок нових слів.
  const missed = items.filter((i) => i.state === 'learning');
  const relearn = canCarryMissed(missed.length) ? undefined : oldest(missed);
  if (relearn) return { kind: 'learn', learningItemId: relearn.learningItemId, priority: 60 };
  const retest = new Set(input.retestItemIds ?? []);
  const again = oldest(ready.filter((i) => retest.has(i.learningItemId)));
  if (again) return { kind: 'test', learningItemId: again.learningItemId, priority: 100 };
  if (ready.length >= CHECK_V1.newWords)
    return { kind: 'test', learningItemId: oldest(ready)!.learningItemId, priority: 100 };

  const backlog = computeBacklog(input.items, input.openTestCycleItemIds);
  const gate = plusFiveGate(input, backlog, cfg);
  const optionalPractice = input.items.some((i) => i.state === 'green');
  // D-44: `reached` — лише для показу «ціль на сьогодні виконано»; нові слова далі відкриті.
  // D-52: обов'язкова десятка дня зарахована — ≥ 10 слів у блоках за день і жодне не чекає перевірки (посеред
  // додаткової десятки — `in_progress`, щоб не питати «вчити ще?» між її п'ятірками).
  const targetStatus =
    (input.blockItemsToday ?? input.newItemsToday) >= input.dailyTarget && ready.length === 0
      ? 'reached'
      : 'in_progress';
  const confirmable = [...items.filter((i) => i.state === 'suspect' || i.state === 'yellow')].sort(
    (a, b) => (a.dueAt ?? a.queueEnteredAt ?? 0) - (b.dueAt ?? b.queueEnteredAt ?? 0),
  )[0];
  const due = [
    ...items.filter((i) => i.state === 'green' && i.dueAt != null && i.dueAt <= input.now),
  ].sort((a, b) => a.dueAt! - b.dueAt!)[0];
  const review = (): NextAction | null =>
    confirmable
      ? { kind: 'confirm', learningItemId: confirmable.learningItemId, priority: 80 }
      : due
        ? { kind: 'practice', learningItemId: due.learningItemId, priority: 70 }
        : null;

  // D-46 «спершу повторення, потім нові»: новий десяток слів — коли прострочених повторень немає.
  if (ready.length === 0) {
    const r = review();
    if (r) return r;
  }
  // D-44: денна ціль — мінімум, не стеля; шлюз — лише backlog неперевірених слів.
  // Нових слів немає (база класу вичерпана): невгадані (≤ 3) — блок повторення, далі — перевірка того, що чекає.
  if (input.newWordsAvailable === false) {
    const m = oldest(missed);
    if (m) return { kind: 'learn', learningItemId: m.learningItemId, priority: 60 };
  } else if (backlog <= cfg.backlogHardLimit)
    return { kind: 'new_block', size: cfg.blockSize, priority: 10, targetStatus };

  const t = oldest(ready);
  if (t) return { kind: 'test', learningItemId: t.learningItemId, priority: 100 };
  const r = review();
  if (r) return r;

  // Сюди доходить backlog > 10 (D-44: денна ціль нові слова не закриває) або вичерпана база.
  return {
    kind: 'done_for_now',
    reason: input.newWordsAvailable === false ? 'nothing_available' : 'backlog_hard_limit',
    backlog,
    targetStatus,
    optionalPractice,
    plusFive: gate,
  };
}
