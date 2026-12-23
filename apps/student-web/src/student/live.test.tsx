/**
 * Застосунок учня на даних сервера: HOME з прогресу, LEARN створює блок лише коли scheduler дозволяє
 * (ТЗ §20.8), показує справжні слова й причину, якщо слів немає. API — підставний; лише синтетичні дані.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient, ApiResult } from '../api/client';
import type { NextActivitySnapshot } from '@ew/contracts/learning';
import { dayState, StudentLive } from './live';

const CTX = '019a5a3c-0000-7000-8000-0000000000c1';
const profile = {
  user_id: '019a5a3c-0000-7000-8000-0000000000a1',
  username: 'olia_2016',
  display_name: 'Оля',
  birth_year: 2016,
  role: 'student',
  account_status: 'active',
  teacher_status: null,
  profile_timezone: 'Europe/Kyiv',
  email: null,
  email_verified: false,
  last_active_context_id: CTX,
  state_version: 1,
} as const;
const context = {
  context_id: CTX,
  context_type: 'self',
  class_id: null,
  status: 'active',
  literacy_mode: 'independent_reader',
  placement_difficulty: 1,
  opened_stage: 1,
  state_version: 3,
} as const;

const progress = (over: Record<string, unknown> = {}) => ({
  context_id: CTX,
  state_version: 3,
  opened_stage: 1,
  learning_day: '2026-11-11',
  daily_target: 10,
  new_items_today: 0,
  word_counts: {},
  leaves: { green: 7, yellow: 0 },
  ...over,
});
const words = ['cat', 'dog', 'fish', 'bird', 'horse'];
const uk = ['кіт', 'собака', 'риба', 'птах', 'кінь'];
const block = {
  block_id: '019a5a3c-0000-7000-8000-0000000000b1',
  context_id: CTX,
  state: 'active',
  algorithm_version: 'vocabulary-queue-v1',
  created_at: '2026-11-11T18:00:00.000Z',
  items: words.map((en, i) => ({
    learning_item_id: `00000000-0000-5000-8000-00000000000${i}`,
    content_version_id: `00000000-0000-5000-8000-00000000001${i}`,
    position: i + 1,
    english_form: en,
    ukrainian_meaning: uk[i],
    gloss_uk: null,
    categories: ['animals'],
    card_interaction_token: `00000000-0000-8000-8000-00000000002${i}`,
    // перше слово — з медіа, решта — без (канал недоступний, ТЗ §6.6)
    media:
      i === 0
        ? {
            image_url: '/media/pictograms/0123456789abcdef.svg',
            audio_en_url: '/media/audio/en-GB/0123456789abcdef.mp3',
            audio_uk_url: '/media/audio/uk-UA/0123456789abcdef.mp3',
          }
        : { image_url: null, audio_en_url: null, audio_uk_url: null },
  })),
  game_distractors: [] as unknown[],
};
const next = (type: string, over: Record<string, unknown> = {}) => ({
  activity_type: type,
  context_id: CTX,
  state_version: 3,
  algorithm_version: 'session-scheduler-v1',
  payload: {},
  active_block: null,
  ...over,
});

const ok = <T,>(data: T): ApiResult<T> => ({ ok: true, status: 200, data });

function fakeApi(state: { progress: unknown; next: unknown; create?: ApiResult<unknown> }) {
  const commands: { path: string; body: unknown; key: string }[] = [];
  const api: ApiClient = {
    get: vi.fn(async (path: string) =>
      ok(path.endsWith('/progress') ? state.progress : state.next),
    ) as ApiClient['get'],
    command: vi.fn(async (path: string, body: unknown, key: string) => {
      commands.push({ path, body, key });
      if (path.endsWith('/exposures'))
        return ok({
          exposure_event_id: null,
          learning_item_id: '',
          qualified: true,
          rejection_reason: null,
          exposure_count: 1,
        });
      const created = state.create ?? ok({ ...block, state_version: 4, shortfall: null });
      // Як справжній сервер: після створення блоку next-activity = learn з цим блоком.
      if (created.ok && path.endsWith('/learning-blocks'))
        state.next = next('learn', { state_version: 4, active_block: created.data });
      return created;
    }) as ApiClient['command'],
    read: vi.fn() as ApiClient['read'],
    publicPost: vi.fn() as ApiClient['publicPost'],
  };
  return { api, commands };
}

beforeEach(() => window.history.replaceState(null, '', '/'));
afterEach(cleanup);

const mount = (api: ApiClient) =>
  render(
    <StudentLive
      api={api}
      profile={profile}
      context={context}
      onSignOut={() => {}}
      onNewRecoveryCode={() => {}}
    />,
  );

describe('StudentLive — HOME', () => {
  it('leaves and today line come from the server', async () => {
    const { api } = fakeApi({
      progress: progress({ new_items_today: 5 }),
      next: next('new_block'),
    });
    mount(api);
    expect(await screen.findByRole('img', { name: 'Дерево слів: 7 вивчених' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Сьогодні 5 нових слів/ })).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith(`/api/v1/contexts/${CTX}/progress`);
  });

  it('daily target reached → no «0 нових слів»', async () => {
    const { api } = fakeApi({
      progress: progress({ new_items_today: 10 }),
      next: next('done_for_now', { payload: { reason: 'daily_target_reached' } }),
    });
    mount(api);
    expect(
      await screen.findByRole('link', { name: /На сьогодні все вивчено/ }),
    ).toBeInTheDocument();
  });
});

describe('StudentLive — LEARN', () => {
  it('new_block → POST with expected_state_version → real words, browse with arrows', async () => {
    const { api, commands } = fakeApi({ progress: progress(), next: next('new_block') });
    mount(api);
    fireEvent.click(await screen.findByRole('link', { name: /Вивчати/ }));
    expect(await screen.findByText('cat')).toBeInTheDocument();
    expect(screen.getByText('кіт')).toBeInTheDocument();
    expect(commands).toHaveLength(1);
    expect(commands[0]).toMatchObject({
      path: `/api/v1/contexts/${CTX}/learning-blocks`,
      body: { expected_state_version: 3 },
    });
    expect(commands[0].key.length).toBeGreaterThanOrEqual(8);
    // слово з медіа: pen-піктограма зі статики й кнопка озвучки
    expect(
      document.querySelector('[data-src="/media/pictograms/0123456789abcdef.svg"]'),
    ).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Прослухати слово cat' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Наступне слово' }));
    expect(await screen.findByText('dog')).toBeInTheDocument();
    // без медіа — ні картинки, озвучка неактивна з поясненням (картка, що відлітає, — inert і не рахується)
    expect(document.querySelector('.st-card:not([inert]) .ew-pictogram')).toBeNull();
    expect(screen.queryByRole('button', { name: /Прослухати/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Озвучка слова dog ще готується' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Попереднє слово' })).toBeEnabled();
  });

  it('active block from the server is shown as is, no new POST (TV-13)', async () => {
    const { api, commands } = fakeApi({
      progress: progress({ new_items_today: 5 }),
      next: next('learn', { active_block: block }),
    });
    window.history.replaceState(null, '', '/?p=learn');
    mount(api);
    expect(await screen.findByText('cat')).toBeInTheDocument();
    expect(commands).toHaveLength(0);
  });

  it('cards: «Далі» until all 5 are viewed, one card fact each, then «Почати вивчати» → games', async () => {
    const { api, commands } = fakeApi({
      progress: progress({ new_items_today: 5 }),
      next: next('learn', { active_block: block }),
    });
    window.history.replaceState(null, '', '/?p=learn');
    mount(api);
    expect(await screen.findByText('cat')).toBeInTheDocument();
    for (const w of words.slice(1)) {
      fireEvent.click(screen.getByRole('button', { name: /Далі/ }));
      expect(await screen.findByText(w)).toBeInTheDocument();
    }
    // назад і знову вперед — та сама картка не дає другого факту
    fireEvent.click(screen.getByRole('button', { name: 'Попереднє слово' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Наступне слово' }));
    fireEvent.click(await screen.findByRole('button', { name: /Почати вивчати/ }));
    // ТЗ §9.2: після 5 карток стартує LEARN-сесія — перша гра (Catch) зі словами блоку, поверх оболонки
    await waitFor(() => expect(document.querySelector('.st-learn')).toBeNull());
    const facts = commands.filter((c) => c.path.endsWith('/exposures'));
    expect(facts.map((f) => (f.body as { learning_item_id: string }).learning_item_id)).toEqual(
      block.items.map((i) => i.learning_item_id),
    );
    // слово без медіа: лише текст, стимул готовий одразу
    expect(facts[1]).toMatchObject({
      path: `/api/v1/learning-blocks/${block.block_id}/exposures`,
      body: {
        source: 'card',
        interaction_token: block.items[1]!.card_interaction_token,
        representation: ['text'],
        assets_loaded: true,
        visible_throughout: true,
      },
    });
    // слово з піктограмою: показано pictogram; поки файл не завантажився — assets_loaded false (ADR-0009 §1)
    expect(facts[0]!.body).toMatchObject({
      representation: ['text', 'pictogram'],
      assets_loaded: false,
    });
    expect(new Set(facts.map((f) => f.key)).size).toBe(5);
  });

  it('tab hidden while a card was shown → no card fact (ТЗ §8.5); the card can be re-viewed', async () => {
    const { api, commands } = fakeApi({
      progress: progress({ new_items_today: 5 }),
      next: next('learn', { active_block: block }),
    });
    window.history.replaceState(null, '', '/?p=learn');
    mount(api);
    expect(await screen.findByText('cat')).toBeInTheDocument();
    const vis = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    vis.mockReturnValue('visible');
    fireEvent.click(screen.getByRole('button', { name: /Далі/ }));
    expect(await screen.findByText('dog')).toBeInTheDocument();
    expect(commands.filter((c) => c.path.endsWith('/exposures'))).toHaveLength(0);
    vis.mockRestore();
  });

  it('nothing to learn now → the server reason, no POST', async () => {
    const { api, commands } = fakeApi({
      progress: progress({ new_items_today: 10 }),
      next: next('done_for_now', { payload: { reason: 'daily_target_reached' } }),
    });
    window.history.replaceState(null, '', '/?p=learn');
    mount(api);
    expect(
      await screen.findByText(/На сьогодні нові слова вивчено. Повертайся завтра/),
    ).toBeInTheDocument();
    expect(commands).toHaveLength(0);
  });

  it('no eligible words → honest message (audio is only a reason for pre-readers)', async () => {
    const { api } = fakeApi({
      progress: progress(),
      next: next('new_block'),
      create: { ok: false, status: 422, code: 'ITEM_NOT_ELIGIBLE', retryable: false },
    });
    window.history.replaceState(null, '', '/?p=learn');
    mount(api);
    expect(
      await screen.findByText('Нові слова ще готуються. Загляни трохи згодом.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/озвучка/)).toBeNull();
  });

  it('version conflict → one refetch and retry, then an error — never a request loop', async () => {
    const { api } = fakeApi({
      progress: progress(),
      next: next('new_block'),
      create: { ok: false, status: 409, code: 'STATE_VERSION_CONFLICT', retryable: false },
    });
    window.history.replaceState(null, '', '/?p=learn');
    mount(api);
    await waitFor(() => expect(api.command).toHaveBeenCalledTimes(2));
    await new Promise((r) => setTimeout(r, 50));
    expect(api.command).toHaveBeenCalledTimes(2);
    expect(await screen.findByText(/змінив|онов|версі|ще раз/i)).toBeInTheDocument();
  });
});

describe('StudentLive — D-52: обов’язкова десятка й обов’язковий вибір слів', () => {
  afterEach(() => window.localStorage.clear());

  it('десятку дня зараховано → «Вчити ще 10 слів?» замість автоматичного блоку; погодився — блок', async () => {
    const { api, commands } = fakeApi({
      progress: progress({ new_items_today: 10 }),
      next: next('new_block', { payload: { size: 5, targetStatus: 'reached' } }),
    });
    window.history.replaceState(null, '', '/?p=learn');
    mount(api);
    expect(await screen.findByText('10 слів на сьогодні вивчено!')).toBeInTheDocument();
    expect(screen.getByText(/Наступні обов’язкові 10 слів відкриються завтра/)).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 30));
    expect(commands).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Вчити ще 10 слів' }));
    expect(await screen.findByText('cat')).toBeInTheDocument();
    expect(commands).toHaveLength(1);
  });

  it('десятку зараховано, а список закінчився — «ще 10 слів» не пропонуємо', async () => {
    const { api } = fakeApi({
      progress: progress({ new_items_today: 10 }),
      next: next('new_block', { payload: { size: 5, targetStatus: 'reached', new_words_left: 0 } }),
      create: { ok: false, status: 409, code: 'ITEM_NOT_ELIGIBLE', retryable: false },
    });
    window.history.replaceState(null, '', '/?p=learn');
    mount(api);
    expect(await screen.findByText(/Нові слова ще готуються/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Вчити ще 10 слів' })).toBeNull();
  });

  it('посеред десятки (in_progress) — без питання, одразу слова', async () => {
    const { api, commands } = fakeApi({
      progress: progress({ new_items_today: 15 }),
      next: next('new_block', { payload: { size: 5, targetStatus: 'in_progress' } }),
    });
    window.history.replaceState(null, '', '/?p=learn');
    mount(api);
    expect(await screen.findByText('cat')).toBeInTheDocument();
    expect(commands).toHaveLength(1);
  });
});

describe('StudentLive — підказка перед перевіркою', () => {
  const open = (payload: object) => {
    const { api } = fakeApi({ progress: progress(), next: next('test', { payload }) });
    window.history.replaceState(null, '', '/?p=learn');
    mount(api);
  };
  it('нові слова ще є — обіцяємо їх після перевірки', async () => {
    open({ new_words_left: 3 });
    expect(await screen.findByText(/Після перевірки відкриються нові слова/)).toBeInTheDocument();
  });
  it('нових слів не лишилося — не обіцяємо', async () => {
    open({ new_words_left: 0 });
    expect(await screen.findByText(/Слова чекають на перевірку/)).toBeInTheDocument();
    expect(screen.queryByText(/відкриються нові слова/)).toBeNull();
  });
});

describe('dayState: «На сьогодні все вивчено» лише тоді, коли це правда', () => {
  const state = (n: ReturnType<typeof next>, introduced: number) =>
    dayState(n as unknown as NextActivitySnapshot, 10, introduced);

  it('відкриті картки — ще не вивчені слова: вони лишаються в лічильнику', () => {
    expect(state(next('learn', { active_block: block }), 5)).toEqual({ newToday: 10, note: null });
    expect(state(next('learn', { active_block: block }), 10)).toEqual({ newToday: 5, note: null });
  });

  it('10 слів відкрито, але не перевірено або не вгадано — підказка, що лишилося', () => {
    expect(state(next('test'), 10).note).toBe('Лишилося пройти перевірку');
    expect(state(next('learn'), 10).note).toBe('Повтори слова з перевірки');
    expect(
      state(next('learn', { active_block: { ...block, block_kind: 'relearn' } }), 10).note,
    ).toBe('Повтори слова з перевірки');
    expect(state(next('practice'), 0).note).toBe('Спершу повтори вивчені слова');
  });

  it('кінець короткого списку: у лічильнику лише слова, що справді лишилися', () => {
    const nb = (p: object) => next('new_block', { payload: { targetStatus: 'in_progress', ...p } });
    expect(state(nb({ new_words_left: 2 }), 0)).toEqual({ newToday: 2, note: null });
    expect(state(nb({ new_words_left: 50 }), 0)).toEqual({ newToday: 10, note: null });
    // Блок із 5 слів: 2 нові, 3 знайомі (E-30).
    expect(
      state(
        next('learn', { active_block: block, payload: { new_words_left: 0, block_words_left: 2 } }),
        2,
      ),
    ).toEqual({ newToday: 2, note: null });
    expect(state(nb({ new_words_left: 0 }), 2).note).toBe('Нових слів поки немає');
    expect(state(nb({ new_words_left: 0, carried_words: 1 }), 2).note).toBe(
      'Повтори слова з перевірки',
    );
  });

  it('ціль дня справді виконано — без підказки', () => {
    expect(state(next('new_block', { payload: { targetStatus: 'reached' } }), 10)).toEqual({
      newToday: 0,
      note: null,
    });
  });
});
