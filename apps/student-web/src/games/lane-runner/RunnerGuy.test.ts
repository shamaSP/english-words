import { describe, expect, it } from 'vitest';
import { FX_TIMING, fxFade } from '@ew/design-system';
import { sideStep } from './LaneRunnerDemo';
import { RUNNER_HOP_LU, RUNNER_IDLE_AFTER_MS, backPose, type RunnerGuyState } from './RunnerGuy';

const base: RunnerGuyState = {
  t: 500,
  running: true,
  laneChangeAt: 0,
  moveDir: 0,
  moveP: 1,
  landAt: -1e9,
  cheerAt: -1e9,
};

describe('бігун спиною до гравця (власник 24.11)', () => {
  it('біжить: ноги по черзі підлітають назад (видно підошву), руки навперехрест', () => {
    const a = backPose({ ...base, t: 80 });
    expect(a.mode).toBe('run');
    expect(a.leftSole).toBeGreaterThan(0.5);
    expect(a.rightSole).toBe(0);
    expect(a.leftFoot[1]).toBeLessThan(-3);
    expect(a.leftHand[1]).toBeGreaterThan(a.rightHand[1]);
    const b = backPose({ ...base, t: 80 + 165 });
    expect(b.rightSole).toBeGreaterThan(0.5);
    expect(b.leftSole).toBe(0);
  });

  it('перебіжка — стрибок по дузі з нахилом у бік руху, руки вгору; приземлення — присідання', () => {
    const top = backPose({ ...base, moveDir: 1, moveP: 0.5 });
    expect(top.mode).toBe('jump');
    expect(top.lift).toBeCloseTo(RUNNER_HOP_LU);
    expect(top.lean).toBeGreaterThan(8);
    expect(top.leftHand[1]).toBeLessThan(-35);
    expect(backPose({ ...base, moveDir: -1, moveP: 0.5 }).lean).toBeLessThan(-8);
    const land = backPose({ ...base, t: 1000, landAt: 915 });
    expect(land.lift).toBe(0);
    expect(land.sy).toBeLessThan(0.9);
  });

  it('довго в одній смузі — піднімає голову й махає на бігу; після забігу — стоїть і махає', () => {
    const t = RUNNER_IDLE_AFTER_MS + 300;
    const w = backPose({ ...base, t });
    expect(w.waving).toBe(true);
    expect(w.headUp).toBe(true);
    expect(w.mode).toBe('run');
    expect(backPose({ ...base, t, laneChangeAt: t - 200 }).waving).toBe(false);
    expect(backPose({ ...base, t: RUNNER_IDLE_AFTER_MS + 2000 }).waving).toBe(false);
    const done = backPose({ ...base, running: false, t: 300 });
    expect(done.mode).toBe('stand');
    expect(done.waving).toBe(true);
  });

  it('правильна відповідь — руки вгору; reduced motion — статично', () => {
    const c = backPose({ ...base, t: 1200, cheerAt: 1000 });
    expect(c.cheering).toBe(true);
    expect(c.leftHand[1]).toBeLessThan(-35);
    const rm = backPose({ ...base, t: 80, moveDir: 1, moveP: 0.5, reducedMotion: true });
    expect([rm.lift, rm.lean, rm.leftSole, rm.rightSole]).toEqual([0, 0, 0, 0]);
    expect(backPose({ ...base, t: RUNNER_IDLE_AFTER_MS + 300, reducedMotion: true }).waving).toBe(
      false,
    );
  });
});

describe('плавна перебіжка (власник 24.11)', () => {
  it('ті самі початок і кінець, повільно на старті й у кінці', () => {
    expect(sideStep(100, 200, 100)).toMatchObject({ x: 100, dir: 1 });
    expect(sideStep(100, 200, 200)).toMatchObject({ x: 200, dir: 0, p: 1 });
    expect(sideStep(100, 200, 150).x).toBeCloseTo(150);
    expect(sideStep(100, 200, 110).x).toBeLessThan(110);
    expect(sideStep(100, 200, 190).x).toBeGreaterThan(190);
    expect(sideStep(200, 100, 150).dir).toBe(-1);
    expect(sideStep(100, 200, 110, true).x).toBe(110);
  });
});

describe('ефекти доходять до кінця й згасають (власник 19.11)', () => {
  it('fxFade: видно повністю, наприкінці плавно до 0', () => {
    expect(fxFade(0, FX_TIMING.correct)).toBe(1);
    expect(fxFade(FX_TIMING.correct - 300, FX_TIMING.correct)).toBe(1);
    const mid = fxFade(FX_TIMING.correct - 100, FX_TIMING.correct);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
    expect(fxFade(FX_TIMING.correct, FX_TIMING.correct)).toBe(0);
    // Галочка й промені FxCorrect дограють до ~480 мс — до згасання.
    expect(FX_TIMING.correct - 200).toBeGreaterThanOrEqual(480);
  });
});
