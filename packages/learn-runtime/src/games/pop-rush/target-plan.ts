/**
 * GAME-02 Pop Rush — план 10 target-сесій.
 *
 * Джерела: GAME-02 Pop Rush Spec v1.0 §3 (рівно 10 сесій: кожен із 5 LearningItem раз UA→EN і раз EN→UA; shuffle на
 * старті attempt; та сама пара learning_item_id/sense_id не стоїть у двох сусідніх сесіях), §16 (acceptance),
 * ADR-0009 §7 (домен `pop_rush:v1:<rng_seed_hex>:target_order`).
 *
 * На відміну від Catch §3, Pop Rush НЕ обмежує кількість сесій одного напрямку поспіль — обмеження лише одне.
 * Алгоритм `pop-rush-target-order-v1` (Shared §7.2 вимагає зафіксувати його в псевдокоді гри): канонічне сортування
 * за learning_item_id/sense_id → пари (UA_TO_EN, EN_TO_UA) → Fisher–Yates (i від n−1 до 1, j = bounded(i+1)) на потоці
 * `target_order` → якщо порядок порушує §3, повторити з тим самим потоком. Rejection = рівномірний розподіл серед
 * допустимих порядків. Зміна алгоритму = нова версія.
 */
import type { GameContentItem } from '../../content/preflight';
import type { Pcg32 } from '../../prng/pcg32';
import { createDomainRng } from '../../prng/seed';

export const POP_RUSH_TARGET_ORDER_VERSION = 'pop-rush-target-order-v1';
/** Pop Rush §2. */
export const POP_RUSH_ITEMS_PER_ATTEMPT = 5;
/** Pop Rush §3. */
export const POP_RUSH_TARGET_SESSIONS = 10;
const MAX_SHUFFLE_ATTEMPTS = 10_000;

/** UA_TO_EN: target українською, правильні — англійська форма або піктограма sense (Pop Rush §3). */
export type PopRushDirection = 'UA_TO_EN' | 'EN_TO_UA';

export interface PopRushTargetSession {
  /** 1…10. */
  readonly target_session_index: number;
  readonly learning_item_id: string;
  readonly sense_id: string;
  readonly direction: PopRushDirection;
}

export interface PopRushTargetPlan {
  readonly target_order_version: typeof POP_RUSH_TARGET_ORDER_VERSION;
  readonly sessions: readonly PopRushTargetSession[];
  readonly shuffle_attempts: number;
}

type Pair = Omit<PopRushTargetSession, 'target_session_index'>;

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Порушення Pop Rush §3; порожній масив — порядок допустимий. */
export function popRushTargetOrderViolations(sessions: readonly Pair[]): string[] {
  const out: string[] = [];
  const perItem = new Map<string, Set<PopRushDirection>>();
  sessions.forEach((s, i) => {
    const key = `${s.learning_item_id}|${s.sense_id}`;
    const dirs = perItem.get(key) ?? new Set<PopRushDirection>();
    if (dirs.has(s.direction)) out.push(`item ${key} repeats ${s.direction}`);
    dirs.add(s.direction);
    perItem.set(key, dirs);
    const prev = sessions[i - 1];
    if (prev && prev.learning_item_id === s.learning_item_id && prev.sense_id === s.sense_id)
      out.push(`item ${key} adjacent at ${i}`);
  });
  for (const [key, dirs] of perItem)
    if (dirs.size !== 2) out.push(`item ${key} not in both directions`);
  if (sessions.length !== POP_RUSH_TARGET_SESSIONS)
    out.push(`expected ${POP_RUSH_TARGET_SESSIONS} sessions, got ${sessions.length}`);
  return out;
}

function fisherYates<T>(items: T[], rng: Pcg32): void {
  for (let i = items.length - 1; i > 0; i--) {
    const j = rng.boundedUint32(i + 1);
    [items[i], items[j]] = [items[j]!, items[i]!];
  }
}

/** План для 5 item після preflight. Детермінований за `rng_seed`; порядок вхідних item не впливає. */
export function buildPopRushTargetPlan(
  items: readonly GameContentItem[],
  rngSeedHex: string,
): PopRushTargetPlan {
  if (items.length !== POP_RUSH_ITEMS_PER_ATTEMPT) {
    throw new RangeError(
      `Pop Rush needs exactly ${POP_RUSH_ITEMS_PER_ATTEMPT} items (Pop Rush §2)`,
    );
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
  const rng = createDomainRng('pop_rush', rngSeedHex, 'target_order');
  for (let attempt = 1; attempt <= MAX_SHUFFLE_ATTEMPTS; attempt++) {
    const order = [...pairs];
    fisherYates(order, rng);
    if (popRushTargetOrderViolations(order).length === 0) {
      return {
        target_order_version: POP_RUSH_TARGET_ORDER_VERSION,
        sessions: order.map((p, i) => ({ target_session_index: i + 1, ...p })),
        shuffle_attempts: attempt,
      };
    }
  }
  throw new Error('pop rush target order: no valid permutation found');
}
