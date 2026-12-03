import type { CatchFallingObject } from '@ew/learn-runtime';
import { describe, expect, it } from 'vitest';
import { CatchSceneMotion, GHOST_MS, fadeIn, fadeOut, ghostFrame } from './scene-motion';

const obj = (id: string, x = 100): CatchFallingObject =>
  ({
    object_id: id,
    spawn_sequence: 1,
    round_index: 1,
    kind: 'target',
    modality: 'text',
    learning_item_id: 'i1',
    text: 'cat',
    pictogram_id: null,
    centerX: x,
    spawnCenterY: -8,
    visualWidth: 60,
    visualHeight: 30,
    speedLuPerS: 150,
    spawnTimeMs: 0,
    crossingTimeMs: 1000,
  }) as unknown as CatchFallingObject;

const step = (
  m: CatchSceneMotion,
  now: number,
  objs: { o: CatchFallingObject; y: number }[],
  phase = 'ACTIVE_PLAY' as const,
  left = 139,
  reduced = false,
) => m.update(now, phase, objs, left, 112, 536, reduced);

describe('Catch scene motion (Catch §4.4, §8 — лише рендер)', () => {
  it('caught object fades into the platform instead of vanishing', () => {
    const m = new CatchSceneMotion('a1');
    const o = obj('o1');
    step(m, 0, [{ o, y: 540 }]);
    m.onEvent({
      type: 'object_caught',
      at: 10,
      object_id: 'o1',
      outcome: 'correct',
      progress_before: 40,
      progress_after: 50,
      crossing_time: 10,
    });
    const mid = step(m, 16, []);
    expect(mid.ghosts).toHaveLength(1);
    expect(mid.ghosts[0]!.kind).toBe('correct');
    const later = step(m, 16 + GHOST_MS.correct / 2, []);
    expect(later.ghosts[0]!.opacity).toBeLessThan(1);
    expect(later.ghosts[0]!.scale).toBeLessThan(1);
    expect(step(m, 16 + GHOST_MS.correct + 1, []).ghosts).toHaveLength(0);
  });

  it('missed object keeps falling at its own speed while fading', () => {
    const m = new CatchSceneMotion('a1');
    const o = obj('o2');
    step(m, 0, [{ o, y: 552 }]);
    m.onEvent({
      type: 'object_missed',
      at: 5,
      object_id: 'o2',
      object_type: 'text',
      correct: false,
      crossing_time: 5,
    });
    step(m, 10, []);
    const f = step(m, 110, []).ghosts[0]!;
    expect(f.kind).toBe('missed');
    expect(f.y).toBeCloseTo(552 + 150 * 0.1, 5);
  });

  it('objects left on the field at round end are cleared with a fade (300 ms transition)', () => {
    const m = new CatchSceneMotion('a1');
    step(m, 0, [
      { o: obj('a'), y: 100 },
      { o: obj('b', 200), y: 300 },
    ]);
    const r = step(m, 16, [], 'ROUND_SUCCESS' as never);
    expect(r.ghosts.map((g) => g.kind)).toEqual(['cleared', 'cleared']);
    expect(GHOST_MS.cleared).toBeLessThanOrEqual(300);
  });

  it('reduced motion: no ghosts, platform not smoothed', () => {
    const m = new CatchSceneMotion('a1');
    step(m, 0, [{ o: obj('a'), y: 100 }], 'ACTIVE_PLAY', 10, true);
    const r = step(m, 16, [], 'ROUND_TRANSITION' as never, 139, true);
    expect(r.ghosts).toHaveLength(0);
    expect(r.platformLeft).toBe(139);
  });

  it('during play the platform is drawn exactly where the logic has it', () => {
    const m = new CatchSceneMotion('a1');
    step(m, 0, [], 'ACTIVE_PLAY', 10);
    expect(step(m, 16, [], 'ACTIVE_PLAY', 250).platformLeft).toBe(250);
  });

  it('between rounds the platform glides back to centre instead of jumping', () => {
    const m = new CatchSceneMotion('a1');
    step(m, 0, [], 'ACTIVE_PLAY', 10);
    const a = step(m, 16, [], 'ROUND_INTRO' as never, 139).platformLeft;
    expect(a).toBeGreaterThan(10);
    expect(a).toBeLessThan(139);
    expect(step(m, 1000, [], 'ROUND_INTRO' as never, 139).platformLeft).toBe(139);
  });

  it('fade helpers are bounded and monotonic', () => {
    expect(fadeIn(0)).toBe(0);
    expect(fadeIn(10_000)).toBe(1);
    expect(fadeOut(0)).toBe(1);
    expect(fadeOut(10_000)).toBe(0);
    expect(
      ghostFrame({ o: obj('x'), y: 0, kind: 'wrong', at: 0 }, GHOST_MS.wrong, 0, 0),
    ).toBeNull();
  });
});
