/** /__test: кожне посилання веде на маршрут, який App справді обробляє (інакше хаб тихо застаріє). */
import { render, screen } from '@testing-library/react';
import TestHub, { SECTIONS } from './TestHub';

const KNOWN_PATHS = [
  '/demo',
  '/__ui-kit',
  '/__ui-kit/screens',
  '/__ui-kit/app',
  '/__games/catch',
  '/__games/pop-rush',
  '/__games/lane-runner',
  '/__games/platform-jump',
  '/__games/word-wheels',
];

test('усі посилання хаба ведуть на відомі маршрути', () => {
  for (const e of SECTIONS.flatMap((s) => s.entries)) {
    expect(KNOWN_PATHS).toContain(new URL(e.href, 'http://x').pathname);
  }
});

test('хаб показує всі реалізовані ігри і не веде на вхід', () => {
  render(<TestHub />);
  expect(screen.getByRole('link', { name: 'GAME-01 Catch' })).toHaveAttribute(
    'href',
    '/__games/catch',
  );
  expect(screen.getByRole('link', { name: 'GAME-02 Pop Rush' })).toHaveAttribute(
    'href',
    '/__games/pop-rush',
  );
  expect(screen.getByRole('link', { name: 'GAME-03 Lane Runner' })).toHaveAttribute(
    'href',
    '/__games/lane-runner',
  );
  expect(screen.getByRole('link', { name: 'GAME-04 Platform Jump' })).toHaveAttribute(
    'href',
    '/__games/platform-jump',
  );
  expect(screen.getByRole('link', { name: 'GAME-05 Word Wheels' })).toHaveAttribute(
    'href',
    '/__games/word-wheels',
  );
  for (const link of screen.getAllByRole('link')) {
    expect(link.getAttribute('href')).not.toBe('/');
    expect(link.getAttribute('href')).not.toContain('s=auth');
  }
});
