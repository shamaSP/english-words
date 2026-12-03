import { act, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Motion, motionClass, motionDuration, PageTransition, usePresence } from '../src/index.ts';

// без коментарів: перевіряємо правила, а не пояснення до них
const css = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../src/motion.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');

function stubReducedMotion(reduce: boolean) {
  vi.stubGlobal(
    'matchMedia',
    (q: string) => ({ matches: reduce && q.includes('reduce'), media: q }) as MediaQueryList,
  );
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('motion.css (DS v1.3 §10)', () => {
  it('defines every shared pattern as a class', () => {
    Object.values(motionClass).forEach((c) => expect(css).toContain(`.${c}`));
  });

  it('never uses `transition: all` and only token durations', () => {
    expect(css).not.toMatch(/transition:\s*all/);
    // жодних «голих» тривалостей у animation/transition — лише var(--motion-*)
    const timed = css.match(/^\s*(animation|transition)[^:]*:[^;]+;/gm) ?? [];
    timed
      .filter((l) => !/:\s*none/.test(l) && !/animation-delay/.test(l))
      .forEach((l) => expect(l).toMatch(/var\(--motion-/));
    expect(css.replace('--motion-stagger-step: 40ms', '')).not.toMatch(/\b\d+m?s\b/);
  });

  it('switches every pattern off under prefers-reduced-motion', () => {
    const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    Object.values(motionClass).forEach((c) => expect(reduced).toContain(`.${c}`));
  });

  it('has no shadows, glow or gradients (§5)', () => {
    expect(css).not.toMatch(/box-shadow|drop-shadow|gradient|filter:/);
  });
});

describe('Motion', () => {
  it('adds the pattern class and the stagger index', () => {
    render(
      <Motion pattern="enter" index={3} className="x" data-testid="m">
        hi
      </Motion>,
    );
    const el = screen.getByTestId('m');
    expect(el).toHaveClass('ew-motion-enter', 'x');
    expect(el.style.getPropertyValue('--ew-motion-index')).toBe('3');
  });

  it('PageTransition swaps content immediately on route change', () => {
    const { rerender } = render(<PageTransition routeKey="home">HOME</PageTransition>);
    rerender(<PageTransition routeKey="games">GAMES</PageTransition>);
    expect(screen.queryByText('HOME')).toBeNull();
    expect(screen.getByText('GAMES')).toHaveClass('ew-motion-enter');
  });
});

function Presence({ open }: { open: boolean }) {
  const { mounted, phase } = usePresence(open);
  return mounted ? <p data-phase={phase}>panel</p> : null;
}

describe('usePresence — motion does not own state', () => {
  it('keeps the element for the exit duration, then unmounts by timer', () => {
    vi.useFakeTimers();
    stubReducedMotion(false);
    const { rerender } = render(<Presence open />);
    rerender(<Presence open={false} />);
    expect(screen.getByText('panel')).toHaveAttribute('data-phase', 'exiting');
    act(() => void vi.advanceTimersByTime(motionDuration.exit));
    expect(screen.queryByText('panel')).toBeNull();
  });

  it('unmounts at once under reduced motion', () => {
    stubReducedMotion(true);
    const { rerender } = render(<Presence open />);
    rerender(<Presence open={false} />);
    expect(screen.queryByText('panel')).toBeNull();
  });

  it('re-opening during exit shows the element again without a gap', () => {
    vi.useFakeTimers();
    stubReducedMotion(false);
    const { rerender } = render(<Presence open />);
    rerender(<Presence open={false} />);
    rerender(<Presence open />);
    act(() => void vi.advanceTimersByTime(motionDuration.exit * 2));
    expect(screen.getByText('panel')).toHaveAttribute('data-phase', 'entering');
  });
});
