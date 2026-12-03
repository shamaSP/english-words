/**
 * GAME-01 Catch — план 10 раундів (ROUND_PLAN).
 *
 * Джерела: GAME-01 Catch Spec v1.5 §3 (10 пар «слово × напрямок»; constrained shuffle: той самий LearningItem не йде
 * у двох сусідніх раундах, не більше 2 раундів одного напрямку поспіль), §3.1 (домен `round_order`; кандидати
 * стабільно сортуються за learning_item_id/sense_id; `ordered_round_plan` фіксується для replay), §14 (acceptance).
 *
 * Алгоритм перемішування специфікація не називає (Shared §7.2 вимагає зафіксувати його в псевдокоді гри). Узято
 * `catch-round-order-v1`: канонічне сортування → Fisher–Yates (i від n−1 до 1, j = bounded(i+1)) → якщо порядок
 * порушує обмеження §3, повторити з тим самим потоком `round_order`. Rejection дає рівномірний розподіл серед усіх
 * допустимих порядків — найменш упереджене прочитання «constrained shuffle». Зміна алгоритму = нова версія.
 */
import type { GameContentItem } from '../../content/preflight';
import { createDomainRng } from '../../prng/seed';
import type { Pcg32 } from '../../prng/pcg32';

export const CATCH_ROUND_ORDER_VERSION = 'catch-round-order-v1';
export const CATCH_ITEMS_PER_ATTEMPT = 5;
/** Запобіжник від нескінченного циклу; на практиці вистачає кількох спроб (див. тест частоти). */
const MAX_SHUFFLE_ATTEMPTS = 10_000;

/** UA_TO_EN: ціль під платформою українською, ловимо англійське (UA-led). EN_TO_UA — навпаки (EN-led). */
export type CatchDirection = 'UA_TO_EN' | 'EN_TO_UA';

export interface CatchRound {
  /** 1…10. */
  readonly round_index: number;
  readonly learning_item_id: string;
  readonly sense_id: string;
  readonly direction: CatchDirection;
}

export interface CatchRoundPlan {
  readonly round_order_version: typeof CATCH_ROUND_ORDER_VERSION;
  readonly rounds: readonly CatchRound[];
  /** Скільки повних перемішувань знадобилося (для діагностики й replay-перевірки). */
  readonly shuffle_attempts: number;
}

type Pair = Omit<CatchRound, 'round_index'>;

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Порушення обмежень Catch §3 / §14; порожній масив — порядок допустимий. */
export function catchRoundOrderViolations(rounds: readonly Pair[]): string[] {
  const out: string[] = [];
  const perItem = new Map<string, Set<CatchDirection>>();
  rounds.forEach((r, i) => {
    const dirs = perItem.get(r.learning_item_id) ?? new Set<CatchDirection>();
    if (dirs.has(r.direction)) out.push(`item ${r.learning_item_id} repeats ${r.direction}`);
    dirs.add(r.direction);
    perItem.set(r.learning_item_id, dirs);
    const prev = rounds[i - 1];
    if (prev && prev.learning_item_id === r.learning_item_id)
      out.push(`item ${r.learning_item_id} adjacent at ${i}`);
    const prev2 = rounds[i - 2];
    if (prev && prev2 && prev.direction === r.direction && prev2.direction === r.direction) {
      out.push(`3× ${r.direction} in a row ending at ${i + 1}`);
    }
  });
  for (const [id, dirs] of perItem)
    if (dirs.size !== 2) out.push(`item ${id} not in both directions`);
  return out;
}

function fisherYates<T>(items: T[], rng: Pcg32): void {
  for (let i = items.length - 1; i > 0; i--) {
    const j = rng.boundedUint32(i + 1);
    [items[i], items[j]] = [items[j]!, items[i]!];
  }
}

/**
 * Будує план із 5 item, що вже пройшли preflight (Catch §2.2). Детермінований за `rng_seed`:
 * однаковий seed і однаковий набір item (у будь-якому порядку) → однаковий план.
 */
export function buildCatchRoundPlan(
  items: readonly GameContentItem[],
  rngSeedHex: string,
): CatchRoundPlan {
  if (items.length !== CATCH_ITEMS_PER_ATTEMPT) {
    throw new RangeError(`Catch needs exactly ${CATCH_ITEMS_PER_ATTEMPT} items (Catch §2.2)`);
  }
  const canonical = [...items].sort(
    (a, b) => compare(a.learning_item_id, b.learning_item_id) || compare(a.sense_id, b.sense_id),
  );
  const pairs: Pair[] = canonical.flatMap((item) =>
    (['UA_TO_EN', 'EN_TO_UA'] as const).map((direction) => ({
      learning_item_id: item.learning_item_id,
      sense_id: item.sense_id,
      direction,
    })),
  );
  const rng = createDomainRng('catch', rngSeedHex, 'round_order');
  for (let attempt = 1; attempt <= MAX_SHUFFLE_ATTEMPTS; attempt++) {
    const order = [...pairs];
    fisherYates(order, rng);
    if (catchRoundOrderViolations(order).length === 0) {
      return {
        round_order_version: CATCH_ROUND_ORDER_VERSION,
        rounds: order.map((p, i) => ({ round_index: i + 1, ...p })),
        shuffle_attempts: attempt,
      };
    }
  }
  throw new Error('catch round order: no valid permutation found');
}
