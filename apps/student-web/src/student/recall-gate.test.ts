/** D-52: пам'ять незарахованих ігор блоку й «інша гра» після незарахованої (рішення про зарахування — на сервері). */
import { afterEach, describe, expect, it } from 'vitest';
import { chooseBlockGame, gameOrder } from './games-progress';
import { failedGames, recallFailed, recallPassed } from './recall-gate';

afterEach(() => window.localStorage.clear());

describe('пам’ять незарахованих ігор (D-52)', () => {
  it('не зараховано — гра запам’ятована для свого блоку; зараховано — пам’ять блоку очищено', () => {
    expect(failedGames('ctx', 'b1')).toEqual([]);
    recallFailed('ctx', 'b1', 'GAME-03');
    recallFailed('ctx', 'b1', 'GAME-01');
    recallFailed('ctx', 'b1', 'GAME-03');
    expect(failedGames('ctx', 'b1')).toEqual(['GAME-01', 'GAME-03']);
    expect(failedGames('ctx', 'b2')).toEqual([]);
    recallPassed('ctx', 'b1');
    expect(failedGames('ctx', 'b1')).toEqual([]);
  });
});

describe('chooseBlockGame: після незарахованої гри — інша (D-52)', () => {
  it('незарахована гра блоку не повертається, доки є інші', () => {
    const first = chooseBlockGame('ctx', 'blk', {});
    expect(chooseBlockGame('ctx', 'blk', {})).toBe(first);
    const second = chooseBlockGame('ctx', 'blk', {}, [], [first]);
    expect(second).not.toBe(first);
    // Вибір запам’ятовано: та сама інша гра після оновлення сторінки.
    expect(chooseBlockGame('ctx', 'blk', {}, [], [first])).toBe(second);
    const third = chooseBlockGame('ctx', 'blk', {}, [], [first, second]);
    expect([first, second]).not.toContain(third);
  });

  it('блок лишився відкритим після гри (сервер: гру вже грали з цими словами) — інша гра, навіть без пам’яті браузера', () => {
    const first = chooseBlockGame('ctx', 'blk3', {});
    const next = chooseBlockGame('ctx', 'blk3', {}, [first]);
    expect(next).not.toBe(first);
    // Інший пристрій: історії немає, але `played` із сервера те саме.
    window.localStorage.clear();
    expect(chooseBlockGame('ctx2', 'blk3', {}, [first])).not.toBe(first);
  });

  it('усі п’ять ігор не зараховано — будь-яка, крім щойно незарахованої', () => {
    const all = gameOrder('blk2');
    const last = all[2]!;
    const failed = [...all.filter((g) => g !== last), last];
    expect(chooseBlockGame('ctx', 'blk2', {}, [], failed)).not.toBe(last);
  });
});
