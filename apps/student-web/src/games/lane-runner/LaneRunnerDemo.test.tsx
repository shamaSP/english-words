/** Демо-сторінка Lane Runner (/__games/lane-runner): intro, ворота, клавіатура, пауза. Синтетичні fixtures. */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import LaneRunnerDemo from './LaneRunnerDemo';

vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
  width: 390,
  height: 620,
  x: 0,
  y: 0,
  top: 0,
  left: 0,
  right: 390,
  bottom: 620,
  toJSON: () => ({}),
} as DOMRect);

describe('LaneRunnerDemo', () => {
  let rafCallbacks: FrameRequestCallback[] = [];
  beforeEach(() => {
    rafCallbacks = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
  });
  afterEach(() => vi.unstubAllGlobals());

  const frames = (from: number, count: number) => {
    for (let i = 0; i < count; i++) {
      const cbs = rafCallbacks;
      rafCallbacks = [];
      act(() => cbs.forEach((cb) => cb(from + i * 16)));
    }
  };

  it('intro → гра: 2 плашки 16 LU, «ЗНАЙДИ» і UA target унизу, 0 м (§4, §14)', () => {
    render(<LaneRunnerDemo />);
    fireEvent.click(screen.getByRole('button', { name: 'Почати' }));
    frames(0, 10);
    expect(document.querySelectorAll('svg text[font-size="16"]')).toHaveLength(2);
    expect(screen.getByText('ЗНАЙДИ')).toBeInTheDocument();
    expect(screen.getByText(/^\d+ \/ 1000 м$/)).toBeInTheDocument();
  });

  it('стрілка вправо рухає runner, пауза показує діалог (§6.3, §10)', () => {
    render(<LaneRunnerDemo />);
    fireEvent.click(screen.getByRole('button', { name: 'Почати' }));
    frames(0, 3);
    const runnerX = () =>
      Number(
        /translate\(([-\d.]+)/.exec(
          document.querySelector('[data-runner]')?.getAttribute('transform') ?? '',
        )?.[1],
      );
    const x0 = runnerX();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    frames(48, 20);
    expect(runnerX()).toBeGreaterThan(x0);
    fireEvent.click(screen.getByRole('button', { name: 'Пауза' }));
    frames(400, 2);
    expect(screen.getByRole('dialog', { name: 'Гру призупинено' })).toBeInTheDocument();
  });

  it('дотик: свайп праворуч — сусідня доріжка; початок свайпу не перекидає на доріжку під пальцем (§6.3)', () => {
    render(<LaneRunnerDemo />);
    fireEvent.click(screen.getByRole('button', { name: 'Почати' }));
    frames(0, 3);
    const stage = document.querySelector('.lr__stage')!;
    const runnerX = () =>
      Number(
        /translate\(([-\d.]+)/.exec(
          document.querySelector('[data-runner]')?.getAttribute('transform') ?? '',
        )?.[1],
      );
    const x0 = runnerX();
    // Палець ставимо на ліву частину сцени й тягнемо праворуч: має бути «+1», а не «ліва доріжка».
    const touch = { pointerType: 'touch', pointerId: 7 };
    fireEvent.pointerDown(stage, { ...touch, clientX: 60, clientY: 300 });
    fireEvent.pointerMove(stage, { ...touch, clientX: 120, clientY: 304 });
    fireEvent.pointerUp(stage, { ...touch, clientX: 120, clientY: 304 });
    frames(48, 30);
    expect(runnerX()).toBeGreaterThan(x0);
  });

  it('дотик: тап по доріжці — ця доріжка (на відпусканні пальця)', () => {
    render(<LaneRunnerDemo />);
    fireEvent.click(screen.getByRole('button', { name: 'Почати' }));
    frames(0, 3);
    const stage = document.querySelector('.lr__stage')!;
    const runnerX = () =>
      Number(
        /translate\(([-\d.]+)/.exec(
          document.querySelector('[data-runner]')?.getAttribute('transform') ?? '',
        )?.[1],
      );
    const x0 = runnerX();
    const touch = { pointerType: 'touch', pointerId: 3, clientY: 300 };
    fireEvent.pointerDown(stage, { ...touch, clientX: 380 });
    frames(48, 3);
    expect(runnerX()).toBe(x0);
    fireEvent.pointerUp(stage, { ...touch, clientX: 381 });
    frames(100, 30);
    expect(runnerX()).toBeGreaterThan(x0);
  });
});
