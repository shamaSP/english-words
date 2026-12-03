// Спільні хелпери геометрії для pen-піктограм (DS v1.3 §9A).
import { mirrorX, type PenLayer } from '../../../../packages/content-tools/src/media/pen.ts';

/** Шар і його дзеркальна копія відносно x = 48. */
export const pair = (l: PenLayer): PenLayer[] => {
  const m = { ...l } as Record<string, unknown>;
  for (const k of ['d', 'hatch', 'fill'] as const)
    if (typeof m[k] === 'string') m[k] = mirrorX(m[k] as string);
  return [l, m as PenLayer];
};

/** «Хмарка» з n горбків по еліпсу (вовна, крона). */
export const fleece = (cx: number, cy: number, rx: number, ry: number, n: number, k = 1.22) => {
  const p = (a: number, s: number) =>
    `${(cx + rx * s * Math.cos(a)).toFixed(1)} ${(cy + ry * s * Math.sin(a)).toFixed(1)}`;
  let d = `M${p(0, 1)}`;
  for (let i = 0; i < n; i++) {
    const am = ((i + 0.5) * 2 * Math.PI) / n;
    const a1 = ((i + 1) * 2 * Math.PI) / n;
    d += ` Q${p(am, k)} ${p(a1, 1)}`;
  }
  return d + ' Z';
};
