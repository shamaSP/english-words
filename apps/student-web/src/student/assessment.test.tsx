/**
 * Екран вхідного контролю (ТЗ §10; ADR-0010): вступ → питання з 4 варіантами → позначка ✓/× → «Готово» зі
 * словами, що стали листками. Оновлення сторінки перериває попередню спробу (EC-ASMT-008). API — підставний.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient, ApiResult } from '../api/client';
import { AssessmentFlow } from './assessment';

const CTX = '019a5a3c-0000-7000-8000-0000000000c1';
const SID = '019a5a3c-0000-7000-8000-0000000000e1';
const opt = (n: number) => `00000000-0000-5000-8000-00000000000${n}`;
const question = (index: number) => ({
  question_token: `019a5a3c-0000-7000-8000-00000000010${index}`,
  index,
  exercise_type: 'EX-02' as const,
  prompt_text: 'cat',
  prompt_audio_url: null,
  options: [1, 2, 3, 4].map((n) => ({ option_id: opt(n), text: `варіант ${n}`, image_url: null })),
});
const session = (over: Record<string, unknown> = {}) => ({
  assessment_session_id: SID,
  context_id: CTX,
  state: 'active',
  state_version: 1,
  algorithm_version: 'entrance-assessment-v4.1',
  question: question(1),
  result: null,
  ...over,
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

function fakeApi(handler: (path: string, body: unknown) => ApiResult<unknown>) {
  const command = vi.fn(async (path: string, body: unknown) => handler(path, body));
  return { api: { get: vi.fn(), command } as unknown as ApiClient, command };
}

describe('AssessmentFlow', () => {
  it('intro → question → answer → result with known words', async () => {
    const { api, command } = fakeApi((path) =>
      path.endsWith('/assessment-sessions')
        ? { ok: true, status: 201, data: session() }
        : {
            ok: true,
            status: 200,
            data: {
              ...session({ state: 'completed', state_version: 2, question: null }),
              result: {
                placement_difficulty: 1,
                green_count: 1,
                green_items: [
                  {
                    learning_item_id: opt(2),
                    english_form: 'cat',
                    ukrainian_meaning: 'кіт',
                    media: { image_url: null, audio_en_url: null, audio_uk_url: null },
                  },
                ],
              },
              answer: { correct: true },
            },
          },
    );
    const done = vi.fn();
    render(<AssessmentFlow api={api} contextId={CTX} preReader={false} onDone={done} />);
    expect(screen.getByText('Подивимось, які слова ти вже знаєш')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Почати' }));
    await screen.findByText('cat');
    expect(screen.getAllByRole('button', { name: /варіант/ })).toHaveLength(4);
    fireEvent.click(screen.getByRole('button', { name: /варіант 2/ }));
    await waitFor(() => expect(command).toHaveBeenCalledTimes(2));
    expect(command.mock.calls[1]![1]).toMatchObject({
      question_token: question(1).question_token,
      expected_state_version: 1,
      selected_option_id: opt(2),
    });
    await screen.findByText('Ми знайшли твою стартову точку', undefined, { timeout: 3000 });
    expect(screen.getByText(/1 слово ти вже знаєш/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Продовжити' }));
    expect(done).toHaveBeenCalled();
    expect(sessionStorage.length).toBe(0);
  });

  it('a session left by a page reload is aborted before a new attempt (EC-ASMT-008)', async () => {
    sessionStorage.setItem(`ew-assessment:${CTX}`, JSON.stringify({ id: SID, version: 4 }));
    const { api, command } = fakeApi(() => ({
      ok: true,
      status: 200,
      data: session({ state: 'aborted' }),
    }));
    render(<AssessmentFlow api={api} contextId={CTX} preReader={false} onDone={() => undefined} />);
    await waitFor(() => expect(command).toHaveBeenCalled());
    expect(command.mock.calls[0]![0]).toBe(`/api/v1/assessment-sessions/${SID}/abort`);
    expect(command.mock.calls[0]![1]).toEqual({ expected_state_version: 4, reason: 'page_reload' });
  });

  it('second tab gets a clear message instead of a second session (EC-ASMT-010)', async () => {
    const { api } = fakeApi(
      () => ({ ok: false, status: 409, code: 'ACTIVE_ASSESSMENT_EXISTS' }) as never,
    );
    render(<AssessmentFlow api={api} contextId={CTX} preReader={false} onDone={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: 'Почати' }));
    await screen.findByText(/уже відкрито в іншій вкладці/);
  });
});
