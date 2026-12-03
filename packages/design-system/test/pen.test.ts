/** Design System v1.3 §7–9: детермінованість, параметри проходів, «не ідеальна» геометрія. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CIRCLE_PASSES,
  circleStroke,
  color,
  graphPaperTileSvg,
  gridLines,
  hatchStrokes,
  breathePoints,
  inkChunks,
  inkPoints,
  lineStroke,
  PEN_PASSES,
  rectStrokes,
  seedFrom,
  space,
  toPathData,
} from '../src/index.ts';

describe('pen geometry (§8)', () => {
  it('§8.2: deterministic and seeded — same seed same line, different seed different line', () => {
    const a = toPathData(lineStroke({ x: 0, y: 0 }, { x: 200, y: 0 }, 42));
    expect(toPathData(lineStroke({ x: 0, y: 0 }, { x: 200, y: 0 }, 42))).toBe(a);
    expect(toPathData(lineStroke({ x: 0, y: 0 }, { x: 200, y: 0 }, 43))).not.toBe(a);
  });

  it('DS-08 L1–L3 (level 2.5): hand irregularity stays within ~±8 LU, ends overshoot ≤ 9 LU', () => {
    for (let seed = 1; seed < 200; seed++) {
      const pts = inkPoints({ x: 0, y: 50 }, { x: 300, y: 50 }, seed);
      for (const p of pts) expect(Math.abs(p.y - 50)).toBeLessThanOrEqual(8);
      expect(Math.abs(pts[0].x)).toBeLessThan(6);
      expect(Math.abs(pts.at(-1)!.x - 300)).toBeLessThan(9);
    }
  });

  it('DS-08 L1: short strokes (icons) scale the hand down', () => {
    for (let seed = 1; seed < 50; seed++) {
      const pts = inkPoints({ x: 0, y: 0 }, { x: 10, y: 0 }, seed);
      for (const p of pts) expect(Math.abs(p.y)).toBeLessThanOrEqual(2);
    }
  });

  it('DS-08 F8: breathing keeps the same line within the role amplitude', () => {
    const pts = inkPoints({ x: 0, y: 0 }, { x: 200, y: 0 }, 5);
    const b = breathePoints(pts, 11, 1.2);
    expect(b).toHaveLength(pts.length);
    b.forEach((p, i) => expect(Math.hypot(p.x - pts[i].x, p.y - pts[i].y)).toBeLessThan(2.4));
    expect(breathePoints(pts, 11, 1.2)).toEqual(b);
  });

  it('DS-08 L4: pressure varies along the stroke', () => {
    const c = inkChunks(inkPoints({ x: 0, y: 0 }, { x: 200, y: 0 }, 3), 3, 2);
    expect(new Set(c.map((x) => x.width)).size).toBeGreaterThan(1);
    expect(Math.max(...c.map((x) => x.width))).toBeLessThanOrEqual(2 * 1.25);
  });

  it('§2/§5: a visible line is never mathematically straight', () => {
    const pts = inkPoints({ x: 0, y: 0 }, { x: 120, y: 0 }, 7);
    expect(new Set(pts.map((p) => p.y.toFixed(3))).size).toBeGreaterThan(3);
  });

  it('§8.1: three passes — 1.0×/72 %, ~0.58×/22 %, ~0.40×/12 %; ghost offset opposite to B', () => {
    expect(PEN_PASSES.map((p) => [p.widthFactor, p.opacity])).toEqual([
      [1, 0.72],
      [0.58, 0.22],
      [0.4, 0.12],
    ]);
    expect(Math.sign(PEN_PASSES[1].dx)).toBe(-Math.sign(PEN_PASSES[2].dx));
    expect(CIRCLE_PASSES).toHaveLength(2);
  });

  it('§8.4: rectangle = four separate strokes with small corner overshoot', () => {
    const s = rectStrokes(10, 10, 100, 40, 5);
    expect(s).toHaveLength(4);
    expect(s[0].points[0].x).toBeLessThan(10);
  });

  it('§8.5: circle radius is uneven but bounded', () => {
    const c = circleStroke(0, 0, 20, 9);
    const radii = c.points.map((p) => Math.hypot(p.x, p.y));
    expect(Math.max(...radii) - Math.min(...radii)).toBeGreaterThan(0.2);
    for (const r of radii) expect(Math.abs(r - 20)).toBeLessThanOrEqual(2.8);
  });

  it('§9: hatch is ~45° with ~6 LU spacing and deterministic', () => {
    const h = hatchStrokes({ x: 0, y: 0, width: 40, height: 40 }, 3);
    expect(h.length).toBeGreaterThan(6);
    const [a, b] = [h[0].points[0], h[0].points.at(-1)!];
    const angle = (Math.atan2(-(b.y - a.y), b.x - a.x) * 180) / Math.PI;
    expect(Math.abs(angle - 45)).toBeLessThan(3);
    expect(
      hatchStrokes({ x: 0, y: 0, width: 40, height: 40 }, 3).map((s) => toPathData(s)),
    ).toEqual(h.map((s) => toPathData(s)));
  });

  it('§7.3: grid lines are regular in step but not perfectly straight', () => {
    const lines = gridLines(64, 64, 8, 7, 0.4);
    expect(lines).toHaveLength(16);
    expect(lines.some((l) => l.x1 !== l.x2 && l.x1 < 1)).toBe(true);
    for (const l of lines) expect(l.opacity).toBeGreaterThan(0.6);
    expect(graphPaperTileSvg()).toContain(color.grid);
  });

  it('seedFrom is stable', () => {
    expect(seedFrom('button-primary')).toBe(seedFrom('button-primary'));
    expect(seedFrom('a')).not.toBe(seedFrom('b'));
  });
});

describe('tokens (§7)', () => {
  it('tokens.css matches tokens.ts', () => {
    const css = readFileSync(join(__dirname, '../src/tokens.css'), 'utf8').toLowerCase();
    expect(css).toContain(`--ink-primary: ${color.ink.toLowerCase()}`);
    expect(css).toContain(`--paper-primary: ${color.paper.toLowerCase()}`);
    expect(css).toContain(`--grid-primary: ${color.grid.toLowerCase()}`);
    space.forEach((v, i) => expect(css).toContain(`--space-${i}: ${v}px`));
    expect(css).toContain('prefers-reduced-motion');
  });
});
