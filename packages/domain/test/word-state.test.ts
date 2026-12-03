import { describe, expect, it } from 'vitest';
import {
  WORD_STATES,
  type WordEvent,
  type WordProgress,
  type WordState,
  applyWordEvent,
  mapSchedulerGrade,
  newWordProgress,
} from '../src';

const T0 = Date.UTC(2026, 10, 4);
const p = (state: WordState): WordProgress => ({ ...newWordProgress(), state });

describe('mapSchedulerGrade (ТЗ v1.2 §20.12)', () => {
  it.each([
    [{ outcome: 'incorrect' } as const, 'again'],
    [{ outcome: 'timeout' } as const, 'again'],
    [{ outcome: 'correct' } as const, 'good'],
    [{ outcome: 'correct', softError: true } as const, 'hard'],
    [{ outcome: 'correct', responseMs: 8500, appliedLimitMs: 10000 } as const, 'hard'],
    [{ outcome: 'correct', responseMs: 8499, appliedLimitMs: 10000 } as const, 'good'],
    [{ outcome: 'correct', responseMs: 60000, appliedLimitMs: null } as const, 'good'], // untimed
  ])('%o → %s', (answer, grade) => {
    expect(mapSchedulerGrade(answer)).toBe(grade);
  });

  it('never auto-assigns Easy', () => {
    expect(mapSchedulerGrade({ outcome: 'correct', responseMs: 1, appliedLimitMs: 10000 })).toBe(
      'good',
    );
  });
});

describe('StudentWordState transitions (ТЗ v1.2 §20.4)', () => {
  it('walks the happy path NEW → LEARNING → READY_FOR_TEST → GREEN', () => {
    let s = newWordProgress();
    for (const e of [
      { type: 'LEARNING_ITEM_INTRODUCED' },
      { type: 'READINESS_MET' },
      { type: 'TEST_CYCLE_PASSED', at: T0 },
    ] as const) {
      const r = applyWordEvent(s, e);
      if (!r.ok) throw new Error(r.error);
      s = r.next;
    }
    expect(s.state).toBe('green');
  });

  it('GREEN + correct stays GREEN with Good/Hard', () => {
    const r = applyWordEvent(p('green'), {
      type: 'PRACTICE_ANSWER',
      answer: { outcome: 'correct', softError: true },
      at: T0,
    });
    expect(r.ok && [r.next.state, r.grade]).toEqual(['green', 'hard']);
  });

  it('YELLOW + correct → GREEN', () => {
    const r = applyWordEvent(p('yellow'), {
      type: 'PRACTICE_ANSWER',
      answer: { outcome: 'correct' },
      at: T0,
    });
    expect(r.ok && [r.next.state, r.grade]).toEqual(['green', 'good']);
  });

  it('FALLEN path: one correct answer does not restore GREEN (EC-WORD-005)', () => {
    const r = applyWordEvent(p('fallen'), {
      type: 'PRACTICE_ANSWER',
      answer: { outcome: 'correct' },
      at: T0,
    });
    expect(r).toEqual({ ok: false, error: 'INVALID_TRANSITION' });
  });

  it('FALLEN recovery needs 2 distinct channels; fall_count is preserved', () => {
    const s = { ...p('ready_for_retest'), fallCount: 2 };
    expect(
      applyWordEvent(s, { type: 'RETEST_REQUIRED_CHANNELS_PASS', passedChannels: ['A', 'A'] }),
    ).toEqual({
      ok: false,
      error: 'INSUFFICIENT_RECOVERY_CHANNELS',
    });
    const r = applyWordEvent(s, {
      type: 'RETEST_REQUIRED_CHANNELS_PASS',
      passedChannels: ['A', 'B'],
    });
    expect(r.ok && [r.next.state, r.next.fallCount, r.grade]).toEqual(['green', 2, 'good']);
  });

  it('RETEST fail returns to RELEARNING with weak channels', () => {
    const r = applyWordEvent(p('ready_for_retest'), { type: 'RETEST_FAIL', weakChannels: ['B'] });
    expect(r.ok && [r.next.state, r.next.weakChannels]).toEqual(['relearning', ['B']]);
  });

  it('no other direct transition reaches GREEN (§20.4 explicit exception is Assessment only)', () => {
    const toGreen: WordEvent[] = [
      { type: 'TEST_CYCLE_PASSED', at: T0 },
      { type: 'PRACTICE_ANSWER', answer: { outcome: 'correct' }, at: T0 },
      { type: 'CONFIRMATION_ANSWER', answer: { outcome: 'correct' }, otherItemsSinceSuspect: 5 },
      { type: 'RETEST_REQUIRED_CHANNELS_PASS', passedChannels: ['A', 'B'] },
    ];
    const allowedFrom: Record<string, WordState[]> = {
      TEST_CYCLE_PASSED: ['ready_for_test'],
      PRACTICE_ANSWER: ['green', 'yellow'],
      CONFIRMATION_ANSWER: ['suspect'],
      RETEST_REQUIRED_CHANNELS_PASS: ['ready_for_retest'],
    };
    for (const e of toGreen) {
      for (const state of WORD_STATES) {
        const r = applyWordEvent(p(state), e);
        expect(r.ok, `${e.type} from ${state}`).toBe(allowedFrom[e.type].includes(state));
      }
    }
  });
});
