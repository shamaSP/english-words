import { describe, expect, it } from 'vitest';
import { wordWheelsLevelTimeMs } from './WordWheelsDemo';

describe('Словесні кола: час на рівень (D-50)', () => {
  it('90 → 30 с кроком 10, далі 25, 20, потім 15 с', () => {
    const secs = Array.from({ length: 14 }, (_, i) => wordWheelsLevelTimeMs(i + 1) / 1000);
    expect(secs).toEqual([90, 80, 70, 60, 50, 40, 30, 25, 20, 15, 15, 15, 15, 15]);
  });
});
