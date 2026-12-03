import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  RECORD_RULES,
  isBetter,
  readRecords,
  useArcadeRecord,
  useGameRecord,
} from './game-records';

beforeEach(() => localStorage.clear());

describe('рекорди ігор (D-34)', () => {
  it('Catch: рекорд — спіймані правильні слова; оновлюється, щойно спроба його перевершила', () => {
    const { result } = renderHook(() => useGameRecord('ctx-1', 'GAME-01'));
    expect(result.current.label).toBeNull();
    const caught = (outcome: string) => ({ type: 'object_caught', outcome });
    act(() =>
      result.current.observe('a1', [caught('correct'), caught('wrong'), caught('correct')]),
    );
    expect(result.current.best).toBe(2);
    expect(result.current.label).toBe('2 слова спіймано');
    expect(result.current.newRecord).toBe(true);
    // Слабша друга спроба рекорду не змінює.
    act(() => result.current.observe('a2', [caught('correct')]));
    expect(result.current.best).toBe(2);
    act(() => result.current.observe('a2', [caught('correct'), caught('correct')]));
    expect(result.current.best).toBe(3);
  });

  it('рекорд пам’ятає браузер окремо для кожного учня', () => {
    const a = renderHook(() => useGameRecord('ctx-A', 'GAME-03'));
    act(() =>
      a.result.current.observe('x', [{ type: 'lane_runner_game_over', final_distance_m: 214.6 }]),
    );
    expect(a.result.current.label).toBe('215 м');
    expect(JSON.parse(localStorage.getItem('ew.games.best.v1:ctx-A')!)).toEqual({
      'GAME-03': 214.6,
    });
    expect(readRecords('ctx-B')['GAME-03']).toBeUndefined();
  });

  it('Word Wheels: менший час — кращий', () => {
    const { result } = renderHook(() => useGameRecord('ctx-2', 'GAME-05'));
    const solved = (ms: number) => ({ type: 'game05_level_solved', active_duration_ms: ms });
    act(() => result.current.observe('a', [solved(64_200)]));
    expect(result.current.label).toBe('64 с');
    act(() => result.current.observe('b', [solved(80_000)]));
    expect(result.current.best).toBe(64);
    act(() => result.current.observe('c', [solved(41_000)]));
    expect(result.current.best).toBe(41);
    expect(isBetter('GAME-05', 40, 41)).toBe(true);
  });

  it('Pop Rush і Platform Jump рахують лише правильні дії; нульовий результат рекордом не стає', () => {
    expect(
      RECORD_RULES['GAME-02'].score(null, { type: 'object_tapped', correct: false }),
    ).toBeNull();
    expect(RECORD_RULES['GAME-02'].score(4, { type: 'object_tapped', correct: true })).toBe(5);
    expect(
      RECORD_RULES['GAME-04'].score(null, { type: 'platform_jump_answer_resolved', correct: true }),
    ).toBe(1);
    expect(RECORD_RULES['GAME-04'].label(5)).toBe('5 правильних стрибків');
    expect(RECORD_RULES['GAME-02'].label(21)).toBe('21 правильне натискання');
    const { result } = renderHook(() => useGameRecord('ctx-3', 'GAME-02'));
    act(() => result.current.observe('a', [{ type: 'object_tapped', correct: false }]));
    expect(result.current.best).toBeUndefined();
  });
});

describe('рекорд розділу «Ігри» (QA 01.12.2026, п. 1)', () => {
  it('«було» — рекорд на початок забігу, навіть після запису нового', () => {
    const { result } = renderHook(() => useArcadeRecord('ctx-R', 'GAME-03'));
    expect(result.current.runBest).toBeNull();
    act(() => result.current.report(120, true));
    expect(result.current.newRecord).toBe(true);
    expect(result.current.best).toBe(120);
    // Першого рекорду ще не було.
    expect(result.current.runBestLabel).toBeNull();
    act(() => result.current.reset());
    expect(result.current.runBest).toBe(120);
    expect(result.current.newRecord).toBe(false);
    act(() => result.current.report(300, true));
    expect(result.current.best).toBe(300);
    expect(result.current.runBest).toBe(120);
    expect(result.current.runBestLabel).toBe('120 м');
  });
});
