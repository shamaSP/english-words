/** Демо Word Wheels (/__games/word-wheels): 6 кіл, клавіатурний поворот, без проміжного фідбеку (Spec v1.0 §8, §10). */
import { fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import WordWheelsDemo from './WordWheelsDemo';

describe('WordWheelsDemo', () => {
  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('6 фокусованих кіл; стрілка повертає коло; жодних «правильно» до SOLVED', () => {
    render(<WordWheelsDemo />);
    const wheels = screen.getAllByRole('button', { name: / — коло \d/ });
    expect(wheels).toHaveLength(6);
    const holeX = () => document.querySelector('.ww__wheel g circle')?.getAttribute('cx');
    const before = holeX();
    fireEvent.keyDown(wheels[0]!, { key: 'ArrowRight' });
    expect(holeX()).not.toBe(before);
    expect(screen.queryByText(/правильно/i)).toBeNull();
  });
});
