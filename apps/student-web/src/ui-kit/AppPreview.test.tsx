/**
 * /__ui-kit/app?p=games: «Грати» відкриває GAME-01…03 на тестових словах перегляду (з піктограмами),
 * а GAME-04/05 — їхні демо-сторінки.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import AppPreview, { DEMO_GAMES } from './AppPreview';

test('«Грати»: Platform Jump і Word Wheels ведуть на демо, Catch відкривається на словах перегляду', async () => {
  window.history.replaceState(null, '', '/__ui-kit/app?p=games');
  const assign = vi.fn();
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, assign, search: '?p=games' },
  });
  render(<AppPreview />);
  fireEvent.click(screen.getByRole('button', { name: 'Грати: Стрибки по платформах' }));
  fireEvent.click(screen.getByRole('button', { name: 'Грати: Словесні кола' }));
  expect(assign.mock.calls).toEqual([[DEMO_GAMES['GAME-04']], [DEMO_GAMES['GAME-05']]]);

  fireEvent.click(screen.getByRole('button', { name: 'Грати: Лови слова' }));
  expect(await screen.findByRole('button', { name: 'До списку ігор' })).toBeInTheDocument();
  expect(assign).toHaveBeenCalledTimes(2);
});
