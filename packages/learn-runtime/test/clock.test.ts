/** Active game clock і pause-aware таймери (Shared Contract v1.0 §8, §16; GAME-01 Catch Spec v1.5 §4.1). */
import { describe, expect, it } from 'vitest';
import { ActiveGameClock, ActiveTimers, DEFAULT_CLOCK_CONFIG } from '../src/index';

const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);

describe('ActiveGameClock', () => {
  it('параметри за замовчуванням — з Catch §4.1: крок ≤ 16.67 мс, дельта ≤ 50 мс', () => {
    expect(DEFAULT_CLOCK_CONFIG).toEqual({ maxSubstepMs: 16.67, maxFrameDeltaMs: 50 });
  });

  it('перший кадр лише відмічає відлік', () => {
    const clock = new ActiveGameClock();
    expect(clock.frame(1000)).toEqual([]);
    expect(clock.activeTimeMs).toBe(0);
  });

  it('звичайний кадр 60 Гц — один крок', () => {
    const clock = new ActiveGameClock();
    clock.frame(0);
    const steps = clock.frame(16);
    expect(steps).toEqual([16]);
    expect(clock.activeTimeMs).toBe(16);
  });

  it('довгий кадр ділиться на кроки ≤ 16.67 мс і обрізається до 50 мс', () => {
    const clock = new ActiveGameClock();
    clock.frame(0);
    const steps = clock.frame(40);
    expect(steps.every((s) => s <= 16.67)).toBe(true);
    expect(sum(steps)).toBeCloseTo(40, 9);
    const spike = clock.frame(40 + 1000);
    expect(spike).toHaveLength(3);
    expect(spike.every((s) => s <= 16.67)).toBe(true);
    expect(sum(spike)).toBeCloseTo(50, 9);
    expect(clock.activeTimeMs).toBeCloseTo(90, 9);
  });

  it('результат не залежить від частоти кадрів (dropped frames, Shared §16)', () => {
    const at60 = new ActiveGameClock();
    const at30 = new ActiveGameClock();
    let s60 = 0;
    let s30 = 0;
    at60.frame(0);
    at30.frame(0);
    for (let t = 1; t <= 120; t++) s60 += sum(at60.frame(t * (1000 / 60)));
    for (let t = 1; t <= 60; t++) s30 += sum(at30.frame(t * (1000 / 30)));
    expect(s60).toBeCloseTo(2000, 6);
    expect(s30).toBeCloseTo(2000, 6);
  });

  it('пауза зупиняє годинник; час паузи не наздоганяється після resume', () => {
    const clock = new ActiveGameClock();
    clock.frame(0);
    clock.frame(16);
    clock.suspend('manual_pause');
    expect(clock.frame(32)).toEqual([]);
    expect(clock.frame(10_000)).toEqual([]);
    clock.resume('manual_pause');
    expect(clock.frame(10_016)).toEqual([]);
    expect(clock.frame(10_032)).toEqual([16]);
    expect(clock.activeTimeMs).toBe(32);
  });

  it('прихована вкладка без кадрів: перший кадр після повернення не дає великого кроку', () => {
    const clock = new ActiveGameClock();
    clock.frame(0);
    clock.suspend('hidden');
    clock.resume('hidden');
    expect(clock.frame(60_000)).toEqual([]);
    expect(clock.activeTimeMs).toBe(0);
  });

  it('причини незалежні: годинник іде лише без жодної', () => {
    const clock = new ActiveGameClock();
    clock.suspend('hidden');
    clock.suspend('manual_pause');
    clock.resume('hidden');
    expect(clock.suspended).toBe(true);
    expect([...clock.suspendReasons]).toEqual(['manual_pause']);
    clock.frame(0);
    expect(clock.frame(16)).toEqual([]);
    clock.resume('manual_pause');
    expect(clock.suspended).toBe(false);
  });

  it('від’ємна дельта не відкочує час', () => {
    const clock = new ActiveGameClock();
    clock.frame(100);
    expect(clock.frame(50)).toEqual([]);
    expect(clock.activeTimeMs).toBe(0);
  });

  it('відхиляє некоректні параметри й timestamp', () => {
    expect(() => new ActiveGameClock({ maxSubstepMs: 0, maxFrameDeltaMs: 50 })).toThrow(RangeError);
    expect(() => new ActiveGameClock({ maxSubstepMs: 20, maxFrameDeltaMs: 10 })).toThrow(
      RangeError,
    );
    expect(() => new ActiveGameClock().frame(Number.NaN)).toThrow(RangeError);
  });
});

describe('ActiveTimers', () => {
  it('таймер спрацьовує за активним часом і зберігає залишок через паузу', () => {
    const clock = new ActiveGameClock();
    const timers = new ActiveTimers<'feedback'>();
    clock.frame(0);
    timers.start('feedback', 350, clock.activeTimeMs); // Catch §8: correct platform flash = 350 ms
    for (let t = 1; t <= 12; t++) clock.frame(t * 16); // 192 мс
    expect(timers.collectDue(clock.activeTimeMs)).toEqual([]);
    expect(timers.remaining('feedback', clock.activeTimeMs)).toBe(158);
    clock.suspend('background');
    clock.frame(100_000);
    clock.resume('background');
    clock.frame(100_016);
    expect(timers.remaining('feedback', clock.activeTimeMs)).toBe(158);
    let fired: string[] = [];
    for (let t = 2; fired.length === 0; t++) {
      clock.frame(100_000 + t * 16);
      fired = timers.collectDue(clock.activeTimeMs);
    }
    expect(fired).toEqual(['feedback']);
    expect(clock.activeTimeMs).toBeGreaterThanOrEqual(350);
    expect(clock.activeTimeMs).toBeLessThan(350 + 16);
    expect(timers.has('feedback')).toBe(false);
  });

  it('детермінований порядок: за дедлайном, при рівності — за id', () => {
    const timers = new ActiveTimers();
    timers.start('zeta', 100, 0);
    timers.start('alpha', 100, 0);
    timers.start('mid', 50, 0);
    expect(timers.collectDue(100)).toEqual(['mid', 'alpha', 'zeta']);
  });

  it('cancel і перезапуск', () => {
    const timers = new ActiveTimers();
    timers.start('a', 100, 0);
    timers.cancel('a');
    expect(timers.collectDue(1000)).toEqual([]);
    timers.start('a', 100, 0);
    timers.start('a', 300, 0);
    expect(timers.collectDue(150)).toEqual([]);
    expect(timers.collectDue(300)).toEqual(['a']);
    expect(timers.remaining('a', 0)).toBeNull();
    expect(() => timers.start('a', -1, 0)).toThrow(RangeError);
  });
});
