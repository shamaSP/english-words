/**
 * Controlled Adaptive Vocabulary Queue — ТЗ v1.2 §20.9 (нормативно), §8.2, §8.3, цільовий мікс §7.5,
 * EC-VOC-001..003. Детермінована чиста функція: однакові входи → однаковий упорядкований результат
 * (§20.9; випадковість лише для порядку показу з persisted seed — не тут). Тлумачення — CONFLICTS N-17.
 */
import type { WordState } from './word-state';

export const ITEM_TYPES = [
  'single_word',
  'action_basic_phrase',
  'chunk_phrasal_verb',
  'pattern',
  'collocation',
  'flexible_phrase',
] as const;
export type ItemType = (typeof ITEM_TYPES)[number];
export type LiteracyMode = 'pre_reader' | 'emerging_reader' | 'independent_reader';

/** Stage, з якого тип з'являється в цільовому міксі (§7.5). */
const TYPE_INTRO_STAGE: Record<ItemType, number> = {
  single_word: 1,
  action_basic_phrase: 2,
  chunk_phrasal_verb: 3,
  pattern: 4,
  collocation: 5,
  flexible_phrase: 6,
};

type SlotSpec = 'foundation' | readonly ItemType[];

/** §7.5 цільовий склад блоку з 5. `foundation` — типи нижчих Stage, що не є основними для цього Stage. */
const STAGE_MIX: Record<number, readonly SlotSpec[]> = {
  1: [['single_word'], ['single_word'], ['single_word'], ['single_word'], ['single_word']],
  2: [
    ['single_word'],
    ['single_word'],
    ['single_word'],
    ['action_basic_phrase'],
    ['action_basic_phrase'],
  ],
  3: [
    'foundation',
    'foundation',
    ['chunk_phrasal_verb'],
    ['chunk_phrasal_verb'],
    ['chunk_phrasal_verb'],
  ],
  4: ['foundation', ['chunk_phrasal_verb'], ['chunk_phrasal_verb'], ['pattern'], ['pattern']],
  5: [
    'foundation',
    ['chunk_phrasal_verb', 'pattern'],
    ['collocation'],
    ['collocation'],
    ['collocation'],
  ],
  6: ['foundation', ['collocation'], ['flexible_phrase'], ['flexible_phrase'], ['flexible_phrase']],
};

function slotTypes(stage: number, slot: SlotSpec): ReadonlySet<ItemType> {
  if (slot !== 'foundation') return new Set(slot);
  const main = new Set(STAGE_MIX[stage].flatMap((s) => (s === 'foundation' ? [] : s)));
  return new Set(ITEM_TYPES.filter((t) => TYPE_INTRO_STAGE[t] < stage && !main.has(t)));
}

export interface QueueCandidate {
  readonly learningItemId: string;
  readonly contentVersionId: string;
  readonly itemType: ItemType;
  readonly stageRequired: number;
  /** 1–4 (App E `difficulty_level`). */
  readonly difficulty: number;
  readonly frequencyRank: number | null;
  readonly categoryIds: readonly string[];
  readonly semanticGroupId: string | null;
  readonly prerequisites: readonly {
    readonly learningItemId: string;
    readonly mandatory: boolean;
  }[];
  readonly hasAudio: boolean;
  /** Усі заявлені для item ассети валідні (§8.2 крок 11). */
  readonly mediaValid: boolean;
  /** Потрібен для покриття pinned StageCoreSet і ще не GREEN (§20.9 core_gap). */
  readonly coreGap: boolean;
  /** Foundation-pool виняток: дозволений поза активними категоріями, ≤ 1 на блок (§20.9). */
  readonly foundationPool: boolean;
  readonly lastCandidateAt: number | null;
  /**
   * Слово зі списку, який викладач вибрав класу (ADR-0014). Такі слова вчаться всі, незалежно від рівня учня:
   * фільтр складності §8.2 крок 6 їх не відкидає (ERRATA E-31); ближчі до рівня — як і раніше, першими.
   */
  readonly fromClassList?: boolean;
}

export interface QueueInput {
  readonly openedStage: number;
  readonly literacyMode: LiteracyMode;
  readonly activeCategoryIds: readonly string[];
  /** Placement / поточна цільова складність (§20.9 difficulty_distance). */
  readonly targetDifficulty: number;
  /** Поточні стани item контексту (відсутній = new). */
  readonly wordStates: ReadonlyMap<string, WordState>;
  /** Item, уже присутні в активному LEARN/TEST/relearning циклі або block snapshot (§8.2 крок 5). */
  readonly inProgressItemIds: ReadonlySet<string>;
  /** Скільки разів категорія траплялася серед останніх 20 NEW item (§20.9 category_deficit). */
  readonly recentNewCategoryCounts: ReadonlyMap<string, number>;
  readonly candidates: readonly QueueCandidate[];
  readonly blockSize?: number;
}

export type ExclusionReason =
  | 'stage'
  | 'not_new'
  | 'category'
  | 'prerequisite'
  | 'literacy_media'
  | 'difficulty_band'
  | 'semantic_conflict'
  | 'foundation_pool_limit';

export interface QueueResult {
  readonly algorithmVersion: string;
  readonly items: readonly {
    readonly learningItemId: string;
    readonly contentVersionId: string;
    readonly slot: number;
  }[];
  /** EC-VOC-002: менший блок — з системною причиною, без прихованої підміни. */
  readonly shortfall: 'insufficient_candidates' | null;
  /** Скільки нових слів зараз проходять фільтри §20.9 (а не лише влізли в блок) — «скільки лишилося» для підписів. */
  readonly eligible: number;
  readonly diagnostics: {
    readonly considered: number;
    readonly excluded: Readonly<Partial<Record<ExclusionReason, number>>>;
  };
}

export const VOCABULARY_QUEUE_V1 = {
  algorithmVersion: 'vocabulary-queue-v1',
  /** §8.2 крок 6: «біля поточної складності, без різких стрибків» — |Δ| ≤ 1 (N-17). */
  difficultyBand: 1,
  blockSize: 5,
} as const;

/**
 * Групи-теми: у контенті позначені як смислова група, але це вся лексика теми, а не слова, які легко сплутати.
 * Обмеження §8.3 «одне слово групи на блок» до них не застосовується (ERRATA E-32).
 */
export const TOPIC_GROUP_CODES: ReadonlySet<string> = new Set(['design-terms']);

/** Смислова група для правила §8.3; для групи-теми — немає. */
export function conflictGroupId(id: string | null, code: string | null): string | null {
  return code != null && TOPIC_GROUP_CODES.has(code) ? null : id;
}

const cmpId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function selectLearningBlock(input: QueueInput): QueueResult {
  const size = input.blockSize ?? VOCABULARY_QUEUE_V1.blockSize;
  const stage = Math.min(Math.max(input.openedStage, 1), 6);
  const active = new Set(input.activeCategoryIds);
  const excluded: Partial<Record<ExclusionReason, number>> = {};
  const drop = (r: ExclusionReason) => {
    excluded[r] = (excluded[r] ?? 0) + 1;
    return false;
  };

  // Фільтри pipeline §20.9 (порядок важливий лише для діагностики).
  const pool = input.candidates.filter((c) => {
    if (c.stageRequired > stage) return drop('stage');
    const st = input.wordStates.get(c.learningItemId) ?? 'new';
    if (st !== 'new' || input.inProgressItemIds.has(c.learningItemId)) return drop('not_new');
    if (!c.categoryIds.some((id) => active.has(id)) && !c.foundationPool) return drop('category');
    const prereqOk = c.prerequisites.every(
      (p) => !p.mandatory || input.wordStates.get(p.learningItemId) === 'green',
    );
    if (!prereqOk) return drop('prerequisite'); // EC-VOC-003
    // §8.2 кроки 4, 11: pre_reader не читає — mastery-критичний канал лише через AUDIO (§7.6).
    if (!c.mediaValid || (input.literacyMode === 'pre_reader' && !c.hasAudio))
      return drop('literacy_media');
    if (
      !c.fromClassList &&
      Math.abs(c.difficulty - input.targetDifficulty) > VOCABULARY_QUEUE_V1.difficultyBand
    )
      return drop('difficulty_band');
    return true;
  });

  const slots = STAGE_MIX[stage].map((s) => slotTypes(stage, s));
  const filled: (QueueCandidate | null)[] = slots.map(() => null);
  const catCounts = new Map(input.recentNewCategoryCounts);
  const usedGroups = new Set<string>();
  let foundationPoolUsed = 0;
  const remaining = new Set(pool);

  const categoryDeficit = (c: QueueCandidate) => {
    const own = c.categoryIds.filter((id) => active.has(id));
    return own.length
      ? Math.min(...own.map((id) => catCounts.get(id) ?? 0))
      : Number.MAX_SAFE_INTEGER;
  };
  const blocked = (c: QueueCandidate) =>
    (c.semanticGroupId != null && usedGroups.has(c.semanticGroupId)) || // §8.3, EC-VOC-001
    (!c.categoryIds.some((id) => active.has(id)) && foundationPoolUsed >= 1); // foundation exception ≤ 1

  while (filled.some((f) => f == null)) {
    const admissible = [...remaining].filter((c) => !blocked(c));
    // Слоти, які ще можна заповнити точним типом; лише решту дозволено добирати item нижчого Stage (§7.5).
    const coverable = new Set(
      filled.flatMap((f, i) =>
        f == null && admissible.some((c) => slots[i].has(c.itemType)) ? [i] : [],
      ),
    );
    const slotFor = (c: QueueCandidate): { index: number; exact: boolean } | null => {
      const exact = filled.findIndex((f, i) => f == null && slots[i].has(c.itemType));
      if (exact >= 0) return { index: exact, exact: true };
      if (c.stageRequired >= stage) return null;
      const vacant = filled.findIndex((f, i) => f == null && !coverable.has(i));
      return vacant >= 0 ? { index: vacant, exact: false } : null;
    };
    let best: { c: QueueCandidate; key: (number | string)[]; slot: number } | null = null;
    for (const c of admissible) {
      const s = slotFor(c);
      if (!s) continue;
      const key: (number | string)[] = [
        c.coreGap ? 0 : 1, // 1. core_gap
        s.exact ? 0 : 1, // 2. stage_mix_slot
        Math.abs(c.difficulty - input.targetDifficulty), // 3. difficulty_distance
        c.frequencyRank ?? Number.MAX_SAFE_INTEGER, // 4. frequency_rank (null last)
        categoryDeficit(c), // 5. category_deficit (динамічно в межах блоку — §8.2 крок 9)
        c.lastCandidateAt ?? -1, // 6. never sampled first, then oldest
        c.learningItemId, // 7. id ASC
      ];
      if (!best || compareKeys(key, best.key) < 0) best = { c, key, slot: s.index };
    }
    if (!best) break;
    filled[best.slot] = best.c;
    remaining.delete(best.c);
    if (best.c.semanticGroupId) usedGroups.add(best.c.semanticGroupId);
    if (!best.c.categoryIds.some((id) => active.has(id))) foundationPoolUsed++;
    for (const id of best.c.categoryIds)
      if (active.has(id)) catCounts.set(id, (catCounts.get(id) ?? 0) + 1);
  }

  // Діагностика: кандидати, яких не взято лише через семантичний конфлікт / ліміт foundation-pool.
  for (const c of remaining) {
    if (c.semanticGroupId != null && usedGroups.has(c.semanticGroupId)) drop('semantic_conflict');
    else if (!c.categoryIds.some((id) => active.has(id)) && foundationPoolUsed >= 1)
      drop('foundation_pool_limit');
  }

  const items = filled
    .map((c, slot) =>
      c ? { learningItemId: c.learningItemId, contentVersionId: c.contentVersionId, slot } : null,
    )
    .filter(
      (x): x is { learningItemId: string; contentVersionId: string; slot: number } => x != null,
    );
  return {
    algorithmVersion: VOCABULARY_QUEUE_V1.algorithmVersion,
    items,
    shortfall: items.length < size ? 'insufficient_candidates' : null,
    eligible: pool.length,
    diagnostics: { considered: input.candidates.length, excluded },
  };
}

function compareKeys(a: readonly (number | string)[], b: readonly (number | string)[]): number {
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (x === y) continue;
    if (typeof x === 'string' && typeof y === 'string') return cmpId(x, y);
    return (x as number) - (y as number);
  }
  return 0;
}
