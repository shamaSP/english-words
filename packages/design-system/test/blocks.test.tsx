import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MARKER,
  AppShell,
  chrome,
  SketchChrome,
  Button,
  IconButton,
  leafSlots,
  NavCard,
  radius,
  roundRectStrokes,
  StepDots,
  tint,
  toPathData,
  Tree,
  treeBranches,
} from '../src/index.ts';

afterEach(cleanup);

const here = dirname(fileURLToPath(import.meta.url));
const read = (f: string) => readFileSync(join(here, '../src', f), 'utf8').toLowerCase();

describe('DS v1.4 tokens (D-16, DS-07)', () => {
  it('tokens.css matches tokens.ts', () => {
    const css = read('tokens.css');
    expect(css).toContain(`--tint-green: ${tint.green.toLowerCase()}`);
    expect(css).toContain(`--tint-yellow: ${tint.yellow.toLowerCase()}`);
    expect(css).toContain(`--tint-blue: ${tint.blue.toLowerCase()}`);
    expect(css).toContain(`--paper-note: ${tint.note.toLowerCase()}`);
    expect(css).toContain(`--tint-mint: ${tint.mint.toLowerCase()}`);
    expect(css).toContain(`--radius-card: ${radius.card}px`);
    expect(css).toContain(`--radius-button: ${radius.button}px`);
  });

  it('blocks.css draws no CSS borders, radii, shadows or gradients (§5)', () => {
    const css = read('blocks.css').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).not.toMatch(/border-radius|box-shadow|gradient|\bborder:\s*[1-9]/);
  });
});

describe('SketchChrome (double outline from the PNGs)', () => {
  it('DS-08: marker tone (no solid tint plate), inner accent and outer ink; yellow outer is dashed', () => {
    const { container, rerender } = render(
      <svg>
        <SketchChrome width={200} height={80} radius={8} tint="green" seed={3} />
      </svg>,
    );
    const strokes = [...container.querySelectorAll('[stroke]')].map((p) =>
      p.getAttribute('stroke'),
    );
    expect(strokes).toContain(chrome.green.outer);
    expect(strokes).toContain(chrome.green.inner);
    expect(container.querySelector(`path[fill="${tint.green}"]`)).toBeNull();
    expect(strokes).toContain(MARKER.green.color);
    expect(container.querySelector('[stroke-dasharray="5 4"]')).toBeNull();
    rerender(
      <svg>
        <SketchChrome width={200} height={80} radius={8} tint="yellow" seed={3} />
      </svg>,
    );
    expect(container.querySelector('[stroke-dasharray="5 4"]')).not.toBeNull();
  });
});

describe('roundRectStrokes (DS v1.4 §2.3)', () => {
  it('is deterministic and made of four strokes', () => {
    const a = roundRectStrokes(0, 0, 200, 80, 8, 7);
    const b = roundRectStrokes(0, 0, 200, 80, 8, 7);
    expect(a).toHaveLength(4);
    expect(a.map((s) => toPathData(s))).toEqual(b.map((s) => toPathData(s)));
  });

  it('DS-08: with the hand on, corners cross like the reference plaque (four straight strokes)', () => {
    const [top] = roundRectStrokes(0, 0, 200, 80, 8, 7);
    expect(Math.max(...top.points.map((p) => p.x))).toBeGreaterThan(200);
  });

  it('level 0: keeps corners inside the box and is not a perfect arc', () => {
    const [top] = roundRectStrokes(0, 0, 200, 80, 8, 7, { level: 0 });
    const corner = top.points.slice(-5);
    const dist = corner.map((p) => Math.hypot(p.x - 192, p.y - 8));
    dist.forEach((d) => expect(Math.abs(d - 8)).toBeLessThan(0.5));
    expect(
      new Set(roundRectStrokes(0, 0, 200, 80, 8, 8, { level: 0 }).map((s) => toPathData(s))),
    ).not.toEqual(
      new Set(roundRectStrokes(0, 0, 200, 80, 8, 7, { level: 0 }).map((s) => toPathData(s))),
    );
  });
});

describe('blocks keep native semantics (§5A.1)', () => {
  it('NavCard is a link with its title as the accessible name', () => {
    const onClick = vi.fn((e: { preventDefault(): void }) => e.preventDefault());
    render(
      <NavCard
        title="Вивчати"
        subtitle="Сьогодні 10 нових слів"
        href="?p=learn"
        onClick={onClick}
      />,
    );
    const link = screen.getByRole('link', { name: /Вивчати/ });
    expect(link).toHaveAttribute('href', '?p=learn');
    fireEvent.click(link);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('IconButton is a button named by its label', () => {
    const onClick = vi.fn();
    render(<IconButton icon="settings" label="Налаштування" onClick={onClick} />);
    fireEvent.click(screen.getByRole('button', { name: 'Налаштування' }));
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('Button with icons keeps its text as the accessible name', () => {
    render(
      <Button tint="green" icon="play" iconEnd="forward">
        Грати
      </Button>,
    );
    expect(screen.getByRole('button', { name: 'Грати' })).toBeInTheDocument();
  });

  it('StepDots exposes progress as text, not only colour (§22)', () => {
    const { container } = render(<StepDots total={5} filled={2} label="Частина 1: 2 з 5" />);
    expect(screen.getByRole('img', { name: 'Частина 1: 2 з 5' })).toBeInTheDocument();
    expect(container.querySelectorAll('path[fill]:not([fill="none"])').length).toBe(2);
  });
});

describe('AppShell', () => {
  it('shows the product wordmark, greeting and tools; back only when given', () => {
    const onBack = vi.fn();
    const { rerender } = render(<AppShell userName="Максим">вміст</AppShell>);
    expect(screen.getByRole('link', { name: 'Вивчення слів' })).toBeInTheDocument();
    expect(screen.getByText('Максим')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Налаштування' })).toBeInTheDocument();
    // План 1.8: «Довідка» — лише коли є обробник.
    expect(screen.queryByRole('button', { name: 'Довідка' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Назад' })).toBeNull();
    expect(screen.getByRole('main')).toHaveTextContent('вміст');
    rerender(
      <AppShell userName={null} onBack={onBack} onHelp={() => undefined}>
        вміст
      </AppShell>,
    );
    expect(screen.getByRole('button', { name: 'Довідка' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    expect(onBack).toHaveBeenCalledOnce();
    expect(screen.queryByText(/Привіт/)).toBeNull();
  });
});

describe('Tree (§14.5)', () => {
  it('is procedural and deterministic', () => {
    expect(treeBranches(42)).toEqual(treeBranches(42));
    expect(treeBranches(42)).not.toEqual(treeBranches(43));
    const slots = leafSlots(treeBranches(42));
    expect(new Set(slots).size).toBe(slots.length); // кожне місце рівно один раз
  });

  it('draws exactly as many leaves as the server reports, never more than there are slots', () => {
    const leaves = (n: number) =>
      render(<Tree leaves={n} label="дерево" />).container.querySelectorAll('.ew-motion-grow')
        .length;
    expect(leaves(0)).toBe(0);
    expect(leaves(14)).toBe(14);
    expect(leaves(10_000)).toBe(leafSlots(treeBranches(42)).length);
  });
});
