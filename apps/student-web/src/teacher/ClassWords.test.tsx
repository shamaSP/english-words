/**
 * Слова класу в кабінеті (E-29, E-33): перелік із позначкою звуку, перевірка списку, додавання й вилучення.
 * API — підставний.
 */
import type { ClassWordList, WordListCheck } from '@ew/contracts/classes';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient, ApiResult } from '../api/client';
import { ClassWords, wordsUk } from './ClassWords';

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
  uses_whole_base: false,
  words: [
    { ...w(1, 'layout', 'макет', true), removable: false },
    { ...w(2, 'paragraph', 'абзац', false), removable: true },
  ],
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

describe('adding and removing class words (E-33)', () => {
  const setup = (check: WordListCheck, list: ClassWordList = WORDS) => {
    const command = vi.fn(async (...[, body]: Parameters<ApiClient['command']>) => {
      const b = body as { add: string[]; remove: string[] };
      return ok({ class_id: CLASS, added: b.add, removed: b.remove }) as ApiResult<unknown>;
    });
    const get = vi.fn(async () => ok(list));
    const onChanged = vi.fn();
    const api = {
      get,
      command,
      read: vi.fn(async () => ok(check)),
      publicPost: vi.fn(),
    } as unknown as ApiClient;
    render(<ClassWords api={api} classId={CLASS} onChanged={onChanged} />);
    return { command, get, onChanged };
  };
  const check = async () => {
    fireEvent.change(screen.getByLabelText(/Вставте слова/), { target: { value: 'color' } });
    fireEvent.click(screen.getByRole('button', { name: 'Перевірити' }));
    await screen.findByTestId('word-list-result');
  };
  const URL = `/api/v1/teacher/classes/${CLASS}/word-changes`;

  it('adds the found words after the teacher confirms and reloads the list', async () => {
    const { command, get, onChanged } = setup(CHECK);
    await check();
    expect(command).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Додати до класу: 1 слово' }));
    expect(await screen.findByText('Додано до класу: 1 слово.')).toBeTruthy();
    expect(command).toHaveBeenCalledWith(URL, { add: [id(3)], remove: [] }, expect.any(String));
    expect(get).toHaveBeenCalledTimes(2);
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('word-list-result')).toBeNull();
  });

  it('several meanings and a different translation are never picked for the teacher', async () => {
    const found = CHECK.lines[1];
    const { command } = setup({
      ...CHECK,
      lines: [
        { ...found, translation: 'фарба', translation_differs: true },
        {
          ...found,
          line_no: 4,
          status: 'choose',
          via_variant: false,
          matches: [
            { ...w(5, 'save', 'зберігати', true), in_class: false },
            { ...w(6, 'save', 'рятувати', true), in_class: false },
          ],
        },
      ],
      summary: { ...CHECK.summary, choose: 1 },
    });
    await check();
    const none = screen.getByRole('button', { name: 'Позначте слова' }) as HTMLButtonElement;
    expect(none.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('рятувати'));
    fireEvent.click(screen.getByRole('button', { name: 'Додати до класу: 1 слово' }));
    await waitFor(() =>
      expect(command).toHaveBeenCalledWith(URL, { add: [id(6)], remove: [] }, expect.any(String)),
    );
  });

  it('warns when the class still learns the whole base', async () => {
    setup(CHECK, { ...WORDS, uses_whole_base: true, words: [] });
    expect(await screen.findByText(/учні вчать слова з усієї бази/)).toBeTruthy();
    await check();
    expect(screen.getByText(/лише зі списку класу/)).toBeTruthy();
  });

  it('warns about a list shorter than one block; an emptied list leaves no empty table', async () => {
    setup(CHECK);
    expect(await screen.findByText(/менше 5 слів/)).toBeTruthy();
    cleanup();
    const five = [1, 2, 3, 4, 5].map((n) => ({
      ...w(n, `word${n}`, `слово${n}`, true),
      removable: true,
    }));
    setup(CHECK, { ...WORDS, words: five });
    fireEvent.click(await screen.findByRole('button', { name: 'Показати слова' }));
    expect(screen.queryByText(/менше 5 слів/)).toBeNull();
    expect(screen.getByRole('table')).toBeTruthy();
    cleanup();
    const { get, command } = setup(CHECK);
    fireEvent.click(await screen.findByRole('button', { name: 'Показати слова' }));
    get.mockResolvedValue({ ok: true, status: 200, data: { ...WORDS, words: [] } });
    fireEvent.click(screen.getByRole('button', { name: 'Прибрати paragraph — абзац' }));
    await waitFor(() => expect(command).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole('table')).toBeNull());
    expect(screen.queryByText(/менше 5 слів/)).toBeNull();
  });

  it('removes only own words and offers to put the word back', async () => {
    const { command } = setup(CHECK);
    fireEvent.click(await screen.findByRole('button', { name: 'Показати слова' }));
    expect(screen.queryByRole('button', { name: /Прибрати layout/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Прибрати paragraph — абзац' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Повернути' }));
    await waitFor(() => expect(command).toHaveBeenCalledTimes(2));
    expect(command.mock.calls.map((c) => c[1])).toEqual([
      { add: [], remove: [id(2)] },
      { add: [id(2)], remove: [] },
    ]);
  });

  it('a failed save keeps the choice; the retry reuses the same key', async () => {
    const { command } = setup(CHECK);
    command.mockResolvedValueOnce({ ok: false, status: 0, code: 'NETWORK', retryable: true });
    await check();
    const add = () => screen.getByRole('button', { name: 'Додати до класу: 1 слово' });
    fireEvent.click(add());
    expect(await screen.findByText(/Немає зв’язку/)).toBeTruthy();
    fireEvent.click(add());
    expect(await screen.findByText('Додано до класу: 1 слово.')).toBeTruthy();
    expect(command.mock.calls[1][2]).toBe(command.mock.calls[0][2]);
  });

  it('counts words in Ukrainian', () => {
    expect([1, 2, 5, 11, 12, 21, 24, 111].map(wordsUk)).toEqual([
      '1 слово',
      '2 слова',
      '5 слів',
      '11 слів',
      '12 слів',
      '21 слово',
      '24 слова',
      '111 слів',
    ]);
  });
});
