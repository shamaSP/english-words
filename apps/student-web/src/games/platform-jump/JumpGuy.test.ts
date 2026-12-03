import { describe, expect, it } from 'vitest';
import { guyPose, type GuyState } from './JumpGuy';

const base: GuyState = {
  t: 1000,
  vx: 0,
  vy: 0,
  grounded: true,
  landAt: -1e9,
  cheerAt: -1e9,
  facing: 1,
};

describe('персонаж Platform Jump (власник 19.11)', () => {
  it('пози за станом гравця: стоїть, біжить, летить угору, падає', () => {
    expect(guyPose(base).mode).toBe('idle');
    expect(guyPose({ ...base, vx: 200 }).mode).toBe('run');
    expect(guyPose({ ...base, grounded: false, vy: 300 }).mode).toBe('rise');
    expect(guyPose({ ...base, grounded: false, vy: -100 }).mode).toBe('fall');
    // Угору — руки над головою, тіло витягується.
    const rise = guyPose({ ...base, grounded: false, vy: 300 });
    expect(rise.rightArm[1][1]).toBeLessThan(-38);
    expect(rise.sy).toBeGreaterThan(1);
  });

  it('стоїть — раз на 4 с махає рукою; з reduced motion не махає й не дихає', () => {
    expect(guyPose({ ...base, t: 1000 }).waving).toBe(false);
    const wave = guyPose({ ...base, t: 3500 });
    expect(wave.waving).toBe(true);
    expect(wave.rightArm[1][1]).toBeLessThan(-38);
    const rm = guyPose({ ...base, t: 3500, reducedMotion: true });
    expect(rm.waving).toBe(false);
    expect(rm.bob).toBe(0);
  });

  it('приземлення — присідання; правильна відповідь — радіє (обидві руки вгору)', () => {
    const land = guyPose({ ...base, t: 1080, landAt: 1000 });
    expect(land.sy).toBeLessThan(1);
    expect(land.sx).toBeGreaterThan(1);
    expect(guyPose({ ...base, t: 1400, landAt: 1000 }).sy).toBe(1);
    const cheer = guyPose({ ...base, t: 1200, cheerAt: 1000 });
    expect(cheer.cheering).toBe(true);
    expect(cheer.leftArm[1][1]).toBeLessThan(-38);
    expect(cheer.rightArm[1][1]).toBeLessThan(-38);
    expect(guyPose({ ...base, t: 2000, cheerAt: 1000 }).cheering).toBe(false);
  });
});
