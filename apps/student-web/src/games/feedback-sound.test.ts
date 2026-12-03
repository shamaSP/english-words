/** План 1.1: звук помилки / правильної відповіді — синтез Web Audio, підкоряється перемикачу звуку. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const oscillators: { freq: number[] }[] = [];
class FakeCtx {
  state = 'running';
  currentTime = 0;
  destination = {};
  resume = () => Promise.resolve();
  createOscillator() {
    const o = {
      freq: [] as number[],
      type: '',
      frequency: { setValueAtTime: (f: number) => o.freq.push(f) },
      connect: (g: unknown) => g,
      start: () => undefined,
      stop: () => undefined,
    };
    oscillators.push(o);
    return o;
  }
  createGain() {
    const ramp = () => undefined;
    return {
      gain: { setValueAtTime: ramp, exponentialRampToValueAtTime: ramp },
      connect: (d: unknown) => d,
    };
  }
}

beforeEach(() => {
  oscillators.length = 0;
  vi.resetModules();
  vi.stubGlobal('AudioContext', FakeCtx);
  localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe('playFeedback', () => {
  it('plays two falling tones for a wrong answer and a rising ding for a right one', async () => {
    const { playFeedback } = await import('./game-audio');
    playFeedback('wrong');
    expect(oscillators.map((o) => o.freq[0])).toEqual([330, 220]);
    playFeedback('right');
    expect(oscillators.slice(2).map((o) => o.freq[0])).toEqual([880, 1318.5]);
  });

  it('stays silent when the sound is switched off', async () => {
    const { playFeedback, setGameSoundOn } = await import('./game-audio');
    setGameSoundOn(false);
    playFeedback('wrong');
    expect(oscillators).toHaveLength(0);
  });
});
