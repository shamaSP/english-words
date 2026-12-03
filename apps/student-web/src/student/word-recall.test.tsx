/** «Які слова ти щойно вчив?» після гри навчального циклу (D-41): рівно 5 виборів → результат → «Далі». */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WordRecall } from './word-recall';

afterEach(cleanup);

describe('WordRecall', () => {
  it('вибір рівно 5 слів, показ результату, далі', () => {
    const onDone = vi.fn();
    const targets = ['cat', 'dog', 'sun', 'cup', 'egg'];
    render(
      <WordRecall
        targets={targets}
        distractors={['map', 'bee', 'cat', 'pen', 'box', 'hat', 'leg', 'arm', 'ant']}
        seed="b1:GAME-03"
        onDone={onDone}
      />,
    );
    // 5 цілей + 7 дистракторів (повтор «cat» відкинуто)
    expect(
      screen.getAllByRole('button').filter((b) => b.getAttribute('lang') === 'en'),
    ).toHaveLength(12);
    const done = screen.getByRole('button', { name: 'Готово' });
    expect(done).toBeDisabled();
    for (const w of ['cat', 'dog', 'sun', 'cup', 'map'])
      fireEvent.click(screen.getByRole('button', { name: w }));
    // шостий вибір не додається
    fireEvent.click(screen.getByRole('button', { name: 'bee' }));
    expect(screen.getByText('Вибери рівно 5 слів. Вибрано: 5/5')).toBeInTheDocument();
    fireEvent.click(done);
    // D-52: вибрано не всі слова — без «чекають перевірки»; результат іде обгортці, яка не зараховує гру.
    expect(
      screen.getByText('Правильно 4 з 5. Треба вибрати всі слова, які ти вчив.'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    expect(onDone).toHaveBeenCalledWith(4, 5, ['cat', 'dog', 'sun', 'cup', 'map']);
  });

  it('D-52: усі 5 слів — «чекають перевірки», onDone(5, 5)', () => {
    const onDone = vi.fn();
    const targets = ['cat', 'dog', 'sun', 'cup', 'egg'];
    render(<WordRecall targets={targets} distractors={['map', 'bee']} seed="b2" onDone={onDone} />);
    for (const w of targets) fireEvent.click(screen.getByRole('button', { name: w }));
    fireEvent.click(screen.getByRole('button', { name: 'Готово' }));
    expect(
      screen.getByText(/Правильно 5 з 5. Ці слова тепер чекають перевірки/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    expect(onDone).toHaveBeenCalledWith(5, 5, targets);
  });
});
