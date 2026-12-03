/**
 * Екран PRACTICE (ТЗ §9.8–9.10, §20.8; ADR-0012): слова по одному, наступне обирає сервер (next-activity),
 * після помилки — правильна відповідь і «Далі», наприкінці — підсумок. API — підставний.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient, ApiResult } from '../api/client';
import { PracticeFlow } from './practice-flow';

const CTX = '019a5a3c-0000-7000-8000-0000000000c1';
const id = (n: number) => `00000000-0000-5000-8000-00000000000${n}`;
const review = (item: number) => ({
  practice_review_id: `019a5a3c-0000-7000-8000-00000000d00${item}`,
  context_id: CTX,
  learning_item_id: id(item),
  review_kind: 'due_review',
  state: 'active',
  state_version: 3,
  expires_at: '2026-11-19T15:00:00.000Z',
  question: {
    question_token: `00000000-0000-8000-8000-00000000${item}000`,
    evidence_channel: 'EN_TO_UA',
    exercise_type: 'EX-02',
    input: 'choice',
    timer_mode: 'untimed',
    time_limit_ms: null,
    prompt_text: `word${item}`,
    prompt_lang: 'en',
    prompt_image_url: null,
    prompt_audio_url: null,
    options: [1, 2, 3, 4].map((n) => ({
      option_id: id(n),
      text: `opt ${n}`,
      image_url: null,
      audio_url: null,
    })),
  },
});

afterEach(cleanup);

describe('PracticeFlow', () => {
  it('reviews due words one by one, shows the right answer after a mistake and a summary', async () => {
    const started: string[] = [];
    const command = vi.fn(
      async (path: string, body: Record<string, unknown>): Promise<ApiResult<unknown>> => {
        if (path.endsWith('/practice-reviews')) {
          started.push(String(body.learning_item_id));
          const n = body.learning_item_id === id(1) ? 1 : 2;
          return { ok: true, status: 201, data: review(n) };
        }
        const n = path.includes('d001') ? 1 : 2;
        const right = body.selected_option_id === id(n);
        return {
          ok: true,
          status: 200,
          data: {
            practice_review_id: review(n).practice_review_id,
            review_state: 'completed',
            correctness: right ? 'correct' : 'incorrect',
            correct_option_id: id(n),
            correct_text: `word${n}`,
            word_state: right ? 'green' : 'suspect',
            leaf: 'green',
            due_at: '2026-11-25T00:00:00.000Z',
            state_version: 4,
            english_form: `word${n}`,
            ukrainian_meaning: `слово${n}`,
          },
        };
      },
    );
    let nextCalls = 0;
    const get = vi.fn(async () => {
      nextCalls += 1;
      return nextCalls === 1
        ? {
            ok: true,
            status: 200,
            data: { activity_type: 'practice', payload: { learningItemId: id(2) } },
          }
        : { ok: true, status: 200, data: { activity_type: 'new_block', payload: {} } };
    });
    const api = { get, command } as unknown as ApiClient;
    const done = vi.fn();
    render(<PracticeFlow api={api} contextId={CTX} firstItemId={id(1)} onDone={done} />);
    fireEvent.click(screen.getByRole('button', { name: 'Почати повторення' }));
    // слово 1 — правильно (opt 1 = id(1))
    fireEvent.click(await screen.findByRole('button', { name: /opt 1/ }));
    await screen.findByText('word2', {}, { timeout: 3000 });
    // слово 2 — помилка (opt 1 ≠ id(2)) → правильна відповідь і «Далі»
    fireEvent.click(screen.getByRole('button', { name: /opt 1/ }));
    await screen.findByText('Не так', {}, { timeout: 3000 });
    expect(screen.getByText(/слово2/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    await screen.findByText("Пам'ятаєш 1 з 2");
    expect(started).toEqual([id(1), id(2)]);
    fireEvent.click(screen.getByRole('button', { name: 'На головну' }));
    await waitFor(() => expect(done).toHaveBeenCalled());
  }, 20000);
});
