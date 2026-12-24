/** Демо Word Wheels (/__games/word-wheels): 6 кіл, клавіатурний поворот, без проміжного фідбеку (Spec v1.0 §8, §10). */
import { fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { GameInputPackage } from '@ew/contracts/learning';
import fixture from '../__fixtures__/game-input.stage1.json';
import {
  WORD_WHEELS_POOL_TARGET,
  rotatePools,
  withTestTopUp,
  wordWheelsItems,
} from '../live-content';
import WordWheelsDemo, { newWordWheelsAttempt, nextWordWheelsAttempt } from './WordWheelsDemo';

describe('WordWheelsDemo', () => {
  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('6 фокусованих кіл; стрілка повертає коло; жодних «правильно» до SOLVED', () => {
    render(<WordWheelsDemo />);
    const wheels = screen.getAllByRole('button', { name: / — коло \d/ });
    expect(wheels).toHaveLength(6);
    const holeX = () => document.querySelector('.ww__wheel g circle')?.getAttribute('cx');
    const before = holeX();
    fireEvent.keyDown(wheels[0]!, { key: 'ArrowRight' });
    expect(holeX()).not.toBe(before);
    expect(screen.queryByText(/правильно/i)).toBeNull();
  });
});

describe('слова учня з пакета сервера', () => {
  afterEach(() => vi.restoreAllMocks());

  it('неповний блок: рівень створюється за кожного seed, слова блоку завжди в ньому', () => {
    const full = GameInputPackage.parse(fixture);
    const block = full.block_items.slice(0, 3);
    for (let n = 1; n <= 100; n++) {
      // Фіксований seed спроби замість випадкового: збій був би відтворюваний.
      vi.spyOn(crypto, 'getRandomValues').mockImplementation((b) => {
        new DataView((b as Uint8Array).buffer).setUint32(4, n);
        return b;
      });
      const pkg = withTestTopUp(
        rotatePools({ ...full, block_items: block }, `launch-${n}`),
        WORD_WHEELS_POOL_TARGET,
      );
      const a = newWordWheelsAttempt(1, wordWheelsItems(pkg), block.length);
      const ids = a.pairs.map((p) => p.learning_item_id);
      for (const b of block) expect(ids).toContain(b.learning_item_id);
    }
  });

  it('відмова посеред гри: наступний рівень будується зі слів попереднього, інші помилки не ховаються', () => {
    const first = newWordWheelsAttempt(1);
    const next = nextWordWheelsAttempt(first, () => {
      throw new Error('LEARN_GAME_INPUT_NOT_READY: word_wheels_label_geometry (W3@63.2)');
    });
    expect(next.input.attempt_index).toBe(2);
    expect(next.input.attempt_id).not.toBe(first.input.attempt_id);
    expect(next.input.items).toBe(first.input.items);
    expect(() =>
      nextWordWheelsAttempt(first, () => {
        throw new Error('інша помилка');
      }),
    ).toThrow('інша помилка');
  });
});
