/** Навчальна гра на неповному блоці: нових слів у черзі лишилося < 5 — блок усе одно можна пройти. */
import { GameInputPackage } from '@ew/contracts/learning';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fixture from '../games/__fixtures__/game-input.stage1.json';
import type { ApiClient } from '../api/client';
import { blockMarks, chooseBlockGame, markCardsSeen } from './games-progress';
import { LiveGame } from './live-games';
import { WordRecall } from './word-recall';

const full = GameInputPackage.parse(fixture);
/** Короткий список класу (E-35): своїх слів — лише блок, решту варіантів сервер добрав поза списком. */
const short = {
  ...full,
  block_items: full.block_items.slice(0, 3),
  extra_items: [],
  filler_items: full.extra_items,
};
const blockId = full.block_id!;

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

describe('неповний блок (3 слова)', () => {
  it('обрана блоку гра відкривається, а не повертає до «Спершу познайомся з новими словами»', async () => {
    markCardsSeen(full.context_id, blockId);
    const gameId = chooseBlockGame(full.context_id, blockId, blockMarks({}, 3));
    const api = {
      get: vi.fn(async () => ({ ok: true, status: 200, data: short })),
      command: vi.fn(),
      publicPost: vi.fn(),
    } as unknown as ApiClient;
    render(
      <LiveGame
        api={api}
        contextId={full.context_id}
        gameId={gameId}
        onExit={() => {}}
        onLearn={() => {}}
        onPlay={() => {}}
        onCheck={() => {}}
        playedGameIds={[]}
        learnFlow
      />,
    );
    expect(await screen.findByRole('button', { name: /Почати|Інший рівень/ })).toBeInTheDocument();
    expect(screen.queryByText(/Спершу познайомся/)).toBeNull();
  });

  it('після гри просить вибрати рівно стільки слів, скільки в блоці', () => {
    render(
      <WordRecall
        targets={short.block_items.map((i) => i.english_form)}
        distractors={full.extra_items.map((i) => i.english_form)}
        seed="s"
        onDone={() => {}}
      />,
    );
    expect(screen.getByText('Вибери рівно 3 слова. Вибрано: 0/3')).toBeInTheDocument();
  });
});
