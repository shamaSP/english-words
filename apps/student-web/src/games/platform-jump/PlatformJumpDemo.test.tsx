/** Демо Platform Jump (/__games/platform-jump): intro, світ, кнопки керування (Spec v1.0 §3, §4). Синтетичні fixtures. */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import PlatformJumpDemo from './PlatformJumpDemo';

describe('PlatformJumpDemo', () => {
  let cbs: FrameRequestCallback[] = [];
  beforeEach(() => {
    cbs = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => cbs.push(cb));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
  });
  afterEach(() => vi.unstubAllGlobals());
  const frames = (from: number, n: number) => {
    for (let i = 0; i < n; i++) {
      const c = cbs;
      cbs = [];
      act(() => c.forEach((cb) => cb(from + i * 16)));
    }
  };

  it('intro → гра: ←, →, СТРИБОК, «ЗНАЙДИ» і дві англійські відповіді першого (легкого) етапу', () => {
    render(<PlatformJumpDemo />);
    fireEvent.click(screen.getByRole('button', { name: 'Почати' }));
    frames(0, 5);
    expect(screen.getByRole('button', { name: 'Ліворуч' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Праворуч' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Стрибок' })).toBeInTheDocument();
    expect(screen.getByText('ЗНАЙДИ')).toBeInTheDocument();
    expect(document.querySelectorAll('svg text[font-size="16"]')).toHaveLength(2);
  });
});
