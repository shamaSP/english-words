import { describe, expect, it } from 'vitest';
import { type StageMetrics, evaluateStageUnlock } from '../src';

const passing: StageMetrics = {
  stage: 2,
  coreItems: 40,
  coreGreen: 32, // 0.80
  d7Reviews: 20,
  d7Correct: 17, // 0.85
  firstTestResults: [...Array(4).fill(false), ...Array(16).fill(true)], // 16/20 = 0.80
  backlog: 10,
  formalPracticeReviews: 20,
};

describe('Stage unlock (ТЗ v1.2 §20.13)', () => {
  it('unlocks when every criterion is exactly at its threshold', () => {
    expect(evaluateStageUnlock(passing)).toEqual({ result: 'unlock', nextStage: 3 });
  });

  it('TV-11: all pass except D7 sample=7 → evaluation_pending, not failed', () => {
    expect(evaluateStageUnlock({ ...passing, d7Reviews: 7, d7Correct: 7 })).toEqual({
      result: 'evaluation_pending',
      failed: [],
      pending: ['d7_retention'],
    });
  });

  it('first-test sample below 20 is pending as well', () => {
    const r = evaluateStageUnlock({ ...passing, firstTestResults: Array(19).fill(true) });
    expect(r).toMatchObject({ result: 'evaluation_pending', pending: ['first_test_mastery'] });
  });

  it('uses only the last 20 first-tested items', () => {
    const old = Array(30).fill(false);
    expect(
      evaluateStageUnlock({ ...passing, firstTestResults: [...old, ...Array(20).fill(true)] })
        .result,
    ).toBe('unlock');
  });

  it.each([
    ['core_green', { coreGreen: 31 }],
    ['d7_retention', { d7Correct: 16 }],
    [
      'first_test_mastery',
      { firstTestResults: [...Array(5).fill(false), ...Array(15).fill(true)] },
    ],
    ['backlog', { backlog: 11 }],
    ['practice_reviews', { formalPracticeReviews: 19 }],
  ] as const)('fails on %s just below threshold', (criterion, patch) => {
    expect(evaluateStageUnlock({ ...passing, ...patch })).toMatchObject({
      result: 'not_met',
      failed: [criterion],
    });
  });

  it('a real failure wins over a pending sample', () => {
    expect(evaluateStageUnlock({ ...passing, backlog: 12, d7Reviews: 3, d7Correct: 3 })).toEqual({
      result: 'not_met',
      failed: ['backlog'],
      pending: ['d7_retention'],
    });
  });

  it('Stage 6 is terminal', () => {
    expect(evaluateStageUnlock({ ...passing, stage: 6 })).toEqual({ result: 'terminal' });
  });

  it('rejects a pinned core set below 40 items', () => {
    expect(() => evaluateStageUnlock({ ...passing, coreItems: 39, coreGreen: 39 })).toThrow(/≥40/);
  });
});
