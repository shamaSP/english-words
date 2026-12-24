/** Ігри блоку (Shared §1.1, §5; ADR-0009 §5; D-27 прогрес у браузері; D-37 — після карток, випадковий порядок). */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  GAME_ORDER,
  ALL_GAMES_OPEN,
  blockGame,
  blockMarks,
  chooseBlockGame,
  cardsSeen,
  firstOpenGame,
  gameOrder,
  gameStatuses,
  gamesOpen,
  isInputNotReady,
  markCardsSeen,
  markGame,
  nextGame,
  nextLaunchSeed,
  readGameProgress,
} from './games-progress';

describe('games of a block', () => {
  beforeEach(() => window.localStorage.clear());

  it('порядок — перестановка всіх 5 ігор, стабільна для блоку й різна для різних блоків', () => {
    const a = gameOrder('block-a');
    expect([...a].sort()).toEqual([...GAME_ORDER]);
    expect(gameOrder('block-a')).toEqual(a);
    const orders = new Set(Array.from({ length: 40 }, (_, i) => gameOrder(`block-${i}`).join(',')));
    expect(orders.size).toBeGreaterThan(10);
    // Перша гра не завжди Catch (D-37: не фіксована черга).
    const firsts = new Set(Array.from({ length: 40 }, (_, i) => gameOrder(`block-${i}`)[0]));
    expect(firsts.size).toBeGreaterThan(2);
  });

  it('рішення власника 24.11: усі ігри відкриті одразу, навіть до перегляду карток', () => {
    expect(ALL_GAMES_OPEN).toBe(true);
    expect(cardsSeen('c', 'b')).toBe(false);
    expect(gamesOpen('c', 'b')).toBe(true);
    const st = gameStatuses(readGameProgress('c', 'b'), 'b', cardsSeen('c', 'b'));
    expect(Object.values(st)).toEqual(['open', 'open', 'open', 'open', 'open']);
    markCardsSeen('c', 'b');
    expect(cardsSeen('c', 'b')).toBe(true);
  });

  it('seed запуску щоразу інший і детермінований від збереженого лічильника', () => {
    const a = nextLaunchSeed('c', 'b', 'GAME-01');
    const b = nextLaunchSeed('c', 'b', 'GAME-01');
    expect(a).not.toBe(b);
    expect(nextLaunchSeed('c', 'b', 'GAME-02')).toBe('b:GAME-02:1');
  });

  it('завершення гри відкриває наступну в порядку блоку; пропущена не блокує', () => {
    const order = gameOrder('b');
    markGame('c', 'b', order[0]!, 'done');
    markGame('c', 'b', order[1]!, 'skipped');
    const p = readGameProgress('c', 'b');
    expect(firstOpenGame(p, 'b')).toBe(order[2]);
    expect(gameStatuses(p, 'b')).toMatchObject({
      [order[0]!]: 'done',
      [order[1]!]: 'skipped',
      [order[2]!]: 'open',
      [order[3]!]: 'open',
    });
    // Блок, у якому вже є пройдена гра, вважається розпочатим після карток.
    expect(cardsSeen('c', 'b')).toBe(true);
  });

  it('наступна гра — за порядком блоку, без уже пройдених; після останньої — немає', () => {
    const order = gameOrder('b');
    expect(nextGame(order[0]!, 'b')).toBe(order[1]);
    expect(nextGame(order[0]!, 'b', { [order[1]!]: 'done' })).toBe(order[2]);
    expect(nextGame(order[4]!, 'b')).toBeNull();
  });

  it('пройдену гру «пропущено» не перетирає', () => {
    markGame('c', 'b', 'GAME-01', 'done');
    markGame('c', 'b', 'GAME-01', 'skipped');
    expect(readGameProgress('c', 'b')['GAME-01']).toBe('done');
  });

  it('прогрес окремий для кожного блоку й контексту', () => {
    markGame('c', 'b1', 'GAME-01', 'done');
    markCardsSeen('c', 'b1');
    expect(readGameProgress('c', 'b2')).toEqual({});
    expect(readGameProgress('c2', 'b1')).toEqual({});
    expect(cardsSeen('c', 'b2')).toBe(false);
  });

  it('пошкоджене сховище → черга з початку, без помилки', () => {
    window.localStorage.setItem('ew:learn-games:v2:c:b', '{oops');
    expect(readGameProgress('c', 'b')).toEqual({});
  });

  it('«пакет не готовий» відрізняється від інших помилок', () => {
    expect(isInputNotReady('LEARN_GAME_INPUT_NOT_READY: lane_runner_pool (4 < 5)')).toBe(true);
    expect(isInputNotReady('CATCH_INPUT_NOT_READY')).toBe(true);
    expect(isInputNotReady('TypeError: x is undefined')).toBe(false);
  });
});

describe('blockGame (D-41: одна гра на блок)', () => {
  it('перша гра випадкового порядку блоку; пропущена (не підходить до слів) — наступна', () => {
    const order = gameOrder('block-x');
    expect(blockGame({}, 'block-x')).toBe(order[0]);
    expect(blockGame({ [order[0]!]: 'done' }, 'block-x')).toBe(order[0]);
    expect(blockGame({ [order[0]!]: 'skipped' }, 'block-x')).toBe(order[1]);
    // блок повторення: гру, у яку з цими словами вже грали, не беремо
    expect(blockGame({}, 'block-x', [order[0]!])).toBe(order[1]);
    expect(blockGame({}, 'block-x', [...order])).toBe(order[0]);
    // різні блоки — різні ігри
    const games = new Set(Array.from({ length: 20 }, (_, i) => blockGame({}, `b${i}`)));
    expect(games.size).toBeGreaterThan(2);
  });
});

describe('chooseBlockGame (D-41: дві гри підряд не однакові)', () => {
  it('наступний блок не бере гру попереднього; вибір блоку стабільний', () => {
    window.localStorage.clear();
    let prev: string | null = null;
    for (let i = 0; i < 12; i++) {
      const g = chooseBlockGame('ctx-r', `blk-${i}`, {});
      expect(g).not.toBe(prev);
      expect(chooseBlockGame('ctx-r', `blk-${i}`, {})).toBe(g);
      prev = g;
    }
  });
});

describe('blockMarks: неповна п’ятірка', () => {
  it('блок із 3 слів отримує лише Platform Jump, навіть після незарахованої спроби (E-35); блок із 5 — без змін', () => {
    window.localStorage.clear();
    for (let i = 0; i < 40; i++)
      expect(
        chooseBlockGame('ctx-short', `short-${i}`, blockMarks({}, 3), ['GAME-04'], ['GAME-04']),
      ).toBe('GAME-04');
    const marks = { 'GAME-03': 'done' } as const;
    expect(blockMarks(marks, 5)).toBe(marks);
  });
});
