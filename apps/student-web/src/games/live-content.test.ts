/**
 * Розкладка пакета game-input (чернетка, CONFLICTS N-26) на вхід п'яти ігор. Фікстура — слова Stage 1 з
 * `content/enrichment/stage1` (контент, не дані дітей); id синтетичні.
 */
import { GameInputPackage } from '@ew/contracts/learning';
import { describe, expect, it } from 'vitest';
import fixture from './__fixtures__/game-input.stage1.json';
import {
  LIVE_POOL_MIN,
  catchContent,
  laneRunnerContent,
  liveProblem,
  platformJumpDistractors,
  platformJumpItems,
  rotatePools,
  seenWordCount,
  withTestTopUp,
  wordWheelsItems,
} from './live-content';

const pkg = GameInputPackage.parse(fixture);

describe('live game content from game-input', () => {
  it('carries pictogram and audio from the package media; without media the word stays text-only', () => {
    expect(catchContent(pkg).targets.every((i) => i.pictogram_id === null)).toBe(true);
    const media = {
      image_url: '/media/pictograms/0123456789abcdef.svg',
      audio_en_url: '/media/audio/en-GB/0123456789abcdef.mp3',
      audio_uk_url: null,
    };
    const withMedia = { ...pkg, block_items: pkg.block_items.map((i) => ({ ...i, media })) };
    for (const t of catchContent(withMedia).targets) {
      expect(t.pictogram_id).toBe(media.image_url);
      expect(t.audio_asset_id).toBe(media.audio_en_url);
    }
  });

  it('rotatePools (власник 24.11): інші дистрактори на кожен запуск, ті самі цілі й бакети, детерміновано від seed', () => {
    const a = catchContent(rotatePools(pkg, 'b:GAME-01:1'));
    const b = catchContent(rotatePools(pkg, 'b:GAME-01:2'));
    const ids = (l: readonly { learning_item_id: string }[]) => l.map((i) => i.learning_item_id);
    expect(ids(a.targets)).toEqual(ids(catchContent(pkg).targets));
    expect(ids(a.gameplayDistractors)).not.toEqual(ids(b.gameplayDistractors));
    expect(ids(catchContent(rotatePools(pkg, 'b:GAME-01:1')).gameplayDistractors)).toEqual(
      ids(a.gameplayDistractors),
    );
    const r = rotatePools(pkg, 'x');
    expect(new Set(ids(r.extra_items))).toEqual(new Set(ids(pkg.extra_items)));
    expect(new Set(ids(r.known_items))).toEqual(new Set(ids(pkg.known_items)));
  });

  it('needs an active block of exactly 5', () => {
    expect(liveProblem(pkg)).toBeNull();
    expect(liveProblem({ ...pkg, block_id: null, block_items: [] })).toBe('no_block');
    expect(liveProblem({ ...pkg, block_items: pkg.block_items.slice(0, 3) })).toBe('block_size');
  });

  it('неповний блок (< 5 нових слів у черзі): ігри з пулом доступні, Catch / Pop Rush — ні', () => {
    const short = { ...pkg, block_items: pkg.block_items.slice(0, 3) };
    expect(liveProblem(short, false)).toBeNull();
    expect(liveProblem(short, true)).toBe('block_size');
  });

  it('Catch/Pop Rush: targets are the block, distractors come from extras (never a target)', () => {
    const c = catchContent(pkg);
    const ids = new Set(c.targets.map((i) => i.learning_item_id));
    expect(c.targets).toHaveLength(5);
    expect(c.gameplayDistractors).toHaveLength(8);
    expect(c.recallDistractors.length).toBeGreaterThanOrEqual(7);
    for (const d of [...c.gameplayDistractors, ...c.recallDistractors])
      expect(ids.has(d.learning_item_id)).toBe(false);
  });

  // Учень, що вже має інші слова: 3 введені сьогодні поза блоком і 6 — раніше.
  const veteran = {
    ...pkg,
    new_today_items: pkg.extra_items.slice(20, 23),
    known_items: pkg.extra_items.slice(23, 29),
    extra_items: pkg.extra_items.slice(0, 20),
  };
  const extraIds = (p: typeof pkg) => new Set(p.extra_items.map((i) => i.learning_item_id));

  it('Lane Runner: лише слова, які учень бачив — new_today (блок + сьогоднішні) і known; без добору (GAME-03 §2.1)', () => {
    const fresh = laneRunnerContent(pkg);
    expect(fresh.items).toHaveLength(5);
    expect(fresh.items.every((i) => i.source_bucket === 'new_today')).toBe(true);
    const v = laneRunnerContent(veteran);
    expect(v.items.filter((i) => i.source_bucket === 'new_today')).toHaveLength(8);
    expect(v.items.filter((i) => i.source_bucket === 'known')).toHaveLength(6);
    for (const i of v.items) expect(extraIds(veteran).has(i.learning_item_id)).toBe(false);
  });

  it('Lane Runner: дозволені лише пастки, перевірені сервером (fail-closed, GAME-03 §3)', () => {
    const c = laneRunnerContent(pkg);
    const hair = [...pkg.block_items, ...pkg.extra_items].find((i) => i.english_form === 'hair')!;
    expect(hair.lane_runner_typos).toContain('halr');
    expect(hair.lane_runner_typos).not.toContain('heir');
    expect(c.isRealWord('halr')).toBe(false);
    // Будь-що поза переліком сервера — «справжнє слово»: heir, сама ціль, невідомі форми.
    expect(c.isRealWord('heir')).toBe(true);
    expect(c.isRealWord('zzzz')).toBe(true);
  });

  it('Platform Jump / Word Wheels: блок першим, далі сьогоднішні й відомі; не-введені слова не стають цілями', () => {
    for (const items of [platformJumpItems(veteran), wordWheelsItems(veteran)]) {
      expect(items).toHaveLength(14);
      expect(new Set(items.map((i) => i.learning_item_id)).size).toBe(14);
      expect(items.slice(0, 5).map((i) => i.learning_item_id)).toEqual(
        pkg.block_items.map((i) => i.learning_item_id),
      );
      for (const i of items) expect(extraIds(veteran).has(i.learning_item_id)).toBe(false);
    }
    // Новий учень: 5 слів — Platform Jump можна, Word Wheels ще ні (потрібно 10–11 пар).
    expect(seenWordCount(pkg)).toBe(5);
    expect(seenWordCount(pkg)).toBeGreaterThanOrEqual(LIVE_POOL_MIN.platformJump);
    expect(seenWordCount(pkg)).toBeLessThan(LIVE_POOL_MIN.wordWheels);
    expect(seenWordCount(veteran)).toBe(14);
  });

  it('E-35: короткий список класу — слова поза ним лише неправильні варіанти, не цілі', () => {
    const short = {
      ...pkg,
      block_items: pkg.block_items.slice(0, 2),
      extra_items: [],
      filler_items: pkg.extra_items.slice(0, 20),
    };
    const block = short.block_items.map((i) => i.learning_item_id);
    const filler = short.filler_items.map((i) => i.learning_item_id);
    expect(platformJumpItems(short).map((i) => i.learning_item_id)).toEqual(block);
    expect(laneRunnerContent(short).items.map((i) => i.learning_item_id)).toEqual(block);
    expect(wordWheelsItems(withTestTopUp(short, 13)).map((i) => i.learning_item_id)).toEqual(block);
    expect(platformJumpDistractors(short).map((i) => i.learning_item_id)).toEqual(filler);
    // Слів досить — гра як раніше, без добору.
    expect(platformJumpDistractors({ ...pkg, filler_items: short.filler_items })).toEqual([]);
    // Catch / Pop Rush на списку рівно з 5 слів: неправильні варіанти й «які слова ти вчив?» — є.
    const c = catchContent({ ...pkg, extra_items: [], filler_items: short.filler_items });
    expect([c.gameplayDistractors.length, c.recallDistractors.length]).toEqual([8, 12]);
  });
});
