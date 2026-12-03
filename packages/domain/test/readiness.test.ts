import { describe, expect, it } from 'vitest';
import { isReadyForTest, readinessGaps } from '../src/readiness';

const ready = { total: 6, enLed: 2, uaLed: 2, audio: 1, visual: 1, distinctGames: 2 };
const media = { hasAudio: true, hasImage: true };

describe('readiness §8.5', () => {
  it('усі умови виконано → готове', () => {
    expect(isReadyForTest(ready, media)).toBe(true);
  });

  it('кожна умова окремо блокує готовність', () => {
    expect(readinessGaps({ ...ready, total: 5 }, media)).toEqual(['exposures']);
    expect(readinessGaps({ ...ready, enLed: 1 }, media)).toEqual(['en_led']);
    expect(readinessGaps({ ...ready, uaLed: 1 }, media)).toEqual(['ua_led']);
    expect(readinessGaps({ ...ready, audio: 0 }, media)).toEqual(['audio']);
    expect(readinessGaps({ ...ready, visual: 0 }, media)).toEqual(['visual']);
    expect(readinessGaps({ ...ready, distinctGames: 1 }, media)).toEqual(['game_diversity']);
  });

  it('AUDIO / IMAGE не вимагаються, якщо в item їх немає', () => {
    expect(
      isReadyForTest({ ...ready, audio: 0, visual: 0 }, { hasAudio: false, hasImage: false }),
    ).toBe(true);
  });

  it('картка + Catch + Pop Rush = 5 < 6 — не готове (ADR-0009, D-18)', () => {
    const c = { total: 5, enLed: 2, uaLed: 2, audio: 0, visual: 0, distinctGames: 2 };
    expect(readinessGaps(c, { hasAudio: false, hasImage: false })).toEqual(['exposures']);
  });
});
