/**
 * Екран TEST (ТЗ §9.4–9.10; ADR-0011; D-39): цикли кількох слів, питання перемішані (те саме слово не поспіль),
 * плитки «Склади з букв»,
 * результат із листками. API — підставний.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient, ApiResult } from '../api/client';
import { TestFlow } from './test-flow';

const CTX = '019a5a3c-0000-7000-8000-0000000000c1';
const id = (n: number) => `00000000-0000-5000-8000-00000000000${n}`;
const cycle = (item: number) => ({
  test_cycle_id: `019a5a3c-0000-7000-8000-00000000c00${item}`,
  context_id: CTX,
  learning_item_id: id(item),
  cycle_kind: 'first_test',
  state: 'active',
  state_version: 1,
  expires_at: '2026-11-18T15:00:00.000Z',
  required_channels: ['EN_TO_UA', 'UA_TO_EN', 'IMAGE_OR_AUDIO'],
  questions: (['EN_TO_UA', 'UA_TO_EN', 'IMAGE_OR_AUDIO'] as const).map((ch, i) => ({
    question_token: `00000000-0000-8000-8000-0000000${item}${i}000`,
    test_cycle_id: `019a5a3c-0000-7000-8000-00000000c00${item}`,
    evidence_channel: ch,
    exercise_type: ch === 'UA_TO_EN' ? 'LETTERS' : 'EX-02',
    input: ch === 'UA_TO_EN' ? 'letters' : 'choice',
    letters: ch === 'UA_TO_EN' ? ['t', 'c', 'x', 'a', 'q'] : null,
    timer_mode: 'untimed',
    time_limit_ms: null,
    prompt_text: `${ch}-${item}`,
    prompt_lang: 'en',
    prompt_image_url: null,
    prompt_audio_url: null,
    options:
      ch === 'UA_TO_EN'
        ? null
        : [1, 2, 3, 4].map((n) => ({
            option_id: id(n),
            text: `opt ${n}`,
            image_url: null,
            audio_url: null,
          })),
  })),
});

afterEach(cleanup);

describe('TestFlow', () => {
  it('interleaves channels across words and shows new leaves at the end', async () => {
    const answered: string[] = [];
    const command = vi.fn(
      async (path: string, body: Record<string, unknown>): Promise<ApiResult<unknown>> => {
        if (path.endsWith('/test-cycles')) {
          const n = body.learning_item_id === id(1) ? 1 : 2;
          return { ok: true, status: 201, data: cycle(n) };
        }
        const token = String(body.question_token);
        answered.push(token);
        const item = token.includes('00000001') ? 1 : 2;
        const done = answered.filter((t) => t.includes(`0000000${item}`)).length;
        const last = done === 3;
        return {
          ok: true,
          status: 200,
          data: {
            test_cycle_id: cycle(item).test_cycle_id,
            state: last ? 'passed' : 'active',
            state_version: 2,
            answer: { evidence_channel: 'EN_TO_UA', correctness: 'correct' },
            cycle_result: last
              ? {
                  result: 'passed',
                  weak_channels: [],
                  word_state: 'green',
                  leaf_appeared: true,
                  english_form: `w${item}`,
                  ukrainian_meaning: `с${item}`,
                }
              : null,
          },
        };
      },
    );
    const api = { get: vi.fn(), command } as unknown as ApiClient;
    const done = vi.fn();
    render(<TestFlow api={api} contextId={CTX} itemIds={[id(1), id(2)]} onDone={done} />);
    expect(screen.getByText('2 слова готові до перевірки')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Почати перевірку' }));
    for (let i = 0; i < 6; i++) {
      const tiles = await screen.findByRole('group', { name: 'Букви' }).catch(() => null);
      if (tiles) {
        // c-a-t з плиток
        for (const l of ['c', 'a', 't'])
          fireEvent.click(
            screen.getAllByRole('button', { name: l }).find((b) => !b.hasAttribute('disabled'))!,
          );
        fireEvent.click(screen.getByRole('button', { name: 'Перевірити' }));
      } else {
        fireEvent.click((await screen.findAllByRole('button', { name: /opt 1/ }))[0]!);
      }
      await waitFor(() => expect(answered).toHaveLength(i + 1), { timeout: 3000 });
      await new Promise((r) => setTimeout(r, 800));
    }
    // D-39: усі 6 питань, перевірки одного слова ніколи не поспіль.
    const items = answered.map((t) => t.slice(-5, -4));
    expect(items).toHaveLength(6);
    for (let i = 1; i < items.length; i++) expect(items[i]).not.toBe(items[i - 1]);
    const letters = command.mock.calls
      .map((c) => c[1] as Record<string, unknown>)
      .filter((b) => b.typed_text !== undefined && b.typed_text !== null);
    expect(letters.map((b) => b.typed_text)).toEqual(['cat', 'cat']);
    await screen.findByText('Нових листків: 2');
    fireEvent.click(screen.getByRole('button', { name: 'На головну' }));
    expect(done).toHaveBeenCalled();
  }, 20000);
});
