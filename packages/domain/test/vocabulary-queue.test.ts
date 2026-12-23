/** ТЗ v1.2 §20.9, §8.2, §8.3, §7.5; EC-VOC-001..003; TV-13 (нові категорії — лише для наступного блоку). */
import { describe, expect, it } from 'vitest';
import { conflictGroupId, type QueueCandidate, type QueueInput, selectLearningBlock } from '../src';

let n = 0;
const cand = (o: Partial<QueueCandidate> = {}): QueueCandidate => {
  const id = o.learningItemId ?? `item-${String(++n).padStart(3, '0')}`;
  return {
    learningItemId: id,
    contentVersionId: `v-${id}`,
    itemType: 'single_word',
    stageRequired: 1,
    difficulty: 1,
    frequencyRank: null,
    categoryIds: ['food'],
    semanticGroupId: null,
    prerequisites: [],
    hasAudio: true,
    mediaValid: true,
    coreGap: false,
    foundationPool: false,
    lastCandidateAt: null,
    ...o,
  };
};
const q = (candidates: QueueCandidate[], o: Partial<QueueInput> = {}): QueueInput => ({
  openedStage: 1,
  literacyMode: 'independent_reader',
  activeCategoryIds: ['food', 'animals'],
  targetDifficulty: 1,
  wordStates: new Map(),
  inProgressItemIds: new Set(),
  recentNewCategoryCounts: new Map(),
  candidates,
  ...o,
});
const ids = (r: ReturnType<typeof selectLearningBlock>) => r.items.map((i) => i.learningItemId);

describe('Vocabulary Queue (§20.9)', () => {
  it('is deterministic: same inputs → same ordered block', () => {
    const cs = Array.from({ length: 12 }, (_, i) =>
      cand({ learningItemId: `w${i}`, frequencyRank: 100 - i }),
    );
    const a = selectLearningBlock(q(cs));
    const b = selectLearningBlock(q([...cs].reverse()));
    expect(ids(a)).toEqual(ids(b));
    expect(ids(a)).toHaveLength(5);
    expect(a.algorithmVersion).toBe('vocabulary-queue-v1');
  });

  it('sort: core_gap → difficulty distance → frequency (null last) → id', () => {
    const cs = [
      cand({ learningItemId: 'freq1', frequencyRank: 1 }),
      cand({ learningItemId: 'core', coreGap: true, frequencyRank: 999 }),
      cand({ learningItemId: 'nullfreq' }),
      cand({ learningItemId: 'diff2', difficulty: 2, frequencyRank: 0 }),
      cand({ learningItemId: 'freq5', frequencyRank: 5 }),
    ];
    const r = selectLearningBlock(q(cs, { recentNewCategoryCounts: new Map() }));
    expect(ids(r)[0]).toBe('core');
    expect(ids(r).indexOf('freq1')).toBeLessThan(ids(r).indexOf('freq5'));
    expect(ids(r).indexOf('freq5')).toBeLessThan(ids(r).indexOf('nullfreq'));
  });

  it('filters stage, non-new, in-progress, inactive categories, literacy media, difficulty band', () => {
    const cs = [
      cand({ learningItemId: 'ok' }),
      cand({ learningItemId: 'stage2', stageRequired: 2 }),
      cand({ learningItemId: 'green' }),
      cand({ learningItemId: 'inblock' }),
      cand({ learningItemId: 'sport', categoryIds: ['sport'] }),
      cand({ learningItemId: 'noaudio', hasAudio: false }),
      cand({ learningItemId: 'broken', mediaValid: false }),
      cand({ learningItemId: 'hard', difficulty: 3 }),
    ];
    const r = selectLearningBlock(
      q(cs, {
        literacyMode: 'pre_reader',
        wordStates: new Map([['green', 'green']]),
        inProgressItemIds: new Set(['inblock']),
      }),
    );
    expect(ids(r)).toEqual(['ok']);
    expect(r.shortfall).toBe('insufficient_candidates'); // EC-VOC-002: менший блок із причиною
    expect(r.diagnostics.excluded).toEqual({
      stage: 1,
      not_new: 2,
      category: 1,
      literacy_media: 2,
      difficulty_band: 1,
    });
  });

  it('EC-VOC-001 / §8.3: at most one item per narrow semantic group', () => {
    const fruit = ['apple', 'pear', 'peach', 'orange', 'lemon'].map((w, i) =>
      cand({ learningItemId: w, semanticGroupId: 'fruit', frequencyRank: i }),
    );
    const other = ['dog', 'cat', 'red', 'tree'].map((w) =>
      cand({ learningItemId: w, frequencyRank: 50 }),
    );
    const r = selectLearningBlock(q([...fruit, ...other]));
    expect(ids(r).filter((x) => fruit.some((f) => f.learningItemId === x))).toEqual(['apple']);
    expect(ids(r)).toHaveLength(5);
    expect(r.diagnostics.excluded.semantic_conflict).toBe(4);
  });

  it('EC-VOC-003: mandatory prerequisite must be GREEN; recommended is soft', () => {
    const cs = [
      cand({
        learningItemId: 'put_on',
        itemType: 'chunk_phrasal_verb',
        stageRequired: 3,
        prerequisites: [{ learningItemId: 'put', mandatory: true }],
      }),
      cand({
        learningItemId: 'get_up',
        itemType: 'chunk_phrasal_verb',
        stageRequired: 3,
        prerequisites: [{ learningItemId: 'up', mandatory: false }],
      }),
    ];
    const r = selectLearningBlock(q(cs, { openedStage: 3 }));
    expect(ids(r)).toEqual(['get_up']);
    const r2 = selectLearningBlock(
      q(cs, { openedStage: 3, wordStates: new Map([['put', 'green']]) }),
    );
    expect(ids(r2).sort()).toEqual(['get_up', 'put_on']);
  });

  it('§8.2 step 9 / §20.9 key 5: category balance breaks ties after frequency (N-17)', () => {
    const food = Array.from({ length: 5 }, (_, i) =>
      cand({ learningItemId: `f${i}`, categoryIds: ['food'] }),
    );
    const animals = Array.from({ length: 5 }, (_, i) =>
      cand({ learningItemId: `a${i}`, categoryIds: ['animals'] }),
    );
    const r = selectLearningBlock(q([...food, ...animals]));
    expect([...ids(r)].sort()).toEqual(['a0', 'a1', 'a2', 'f0', 'f1']);
    expect(ids(r).filter((x) => x.startsWith('a'))).toHaveLength(3);
    // Частотність (ключ 4) старша за баланс (ключ 5): частотніші food беруться першими.
    const freqFood = food.map((c, i) => ({ ...c, frequencyRank: i }));
    expect(ids(selectLearningBlock(q([...freqFood, ...animals])))).toEqual([
      'f0',
      'f1',
      'f2',
      'f3',
      'f4',
    ]);
  });

  it('§7.5 Stage 2 mix: 3 single words + 2 action/basic phrases', () => {
    const words = Array.from({ length: 6 }, (_, i) =>
      cand({ learningItemId: `w${i}`, frequencyRank: i }),
    );
    const acts = Array.from({ length: 3 }, (_, i) =>
      cand({
        learningItemId: `act${i}`,
        itemType: 'action_basic_phrase',
        stageRequired: 2,
        frequencyRank: 20 + i,
      }),
    );
    const r = selectLearningBlock(q([...words, ...acts], { openedStage: 2 }));
    expect(r.items.filter((i) => i.slot >= 3).map((i) => i.learningItemId)).toEqual([
      'act0',
      'act1',
    ]);
    expect(ids(r).filter((x) => x.startsWith('w'))).toHaveLength(3);
  });

  it('§7.5: vacant slot is filled by an eligible lower-stage item, never by an unknown construction', () => {
    const words = Array.from({ length: 6 }, (_, i) =>
      cand({ learningItemId: `w${i}`, frequencyRank: i }),
    );
    const r = selectLearningBlock(q(words, { openedStage: 2 })); // жодної action_basic_phrase
    expect(ids(r)).toHaveLength(5);
    expect(r.shortfall).toBeNull();
  });

  it('foundation-pool exception outside active categories: max 1 per block', () => {
    const fp = Array.from({ length: 3 }, (_, i) =>
      cand({
        learningItemId: `fp${i}`,
        categoryIds: ['core'],
        foundationPool: true,
        coreGap: true,
      }),
    );
    const r = selectLearningBlock(
      q([...fp, ...Array.from({ length: 6 }, (_, i) => cand({ learningItemId: `w${i}` }))]),
    );
    expect(ids(r).filter((x) => x.startsWith('fp'))).toHaveLength(1);
  });

  it('class list words ignore the difficulty band, nearest level first; others keep it (ERRATA E-31)', () => {
    const levels = (fromClassList: boolean) =>
      [4, 3, 2, 1].map((d) => cand({ learningItemId: `d${d}`, difficulty: d, fromClassList }));
    expect(ids(selectLearningBlock(q(levels(true))))).toEqual(['d1', 'd2', 'd3', 'd4']);
    expect(ids(selectLearningBlock(q(levels(false))))).toEqual(['d1', 'd2']);
  });

  it('topic groups do not limit a block, real semantic groups still do (ERRATA E-32)', () => {
    expect(conflictGroupId('g1', 'design-terms')).toBeNull();
    expect(conflictGroupId('g1', 'citrus')).toBe('g1');
    expect(conflictGroupId(null, null)).toBeNull();
  });

  it('TV-13: categories are an input of the next selection only (snapshot is the caller’s)', () => {
    const cs = [
      cand({ learningItemId: 'food1', categoryIds: ['food'] }),
      cand({ learningItemId: 'sport1', categoryIds: ['sport'] }),
    ];
    expect(ids(selectLearningBlock(q(cs, { activeCategoryIds: ['food'] })))).toEqual(['food1']);
    expect(ids(selectLearningBlock(q(cs, { activeCategoryIds: ['sport'] })))).toEqual(['sport1']);
  });
});
