import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  GraphPaper,
  PenCircle,
  PenHatch,
  PenLine,
  PenProgressTrack,
  PenRect,
} from '../src/index.ts';

describe('React Pen primitives', () => {
  it('render decorative multi-pass paths, identical between renders (no shimmer)', () => {
    const svg = () => (
      <svg>
        <PenRect x={4} y={4} width={120} height={48} seed={11} />
        <PenLine x1={0} y1={60} x2={120} y2={60} seed={12} />
        <PenCircle cx={60} cy={100} r={19} seed={13} />
        <PenHatch shape={{ kind: 'circle', cx: 60, cy: 100, r: 19 }} seed={14} />
        <PenProgressTrack x={0} y={130} width={120} value={0.4} seed={15} />
      </svg>
    );
    const paths = () =>
      [...render(svg()).container.querySelectorAll('path')].map((p) => p.getAttribute('d'));
    expect(paths()).toEqual(paths()); // ті самі шляхи (id clipPath можуть відрізнятися)
    const first = render(svg()).container;
    expect(first.querySelectorAll('g[aria-hidden="true"] path').length).toBeGreaterThan(12);
    // жодних «ідеальних» видимих примітивів: rect/circle є лише в clipPath
    first
      .querySelectorAll('rect, circle')
      .forEach((el) => expect(el.closest('clipPath')).not.toBeNull());
  });

  it('GraphPaper uses a white background with an SVG grid tile, not a CSS gradient', () => {
    const { container } = render(<GraphPaper>x</GraphPaper>);
    const style = (container.firstChild as HTMLElement).style;
    expect(style.backgroundColor).toBe('rgb(255, 255, 255)');
    expect(style.backgroundImage).toContain('data:image/svg+xml');
    expect(style.backgroundImage).not.toContain('gradient');
  });
});
