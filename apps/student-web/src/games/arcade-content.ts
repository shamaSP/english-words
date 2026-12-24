/**
 * Розділ «Ігри» (D-43, власник 27.11.2026): «кнопка ігри це окрема історія… працюємо на рекорди і використовуємо всі
 * слова з бази, в пріоритеті ставимо ті що гравець вже знає як для повторення і потім даємо нові, ніколи не даємо нове
 * слово з помилками поки не буде 3 позитивних вибори нового слова».
 *
 * Пакет `arcade-input` (уся база, known → learning → new) розкладається в той самий `GameInputPackage`, з яким уже
 * працюють п'ять ігор (`live-content.ts`), тож самі ігри не змінюються:
 * - D-51 (власник 02.12.2026: «в вкладці ігри мають бути різні слова не тільки ті що вивчив учень»): у кожній
 *   п'ятірці — 2 відомі (повторення) і 3 ті, що вчиш, або нові (серед них першими — уже обрані правильно); так само
 *   чергуються наступні п'ятірки безкінечних Catch / Pop Rush і пули Lane Runner / Platform Jump / Word Wheels.
 *   Котрогось бракує — місце бере інший. Раніше було «до 4 відомих» і всі відомі наперед — нових слів гравець
 *   із вивченими словами майже не бачив;
 * - дистрактори — слова пакета поза цілями, без збігу англійської форми чи перекладу з ціллю (Shared §4);
 * - «з помилками» — пастки Lane Runner і слово з помилкою в Platform Jump (`lane_runner_typos`, D-26, D-35). Для слова,
 *   яке гравець ще не знає (без листка), пасток немає, доки він не обрав його правильно 3 рази (`ARCADE_SAFE_PICKS`).
 *   Без пасток Lane Runner у «Іграх» ставить поруч інші слова бази (QA 01.12.2026, `endless` у runtime), а Platform
 *   Jump — друге справжнє слово (D-35).
 */
import type {
  ArcadeInputItem,
  ArcadeInputPackage,
  GameInputItem,
  GameInputPackage,
} from '@ew/contracts/learning';
import { type GameContentItem, preflightContentPackage } from '@ew/learn-runtime';
import { toContentItem } from './live-content';

/** D-43: стільки правильних виборів нового слова — і лише тоді воно може з'явитися з помилками. */
export const ARCADE_SAFE_PICKS = 3;
/** Цілі Catch / Pop Rush — рівно 5 (Catch §2, GAME-02 §2). */
export const ARCADE_TARGETS = 5;
/** D-51: скільки з кожних 5 слів — відомі (повторення); решта 3 — ті, що вчиш, і нові. */
export const ARCADE_KNOWN_TARGETS = 2;
/** Візерунок п'ятірки: K — відоме, R — те, що вчиш, або нове. Відомі не стоять поруч. */
const MIX: readonly ('K' | 'R')[] = ['K', 'R', 'R', 'K', 'R'];

/** Чергує відомі й решту за візерунком MIX; котрогось бракує — місце бере інший. */
export function interleave<T>(known: readonly T[], rest: readonly T[]): T[] {
  const out: T[] = [];
  let k = 0;
  let r = 0;
  for (let i = 0; k < known.length || r < rest.length; i++) {
    const want = MIX[i % MIX.length];
    if ((want === 'K' && k < known.length) || r >= rest.length) out.push(known[k++]!);
    else out.push(rest[r++]!);
  }
  return out;
}

/** Пункт пакета гри без поля `familiarity` (GameInputItem — strict). */
function strip(i: ArcadeInputItem): GameInputItem {
  const out: Partial<ArcadeInputItem> = { ...i };
  delete out.familiarity;
  return out as GameInputItem;
}

/** Чи можна показувати слово з помилками (D-43). */
export function typosAllowed(item: ArcadeInputItem, picks: number): boolean {
  return item.familiarity === 'known' || picks >= ARCADE_SAFE_PICKS;
}

export function arcadePackage(
  pkg: ArcadeInputPackage,
  picksOf: (learningItemId: string) => number,
): GameInputPackage {
  const seen = new Set<string>();
  const items = pkg.items
    .filter((i) => (seen.has(i.learning_item_id) ? false : (seen.add(i.learning_item_id), true)))
    .map((i) => ({
      ...i,
      lane_runner_typos: typosAllowed(i, picksOf(i.learning_item_id)) ? i.lane_runner_typos : [],
    }));
  const known = items.filter((i) => i.familiarity === 'known');
  // Ті, що вчиш, → нові (порядок сервера); серед них першими — слова, які гравець уже обирав правильно, щоб вони
  // швидше набрали 3 вибори й з'явилися в іграх з помилками (Lane Runner).
  const rest = items
    .filter((i) => i.familiarity !== 'known')
    .map((item, k) => ({ item, k, p: Math.min(picksOf(item.learning_item_id), ARCADE_SAFE_PICKS) }))
    .sort((a, b) => b.p - a.p || a.k - b.k)
    .map((x) => x.item);
  const ordered = interleave(known, rest);
  const targets = ordered.slice(0, ARCADE_TARGETS);
  const targetIds = new Set(targets.map((i) => i.learning_item_id));
  const en = new Set(targets.map((i) => i.english_form.toLowerCase()));
  const uk = new Set(targets.map((i) => i.ukrainian_meaning.toLowerCase()));
  const others = items.filter((i) => !targetIds.has(i.learning_item_id));
  // Пул решти ігор і наступні п'ятірки — у тому самому змішаному порядку (D-51).
  const pool = ordered.filter((i) => !targetIds.has(i.learning_item_id));
  // Дистрактори: спершу нові (не плутаються з тим, що повторюєш), без збігу форми чи перекладу з ціллю.
  const distractors = [
    ...others.filter((i) => i.familiarity === 'new'),
    ...others.filter((i) => i.familiarity !== 'new'),
  ].filter(
    (i) => !en.has(i.english_form.toLowerCase()) && !uk.has(i.ukrainian_meaning.toLowerCase()),
  );
  const plain = (list: typeof items) => list.map(strip);
  return {
    input_version: 'game-input-v1-draft',
    typo_ruleset_version: pkg.typo_ruleset_version,
    context_id: pkg.context_id,
    block_id: null,
    block_items: plain(targets),
    new_today_items: [],
    known_items: plain(pool),
    extra_items: plain(distractors),
    filler_items: [],
  };
}

/** П'ятірки пакета в змішаному порядку D-51, що пройшли preflight (Catch §2.2, GAME-02 §2). */
function arcadeFives(pkg: GameInputPackage): GameContentItem[][] {
  const pool = [...pkg.block_items, ...pkg.known_items].map(toContentItem);
  const sets: GameContentItem[][] = [];
  for (let i = 0; i + ARCADE_TARGETS <= pool.length; i += ARCADE_TARGETS) {
    const set = pool.slice(i, i + ARCADE_TARGETS);
    if (preflightContentPackage(set, { count: { exact: ARCADE_TARGETS } }).ok) sets.push(set);
  }
  return sets;
}

/**
 * D-49: безкінечні Catch і Pop Rush — кожні 10 раундів нова п'ятірка слів. П'ятірки йдуть із пакета в змішаному
 * порядку D-51 (у кожній 2 відомі + 3 ті, що вчиш, або нові) і проходять той самий preflight, що й перша (Catch §2.2, GAME-02 §2);
 * п'ятірка, що не пройшла, пропускається. Коли п'ятірки закінчилися — по колу.
 */
export function arcadeCycleTargets(
  pkg: GameInputPackage,
): (cycle: number) => readonly GameContentItem[] {
  const sets = arcadeFives(pkg);
  const first = pkg.block_items.map(toContentItem);
  return (cycle) => (sets.length === 0 ? first : sets[cycle % sets.length]!);
}

/** Сторінка `arcade-input` (D-56): `round` — номер проходу всієї бази (новий seed), `page` — сторінка в проході. */
export type ArcadePageLoader = (page: number, round: number) => Promise<ArcadeInputPackage | null>;

/** D-56: за скільки п'ятірок до кінця вже завантажених просити наступну сторінку. */
export const ARCADE_PREFETCH_AHEAD = 2;

/**
 * D-56 (власник 02.12.2026: «чомусь в іграх на рекорди є обмеження, треба щоб було використання всіх слів з бази»):
 * п'ятірки безкінечних Catch / Pop Rush без стелі пакета запуску. Перша сторінка — пакет запуску; коли до кінця
 * завантажених п'ятірок лишається `ARCADE_PREFETCH_AHEAD`, стрічка заздалегідь бере наступну сторінку того самого
 * seed (сервер віддає наступні слова, яких гравець ще не мав, відомі — по колу). Сторінка без нових і тих, що вчиш, —
 * уся база пройдена: новий прохід із новим seed (round + 1). Сторінка не прийшла (мережа) — п'ятірки йдуть по колу,
 * а наступна спроба буде на наступному циклі. `nextTargets` — синхронна й стабільна (runtime гри не чекає мережі).
 */
export class ArcadeWordFeed {
  private readonly sets: GameContentItem[][];
  private readonly first: readonly GameContentItem[];
  private page = 1;
  private round = 0;
  private inflight: Promise<number> | null = null;
  private exhausted = false;

  constructor(
    firstPage: GameInputPackage,
    private readonly load: ArcadePageLoader,
    private readonly picksOf: (learningItemId: string) => number,
  ) {
    this.sets = arcadeFives(firstPage);
    this.first = firstPage.block_items.map(toContentItem);
  }

  /** Скільки п'ятірок уже завантажено (для тестів і діагностики). */
  get loadedFives(): number {
    return this.sets.length;
  }

  readonly nextTargets = (cycle: number): readonly GameContentItem[] => {
    if (cycle + ARCADE_PREFETCH_AHEAD >= this.sets.length) void this.fetchMore();
    if (this.sets.length === 0) return this.first;
    return this.sets[cycle] ?? this.sets[cycle % this.sets.length]!;
  };

  /** Завантажити наступну сторінку; повертає, скільки п'ятірок додано. Запит, що вже йде, не дублюється. */
  fetchMore(): Promise<number> {
    if (this.exhausted) return Promise.resolve(0);
    this.inflight ??= this.loadNext().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async loadNext(): Promise<number> {
    let wrapped = false;
    for (;;) {
      const pkg = await this.load(this.page, this.round).catch(() => null);
      if (!pkg) return 0;
      if (pkg.items.some((i) => i.familiarity !== 'known')) {
        const fives = arcadeFives(arcadePackage(pkg, this.picksOf));
        this.sets.push(...fives);
        this.page++;
        return fives.length;
      }
      // Уся база пройдена: новий прохід із новим seed; якщо й він порожній — нових слів немає зовсім.
      if (wrapped) {
        this.exhausted = true;
        return 0;
      }
      wrapped = true;
      this.round++;
      this.page = 0;
    }
  }
}
