import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import * as fx from './fixtures';
import { homeArt } from './art';
import { GamesScreen, HomeScreen, LearnScreen, TestsScreen } from './screens';

describe('HomeScreen', () => {
  it('links to the three sections and navigates without reload', () => {
    const go = vi.fn();
    render(<HomeScreen data={fx.home} go={go} />);
    const nav = within(screen.getByRole('navigation', { name: 'Розділи' }));
    fireEvent.click(nav.getByRole('link', { name: /Вивчати/ }));
    fireEvent.click(nav.getByRole('link', { name: /^Ігри/ }));
    fireEvent.click(nav.getByRole('link', { name: /^Перевірити/ }));
    expect(go.mock.calls.map((c) => c[0])).toEqual(['learn', 'games', 'tests']);
    expect(nav.getByRole('link', { name: /Сьогодні 10 нових слів/ })).toBeInTheDocument();
  });

  it('shows the day status as a badge, visible on phones too (plan 2.4, D-52)', () => {
    const { rerender } = render(<HomeScreen data={fx.home} go={() => {}} />);
    expect(screen.getByText('Сьогодні 10 нових слів')).toHaveClass('ew-navcard__badge');
    rerender(<HomeScreen data={{ ...fx.home, dayDone: true }} go={() => {}} />);
    expect(screen.getByText('День зараховано — можна вчити ще')).toHaveClass('ew-navcard__badge');
  });

  it('shows the class sign only in a class context (DS v1.4 §2.4)', () => {
    const { rerender } = render(<HomeScreen data={fx.home} go={() => {}} />);
    expect(screen.getByText('9-А')).toBeInTheDocument();
    expect(screen.getByText('МШ')).toBeInTheDocument(); // без фото — ініціали
    rerender(<HomeScreen data={{ ...fx.home, classInfo: null }} go={() => {}} />);
    expect(screen.queryByText('Клас')).toBeNull();
  });
});

describe('HomeScene', () => {
  it('draws exactly as many leaves as the server reports, capped by branch tips', () => {
    const count = (n: number) =>
      render(
        <HomeScreen data={{ ...fx.home, greenLeaves: n }} go={() => {}} />,
      ).container.querySelectorAll('.st-leaf').length;
    expect(count(0)).toBe(0);
    expect(count(14)).toBe(14);
    expect(count(10_000)).toBe(homeArt.mobile.leafSlots.length);
  });

  it('describes the tree in text, not only in the picture (§22)', () => {
    render(<HomeScreen data={fx.home} go={() => {}} />);
    expect(screen.getByRole('img', { name: 'Дерево слів: 14 вивчених' })).toBeInTheDocument();
  });
});

describe('LearnScreen', () => {
  it('shows the word, its parts and audio; no sticker without an approved pictogram', () => {
    const onAudio = vi.fn();
    const noPict = { ...fx.learn, card: { ...fx.learn.card!, pictogram: undefined } };
    const { container, rerender } = render(
      <LearnScreen data={noPict} onAudio={onAudio} onNext={() => {}} />,
    );
    expect(screen.getByText('apple')).toHaveAttribute('lang', 'en');
    expect(screen.getByText('яблуко')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Частина 1 з 2: 1 з 5' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Прослухати слово apple' }));
    expect(onAudio).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Попереднє слово' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Наступне слово' })).toBeEnabled();
    expect(container.querySelector('.ew-sticker')).toBeNull();
    rerender(<LearnScreen data={fx.learn} onNext={() => {}} />);
    expect(container.querySelector('.ew-sticker img')).not.toBeNull();
  });
});

describe('TestsScreen', () => {
  it('lists six tests with scores as text', () => {
    render(<TestsScreen data={fx.tests} />);
    expect(screen.getAllByRole('button', { name: 'Повторити' })).toHaveLength(6);
    expect(screen.getAllByRole('img', { name: 'Правильних відповідей: 8 з 10' })).toHaveLength(2);
  });

  it('locked «ще слова»: disabled button described by the reason (DS v1.4 §2.5)', () => {
    render(<TestsScreen data={fx.tests} />);
    // V-01, рішення власника 11.11.2026: набір 10 = дві частини по 5
    expect(screen.getByText('2 частини по 5 слів')).toBeInTheDocument();
    const btn = screen.getByRole('button', { name: 'Вивчити ще 10 слів' });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAccessibleDescription(fx.tests.more.reason);
    expect(screen.queryByRole('button', { name: 'Почати' })).toBeNull();
  });

  it('unlocked «ще слова»: «Почати» calls back; the screen itself decides nothing', () => {
    const onMore = vi.fn();
    render(
      <TestsScreen
        data={{ ...fx.tests, more: { count: 10, parts: [5, 5], locked: false } }}
        onMore={onMore}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Почати' }));
    expect(onMore).toHaveBeenCalledOnce();
  });
});

describe('GamesScreen', () => {
  it('lists the five current games in order and reports which one to play', () => {
    const onPlay = vi.fn();
    render(<GamesScreen data={fx.games} onPlay={onPlay} />);
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      '1. Лови слова',
      '2. Швидкий вибір',
      '3. Доріжки слів',
      '4. Стрибки по платформах',
      '5. Словесні кола',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Грати: Доріжки слів' }));
    expect(onPlay).toHaveBeenCalledWith('GAME-03');
  });
});
