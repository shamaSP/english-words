/**
 * Слова класу в кабінеті (E-29): перелік із позначкою звуку і перевірка списку. API — підставний, лише читання.
 */
import type { ClassWordList, WordListCheck } from '@ew/contracts/classes';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient, ApiResult } from '../api/client';
import { ClassWords } from './ClassWords';

const CLASS = '019a5a3c-0000-7000-8000-0000000000aa';
const id = (n: number) => `00000000-0000-5000-8000-00000000000${n}`;
const w = (n: number, en: string, uk: string, has_audio: boolean) => ({
  learning_item_id: id(n),
  english_form: en,
  ukrainian_meaning: uk,
  part_of_speech: 'noun',
  transcription: null,
  has_audio,
  has_image: false,
});
const WORDS: ClassWordList = {
  class_id: CLASS,
  name: 'Д-21',
  words: [w(1, 'layout', 'макет', true), w(2, 'paragraph', 'абзац', false)],
};
const CHECK: WordListCheck = {
  class_id: CLASS,
  lines: [
    {
      line_no: 1,
      input: 'layout',
      english: 'layout',
      translation: null,
      status: 'in_class',
      via_variant: false,
      translation_differs: false,
      matches: [{ ...w(1, 'layout', 'макет', true), in_class: true }],
      suggestions: [],
    },
    {
      line_no: 2,
      input: 'color',
      english: 'color',
      translation: null,
      status: 'found',
      via_variant: true,
      translation_differs: false,
      matches: [{ ...w(3, 'colour', 'колір', false), in_class: false }],
      suggestions: [],
    },
    {
      line_no: 3,
      input: 'typografy',
      english: 'typografy',
      translation: null,
      status: 'not_found',
      via_variant: false,
      translation_differs: false,
      matches: [],
      suggestions: ['typography'],
    },
  ],
  summary: {
    lines: 3,
    in_class: 1,
    found_with_audio: 0,
    found_without_audio: 1,
    choose: 0,
    not_found: 1,
    duplicate: 0,
    invalid: 0,
  },
};

const ok = <T,>(data: T): ApiResult<T> => ({ ok: true, status: 200, data });

afterEach(cleanup);

describe('ClassWords (E-29)', () => {
  it('shows how many words have sound and lists them on demand', async () => {
    const api = {
      get: vi.fn(async () => ok(WORDS)),
      command: vi.fn(),
      read: vi.fn(),
      publicPost: vi.fn(),
    } as unknown as ApiClient;
    render(<ClassWords api={api} classId={CLASS} />);
    expect(await screen.findByText('Слова класу (2)')).toBeTruthy();
    expect(screen.getByText(/Зі звуком — 1, чекають озвучення — 1/)).toBeTruthy();
    expect(screen.queryByText('paragraph')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Показати слова' }));
    expect(screen.getByText('paragraph')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Лише без звуку'));
    expect(screen.queryByText('layout')).toBeNull();
    expect(screen.getByText('paragraph')).toBeTruthy();
  });

  it('checks a pasted list with a read-only request and groups the answer', async () => {
    const read = vi.fn(async () => ok(CHECK));
    const command = vi.fn();
    const api = {
      get: vi.fn(async () => ok(WORDS)),
      command,
      read,
      publicPost: vi.fn(),
    } as unknown as ApiClient;
    render(<ClassWords api={api} classId={CLASS} />);
    const button = screen.getByRole('button', { name: 'Перевірити' });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Вставте слова/), {
      target: { value: 'layout\ncolor\ntypografy' },
    });
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByTestId('word-list-result')).toBeTruthy());
    expect(read).toHaveBeenCalledWith(`/api/v1/teacher/classes/${CLASS}/word-list-check`, {
      text: 'layout\ncolor\ntypografy',
    });
    expect(command).not.toHaveBeenCalled();
    expect(screen.getByText(/Рядків: 3\./)).toBeTruthy();
    expect(screen.getByText('Є в базі, ще не в класі (1)')).toBeTruthy();
    expect(screen.getByText(/у базі як «colour»/)).toBeTruthy();
    expect(screen.getByText(/можливо: typography/)).toBeTruthy();
    expect(screen.getByText('Уже в класі (1)')).toBeTruthy();
  });
});
