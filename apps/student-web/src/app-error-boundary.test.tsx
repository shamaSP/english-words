/** План 2.1: замість білого екрана — «Щось зламалося»; зниклий після деплою шматок бандла — одне перезавантаження. */
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppErrorBoundary, isStaleChunkError, reloadOnce } from './app-error-boundary';

function Boom({ error }: { error: Error }): never {
  throw error;
}

beforeEach(() => {
  sessionStorage.clear();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('AppErrorBoundary', () => {
  it('shows a human screen with «Оновити сторінку» instead of a blank page', () => {
    const reload = vi.fn();
    render(
      <AppErrorBoundary reload={reload}>
        <Boom error={new Error('render failed')} />
      </AppErrorBoundary>,
    );
    expect(screen.getByRole('heading', { name: 'Щось зламалося' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Оновити сторінку' }));
    expect(reload).toHaveBeenCalledOnce();
  });

  it('reloads once by itself when a chunk vanished after a deploy', () => {
    const reload = vi.fn();
    render(
      <AppErrorBoundary reload={reload}>
        <Boom error={new TypeError('Failed to fetch dynamically imported module: /assets/x.js')} />
      </AppErrorBoundary>,
    );
    expect(reload).toHaveBeenCalledOnce();
  });
});

describe('reloadOnce', () => {
  it('does not loop: a second stale chunk within a minute shows the screen instead', () => {
    const reload = vi.fn();
    expect(reloadOnce(reload, 1_000_000)).toBe(true);
    expect(reloadOnce(reload, 1_030_000)).toBe(false);
    expect(reloadOnce(reload, 1_070_000)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('recognises stale-chunk errors of the main browsers', () => {
    expect(isStaleChunkError(new TypeError('Failed to fetch dynamically imported module'))).toBe(
      true,
    );
    expect(isStaleChunkError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isStaleChunkError(new Error('error loading dynamically imported module'))).toBe(true);
    expect(isStaleChunkError(new Error('Cannot read properties of undefined'))).toBe(false);
  });
});
