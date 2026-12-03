/** Конверт ігрового факту (ADR-0009 §1): токен збігається з серверним, `assets_loaded` чесний. */
import { GameExposureFact } from '@ew/contracts/learning';
import { CatchEvidenceCollector, gameInteractionToken } from '@ew/learn-runtime';
import { describe, expect, it } from 'vitest';
import fixture from '../games/__fixtures__/game-input.stage1.json';
import { toGameFact } from './use-game-facts';

const item = fixture.block_items[0]!;
const draft = {
  game_evidence_version: 'game-evidence-v1' as const,
  game_id: 'GAME-01' as const,
  game_spec_version: '1.5',
  shared_contract_version: '1.0',
  attempt_id: '0190a1b2-c3d4-4e5f-8a6b-7c8d9e0f1a2b',
  source_index: 3,
  source_event: 'round_success' as const,
  learning_item_id: item.learning_item_id,
  sense_id: item.sense_id,
  led: 'ua' as const,
  representation: ['text', 'pictogram'] as const,
  occurred_at_active_ms: 1234.5,
  active_game_time_ms: 9876.4,
  visible_throughout: true,
  completion: 'completed' as const,
};

describe('toGameFact', () => {
  it('відповідає контракту; токен — той самий, що перевіряє сервер; версія контенту з пакета', () => {
    const f = toGameFact(draft, {
      blockId: fixture.block_id,
      sessionId: '0190a1b2-c3d4-4e5f-8a6b-7c8d9e0f1a2c',
      item: item as never,
      imagesLoaded: () => true,
      now: new Date('2026-11-15T10:00:00Z'),
    });
    expect(GameExposureFact.parse(f)).toEqual(f);
    expect(f.interaction_token).toBe(
      gameInteractionToken({
        blockId: fixture.block_id,
        gameId: 'GAME-01',
        attemptId: draft.attempt_id,
        sourceIndex: 3,
        learningItemId: item.learning_item_id,
      }),
    );
    expect(f.content_version).toBe(item.content_version_id);
    expect(f.occurred_at_active_ms).toBe(1235);
  });

  it('піктограма показана, але не завантажилась → assets_loaded = false', () => {
    const f = toGameFact(draft, {
      blockId: fixture.block_id,
      sessionId: '0190a1b2-c3d4-4e5f-8a6b-7c8d9e0f1a2c',
      item: item as never,
      imagesLoaded: () => false,
      now: new Date(),
    });
    expect(f.assets_loaded).toBe(false);
    expect(
      toGameFact(
        { ...draft, representation: ['text'] },
        {
          blockId: fixture.block_id,
          sessionId: '0190a1b2-c3d4-4e5f-8a6b-7c8d9e0f1a2c',
          item: item as never,
          imagesLoaded: () => false,
          now: new Date(),
        },
      ).assets_loaded,
    ).toBe(true);
  });

  it('колектор Catch існує й приймає події (тип-перевірка ланцюга)', () => {
    expect(new CatchEvidenceCollector('a').push([])).toEqual([]);
  });
});
