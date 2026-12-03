/** План 1.4 / 1.5 (оцінка 02.12): у грі навчального циклу вихід веде до навчання, а не до списку ігор. */
import { fireEvent, render, renderHook, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ExitButton } from './exit-button';
import { ExitLabel, LEARN_EXIT, useInLearnFlow } from './next-game-label';

const learn = ({ children }: { children: ReactNode }) => (
  <ExitLabel.Provider value={LEARN_EXIT}>{children}</ExitLabel.Provider>
);

describe('ExitButton', () => {
  it('says «До списку ігор» in the arcade by default', () => {
    const onClick = vi.fn();
    render(<ExitButton onClick={onClick} long />);
    fireEvent.click(screen.getByRole('button', { name: 'До списку ігор' }));
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('says «Назад до навчання» inside the learning cycle', () => {
    render(<ExitButton onClick={() => undefined} long />, { wrapper: learn });
    expect(screen.getByRole('button', { name: 'Назад до навчання' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'До списку ігор' })).toBeNull();
  });

  it('knows whether the game is part of the learning cycle', () => {
    expect(renderHook(() => useInLearnFlow()).result.current).toBe(false);
    expect(renderHook(() => useInLearnFlow(), { wrapper: learn }).result.current).toBe(true);
  });
});
