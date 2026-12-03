/** GAME-01 Catch: ROUND_PLAN (Catch Spec v1.5 §3, §3.1, §14). Лише синтетичні fixtures. */
import { describe, expect, it } from 'vitest';
import {
  CATCH_ROUND_ORDER_VERSION,
  buildCatchRoundPlan,
  catchRoundOrderViolations,
  createRngSeedHex,
  type GameContentItem,
} from '../src/index';

const item = (n: number): GameContentItem => ({
  learning_item_id: `li-${n}`,
  sense_id: `s-${n}`,
  english_display_form: `en${n}`,
  ukrainian_display_form: `ua${n}`,
  accepted_forms: [],
  pictogram_id: null,
  audio_asset_id: null,
});
const five = [1, 2, 3, 4, 5].map(item);

// Детермінований генератор seed для тесту (не CSPRNG — у продукті seed дає crypto.getRandomValues).
let counter = 0;
const testSeed = (): string =>
  createRngSeedHex((bytes) => {
    counter++;
    for (let i = 0; i < bytes.length; i++) bytes[i] = (counter * 2654435761 + i * 40503) & 0xff;
  });

describe('buildCatchRoundPlan', () => {
  it('10 раундів, кожен item рівно двічі — по одному в кожному напрямку (§3, §14)', () => {
    const plan = buildCatchRoundPlan(five, '0123456789abcdef');
    expect(plan.round_order_version).toBe(CATCH_ROUND_ORDER_VERSION);
    expect(plan.rounds.map((r) => r.round_index)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    for (const it5 of five) {
      const rounds = plan.rounds.filter((r) => r.learning_item_id === it5.learning_item_id);
      expect(rounds.map((r) => r.direction).sort()).toEqual(['EN_TO_UA', 'UA_TO_EN']);
      expect(rounds.every((r) => r.sense_id === it5.sense_id)).toBe(true);
    }
    expect(plan.rounds.filter((r) => r.direction === 'UA_TO_EN')).toHaveLength(5);
  });

  it('обмеження constrained shuffle виконуються для 2 000 різних seed', () => {
    for (let k = 0; k < 2000; k++) {
      const plan = buildCatchRoundPlan(five, testSeed());
      expect(catchRoundOrderViolations(plan.rounds)).toEqual([]);
    }
  });

  it('детермінований: той самий seed → той самий план, незалежно від порядку вхідних item (§3.1)', () => {
    const a = buildCatchRoundPlan(five, 'a1b2c3d4e5f60718');
    const b = buildCatchRoundPlan([...five].reverse(), 'a1b2c3d4e5f60718');
    expect(b).toEqual(a);
  });

  it('еталонні плани збігаються з незалежною Python-реалізацією (fixtures/catch/round_plan_ref.py)', () => {
    const short = (seed: string) => {
      const plan = buildCatchRoundPlan(five, seed);
      return {
        attempts: plan.shuffle_attempts,
        order: plan.rounds
          .map((r) => `${r.learning_item_id}:${r.direction === 'UA_TO_EN' ? 'U' : 'E'}`)
          .join(' '),
      };
    };
    expect(short('0123456789abcdef')).toEqual({
      attempts: 11,
      order: 'li-1:U li-3:E li-1:E li-2:U li-4:E li-5:U li-2:E li-4:U li-3:U li-5:E',
    });
    expect(short('a1b2c3d4e5f60718')).toEqual({
      attempts: 16,
      order: 'li-3:E li-5:E li-1:U li-2:E li-4:E li-5:U li-4:U li-1:E li-3:U li-2:U',
    });
  });

  it('різні seed дають різні порядки (порядок не фіксований)', () => {
    const orders = new Set<string>();
    for (let k = 0; k < 200; k++) {
      orders.add(JSON.stringify(buildCatchRoundPlan(five, testSeed()).rounds));
    }
    expect(orders.size).toBeGreaterThan(150);
  });

  it('напрями справді перемішані: на першій позиції трапляються обидва', () => {
    const first = new Set<string>();
    for (let k = 0; k < 200; k++)
      first.add(buildCatchRoundPlan(five, testSeed()).rounds[0]!.direction);
    expect(first).toEqual(new Set(['UA_TO_EN', 'EN_TO_UA']));
  });

  it('потрібно рівно 5 item', () => {
    expect(() => buildCatchRoundPlan(five.slice(0, 4), '0123456789abcdef')).toThrow(RangeError);
    expect(() => buildCatchRoundPlan([...five, item(6)], '0123456789abcdef')).toThrow(RangeError);
  });
});

describe('catchRoundOrderViolations', () => {
  const r = (n: number, d: 'U' | 'E') => ({
    learning_item_id: `li-${n}`,
    sense_id: `s-${n}`,
    direction: d === 'U' ? ('UA_TO_EN' as const) : ('EN_TO_UA' as const),
  });

  it('виявляє сусідство item, 3 напрями поспіль і пропущений напрям', () => {
    expect(catchRoundOrderViolations([r(1, 'U'), r(1, 'E')])).toContain('item li-1 adjacent at 1');
    expect(
      catchRoundOrderViolations([r(1, 'U'), r(2, 'U'), r(3, 'U')]).some((v) => v.startsWith('3×')),
    ).toBe(true);
    expect(catchRoundOrderViolations([r(1, 'U'), r(2, 'E')])).toEqual([
      'item li-1 not in both directions',
      'item li-2 not in both directions',
    ]);
  });

  it('допустимий порядок не має порушень', () => {
    const ok = [r(1, 'U'), r(2, 'E'), r(3, 'U'), r(1, 'E'), r(2, 'U'), r(3, 'E')];
    expect(catchRoundOrderViolations(ok)).toEqual([]);
  });
});
