import { describe, expect, it } from 'vitest';
import { placeLiteracy } from '../src';

describe('literacy placement (ТЗ v1.2 §7.6.1)', () => {
  it('TV-28: Step A 3/3, Step B 1/3 → emerging_reader', () => {
    expect(placeLiteracy([true, true, true], [true, false, false])).toMatchObject({
      kind: 'placed',
      literacyMode: 'emerging_reader',
      evidence: { stepACorrect: 3, stepBCorrect: 1 },
    });
  });
  it('Step A < 2/3 → pre_reader without Step B', () => {
    expect(placeLiteracy([true, false, false])).toMatchObject({ literacyMode: 'pre_reader' });
  });
  it('Step A 2/3 asks for Step B; B 2/3 → independent_reader', () => {
    expect(placeLiteracy([true, true, false])).toEqual({ kind: 'need_step_b' });
    expect(placeLiteracy([true, true, false], [true, false, true])).toMatchObject({
      literacyMode: 'independent_reader',
    });
  });
  it('rejects a wrong number of trials', () => {
    expect(() => placeLiteracy([true, true])).toThrow(RangeError);
  });
});
