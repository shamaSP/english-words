/**
 * Картка питання (ТЗ §9.4–9.10; D-39): плитки «Склади з букв» надсилають складене слово, вибір — обраний варіант;
 * відповідь надсилається лише раз.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QuestionCard } from './question-card';

const id = (n: number) => `00000000-0000-5000-8000-00000000000${n}`;
type Props = Parameters<typeof QuestionCard>[0];

const base: Props['q'] = {
  question_token: '00000000-0000-8000-8000-000000001000',
  evidence_channel: 'EN_TO_UA',
  exercise_type: 'EX-02',
  input: 'choice',
  timer_mode: 'untimed',
  time_limit_ms: null,
  prompt_text: 'cat',
  prompt_lang: 'en',
  prompt_image_url: null,
  prompt_audio_url: null,
  letters: null,
  options: [1, 2, 3, 4].map((n) => ({
    option_id: id(n),
    text: `opt ${n}`,
    image_url: null,
    audio_url: null,
  })),
};
const letters: Props['q'] = {
  ...base,
  evidence_channel: 'UA_TO_EN',
  exercise_type: 'LETTERS',
  input: 'letters',
  prompt_text: 'кіт',
  prompt_lang: 'uk',
  letters: ['t', 'c', 'x', 'a', 'q'],
  options: null,
};

function show(q: Props['q'], verdict: Props['verdict'] = null) {
  const onAnswer = vi.fn();
  render(<QuestionCard q={q} picked={null} verdict={verdict} onAnswer={onAnswer} />);
  return onAnswer;
}
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

afterEach(cleanup);

describe('QuestionCard', () => {
  it('«Склади з букв»: слово складається торками, зайву букву можна повернути', () => {
    const onAnswer = show(letters);
    expect(screen.getByRole('button', { name: 'Перевірити' })).toBeDisabled();
    for (const l of ['c', 'x']) click(l);
    click('Прибрати x');
    for (const l of ['a', 't']) click(l);
    expect(screen.getByLabelText('Складено: cat')).toBeInTheDocument();
    click('Перевірити');
    expect(onAnswer.mock.calls).toEqual([[{ typed_text: 'cat' }]]);
  });

  it('вибір варіанта надсилає його раз, повторний торк нічого не змінює', () => {
    const onAnswer = show(base);
    click('opt 2');
    click('opt 3');
    expect(onAnswer.mock.calls).toEqual([[{ selected_option_id: id(2) }]]);
  });

  it('після відповіді сервера плитки заблоковано', () => {
    show(letters, 'incorrect');
    expect(screen.getByRole('button', { name: 'c' })).toBeDisabled();
  });
});
