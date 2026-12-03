/**
 * Екран «Перевірити» (D-41, ADR-0015; D-46 — два питання на нове слово): план із сервера — нові слова (TEST) і вивчені
 * (PRACTICE з `in_check`), упереміш; після помилки — правильна відповідь і «Далі»; наприкінці — листки, слова на
 * наступну перевірку й «пам'ятаєш N з M». API — підставний.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient, ApiResult } from '../api/client';
import { CheckFlow, mixEntries } from './check-flow';

const CTX = '019a5a3c-0000-7000-8000-0000000000c1';
const id = (n: number) => `00000000-0000-5000-8000-00000000000${n}`;
const question = (n: number, cycle: string | null) => ({
  ...(cycle ? { test_cycle_id: cycle } : {}),
  question_token: `00000000-0000-8000-8000-00000000${n}000`,
  evidence_channel: 'EN_TO_UA',
  exercise_type: 'EX-02',
  input: 'choice',
  timer_mode: 'untimed',
  time_limit_ms: null,
  prompt_text: `word${n}`,
  prompt_lang: 'en',
  prompt_image_url: null,
  prompt_audio_url: null,
  options: [n, 7, 8, 9].map((o) => ({
    option_id: id(o),
    text: `opt ${o}`,
    image_url: null,
    audio_url: null,
  })),
  letters: null,
});
const cycleId = (n: number) => `019a5a3c-0000-7000-8000-00000000e00${n}`;
const reviewId = (n: number) => `019a5a3c-0000-7000-8000-00000000d00${n}`;

afterEach(cleanup);

describe('mixEntries', () => {
  it('детерміноване перемішування від seed, нічого не губить', () => {
    const xs = [1, 2, 3, 4, 5, 6, 7, 8];
    expect(mixEntries(xs, 'a')).toEqual(mixEntries(xs, 'a'));
    expect([...mixEntries(xs, 'a')].sort()).toEqual(xs);
  });
  it('D-46: два питання одного слова по змозі не стоять поруч', () => {
    const xs = ['a', 'a', 'b', 'b', 'c', 'c', 'd'];
    for (const seed of ['1', '2', '3', '4', '5', '6']) {
      const out = mixEntries(xs, seed, (x) => x);
      expect([...out].sort()).toEqual(xs);
      for (let i = 1; i < out.length; i++) expect(out[i]).not.toBe(out[i - 1]);
    }
  });
});

describe('CheckFlow', () => {
  it('нові слова + вивчені, по одному питанню; листок за вгадане нове, невгадане — на наступну перевірку', async () => {
    // Нові: 1 (вгадаємо), 2 (помилимось). Вивчене: 3 (вгадаємо).
    const command = vi.fn(
      async (path: string, body: Record<string, unknown>): Promise<ApiResult<unknown>> => {
        if (path.endsWith('/test-cycles')) {
          const n = body.learning_item_id === id(1) ? 1 : 2;
          return {
            ok: true,
            status: 201,
            data: {
              test_cycle_id: cycleId(n),
              context_id: CTX,
              learning_item_id: id(n),
              cycle_kind: 'first_test',
              state: 'active',
              state_version: 1,
              expires_at: '2026-11-27T15:00:00.000Z',
              required_channels: ['EN_TO_UA'],
              questions: [question(n, cycleId(n))],
            },
          };
        }
        if (path.endsWith('/practice-reviews')) {
          expect(body).toEqual({ learning_item_id: id(3), in_check: true });
          return {
            ok: true,
            status: 201,
            data: {
              practice_review_id: reviewId(3),
              context_id: CTX,
              learning_item_id: id(3),
              review_kind: 'due_review',
              state: 'active',
              state_version: 5,
              expires_at: '2026-11-26T16:00:00.000Z',
              question: question(3, null),
            },
          };
        }
        if (path.includes('/test-cycles/')) {
          const n = path.includes(cycleId(1)) ? 1 : 2;
          const right = body.selected_option_id === id(n);
          return {
            ok: true,
            status: 200,
            data: {
              test_cycle_id: cycleId(n),
              state: right ? 'passed' : 'needs_relearn',
              state_version: 2,
              answer: {
                evidence_channel: 'EN_TO_UA',
                correctness: right ? 'correct' : 'incorrect',
              },
              cycle_result: {
                result: right ? 'passed' : 'needs_relearn',
                weak_channels: right ? [] : ['EN_TO_UA'],
                word_state: right ? 'green' : 'learning',
                leaf_appeared: right,
                english_form: `word${n}`,
                ukrainian_meaning: `слово${n}`,
              },
            },
          };
        }
        return {
          ok: true,
          status: 200,
          data: {
            practice_review_id: reviewId(3),
            review_state: 'completed',
            correctness: 'correct',
            correct_option_id: id(3),
            correct_text: 'word3',
            word_state: 'green',
            leaf: 'green',
            due_at: '2026-12-01T00:00:00.000Z',
            state_version: 6,
            english_form: 'word3',
            ukrainian_meaning: 'слово3',
          },
        };
      },
    );
    const get = vi.fn(async () => ({
      ok: true as const,
      status: 200,
      data: {
        context_id: CTX,
        plan_version: 'check-v1',
        new_item_ids: [id(1), id(2)],
        review_item_ids: [id(3)],
      },
    }));
    const api = { get, command, publicPost: vi.fn() } as unknown as ApiClient;
    const onDone = vi.fn();
    render(<CheckFlow api={api} contextId={CTX} onDone={onDone} onLearn={() => {}} />);
    expect(await screen.findByText('Перевіримо 3 слова')).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith(`/api/v1/contexts/${CTX}/check-plan`);
    fireEvent.click(screen.getByRole('button', { name: 'Почати перевірку' }));

    for (let k = 0; k < 3; k++) {
      const prompt = await screen.findByText(/^word[123]$/);
      const n = Number(prompt.textContent!.slice(-1));
      // План 2.3: «Питання N з M».
      expect(screen.getByText(new RegExp(`Питання ${k + 1} з 3`))).toBeInTheDocument();
      // слово 2 — помилка, решта — правильно
      const pick = n === 2 ? 'opt 7' : `opt ${n}`;
      fireEvent.click(screen.getByRole('button', { name: new RegExp(pick) }));
      if (n === 2) {
        // План 2.15: після хибної відповіді позначки видно 1,5 с.
        expect(
          await screen.findByText(/повчимо в іншій грі/, undefined, { timeout: 3000 }),
        ).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
      }
      await waitFor(() => expect(screen.queryByText(`word${n}`)).not.toBeInTheDocument(), {
        timeout: 3000,
      });
    }
    expect(await screen.findByText('Нових листків: 1')).toBeInTheDocument();
    expect(screen.getByText(/Ще повчимо в іншій грі/)).toBeInTheDocument();
    expect(screen.getByText(/пам’ятаєш 1 з 1/)).toBeInTheDocument();
    expect(command.mock.calls.filter(([p]) => String(p).endsWith('/test-cycles'))).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'На головну' }));
    expect(onDone).toHaveBeenCalled();
  });

  it('D-46: нове слово — два питання; проміжна помилка не підказує відповіді, підсумок — після другого', async () => {
    const q2 = {
      ...question(1, cycleId(1)),
      question_token: '00000000-0000-8000-8000-000000001001',
      evidence_channel: 'UA_TO_EN',
      prompt_text: 'слово1',
      prompt_lang: 'uk',
    };
    let answered = 0;
    const command = vi.fn(
      async (path: string, body: Record<string, unknown>): Promise<ApiResult<unknown>> => {
        if (path.endsWith('/test-cycles'))
          return {
            ok: true,
            status: 201,
            data: {
              test_cycle_id: cycleId(1),
              context_id: CTX,
              learning_item_id: id(1),
              cycle_kind: 'first_test',
              state: 'active',
              state_version: 1,
              expires_at: '2026-11-27T15:00:00.000Z',
              required_channels: ['EN_TO_UA', 'UA_TO_EN'],
              questions: [question(1, cycleId(1)), q2],
            },
          };
        answered += 1;
        const last = answered === 2;
        // Перше питання — помилка, друге — правильно: листка немає.
        const right = answered === 2 && body.selected_option_id === id(1);
        return {
          ok: true,
          status: 200,
          data: {
            test_cycle_id: cycleId(1),
            state: last ? 'needs_relearn' : 'active',
            state_version: 1 + answered,
            answer: { evidence_channel: 'EN_TO_UA', correctness: right ? 'correct' : 'incorrect' },
            cycle_result: last
              ? {
                  result: 'needs_relearn',
                  weak_channels: ['EN_TO_UA'],
                  word_state: 'learning',
                  leaf_appeared: false,
                  english_form: 'word1',
                  ukrainian_meaning: 'слово1',
                }
              : null,
          },
        };
      },
    );
    const api = {
      get: vi.fn(async () => ({
        ok: true as const,
        status: 200,
        data: {
          context_id: CTX,
          plan_version: 'check',
          new_item_ids: [id(1)],
          review_item_ids: [],
        },
      })),
      command,
      publicPost: vi.fn(),
    } as unknown as ApiClient;
    render(<CheckFlow api={api} contextId={CTX} onDone={() => {}} onLearn={() => {}} />);
    expect(await screen.findByText(/два питання: переклад і написання/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Почати перевірку' }));
    // Перше питання — помилка: без екрана «Не так», одразу друге питання.
    const first = await screen.findByText(/^(word1|слово1)$/);
    const firstText = first.textContent;
    fireEvent.click(screen.getByRole('button', { name: /opt 7/ }));
    await waitFor(() => expect(screen.queryByText(firstText!)).not.toBeInTheDocument(), {
      timeout: 3000,
    });
    expect(screen.queryByText(/повчимо в іншій грі/)).not.toBeInTheDocument();
    await screen.findByText(/^(word1|слово1)$/);
    fireEvent.click(screen.getByRole('button', { name: /opt 1/ }));
    expect(
      await screen.findByText(/повчимо в іншій грі/, undefined, { timeout: 3000 }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    expect(await screen.findByText('Цього разу без нових листків')).toBeInTheDocument();
    expect(command.mock.calls.filter(([p]) => String(p).includes('/answers'))).toHaveLength(2);
  });

  it('порожній план — запрошення спершу вчити й грати', async () => {
    const api = {
      get: vi.fn(async () => ({
        ok: true as const,
        status: 200,
        data: { context_id: CTX, plan_version: 'check-v1', new_item_ids: [], review_item_ids: [] },
      })),
      command: vi.fn(),
      publicPost: vi.fn(),
    } as unknown as ApiClient;
    const onLearn = vi.fn();
    render(<CheckFlow api={api} contextId={CTX} onDone={() => {}} onLearn={onLearn} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Вчити' }));
    expect(onLearn).toHaveBeenCalled();
  });
});
