/** GAME-01 Catch: recall-хмара і результат (Catch Spec v1.5 §10–§11, §15). Синтетичні fixtures. */
import { describe, expect, it } from 'vitest';
import {
  CatchAttempt,
  buildRecallCloud,
  recallTagAccessibleName,
  selectRecallDistractors,
  type CatchAttemptEvent,
  type CatchControl,
  type GameContentItem,
} from '../src/index';

const item = (n: number, en = `word${n}`, accepted: string[] = []): GameContentItem => ({
  learning_item_id: `li-${String(n).padStart(2, '0')}`,
  sense_id: `s-${n}`,
  english_display_form: en,
  ukrainian_display_form: `слово${n}`,
  accepted_forms: accepted.map((value) => ({ lang: 'en' as const, value })),
  pictogram_id: `p-${n}`,
  audio_asset_id: null,
});
const targets = [1, 2, 3, 4, 5].map((n) => item(n));
const recallPool = Array.from({ length: 7 }, (_, i) => item(40 + i));
const pool = Array.from({ length: 10 }, (_, i) => item(20 + i));

describe('selectRecallDistractors (§10.1)', () => {
  it('рівно 7 валідних — ok', () => {
    const r = selectRecallDistractors(targets, recallPool);
    expect(r.ok && r.distractors.map((d) => d.learning_item_id)).toEqual(
      recallPool.map((d) => d.learning_item_id),
    );
  });

  it('відкидає target сесії, однакову EN-форму, синонім target і взаємозамінні дистрактори; бере перші 7 валідних', () => {
    const candidates = [
      targets[0]!, // слово сесії
      item(60, 'WORD1'), // збігається з target після нормалізації
      item(61, 'kitty', ['word2']), // синонім target (спільна accepted-форма)
      item(62, 'alpha'),
      item(63, 'alpha'), // дубль форми серед дистракторів
      ...Array.from({ length: 8 }, (_, i) => item(70 + i)),
    ];
    const r = selectRecallDistractors(targets, candidates);
    expect(r.ok && r.distractors.map((d) => d.learning_item_id)).toEqual([
      'li-62',
      'li-70',
      'li-71',
      'li-72',
      'li-73',
      'li-74',
      'li-75',
    ]);
  });

  it('менше 7 валідних → DISTRACTOR_POOL_INSUFFICIENT', () => {
    expect(selectRecallDistractors(targets, recallPool.slice(0, 6))).toEqual({
      ok: false,
      reason: 'DISTRACTOR_POOL_INSUFFICIENT',
    });
  });
});

describe('buildRecallCloud', () => {
  it('12 унікальних англійських тегів: 5 target + 7 дистракторів', () => {
    const cloud = buildRecallCloud(targets, recallPool, () => 0);
    expect(cloud).toHaveLength(12);
    expect(cloud.filter((t) => t.is_target)).toHaveLength(5);
    expect(new Set(cloud.map((t) => t.label.toLowerCase())).size).toBe(12);
    expect(cloud.find((t) => t.learning_item_id === 'li-01')!.label).toBe('word1');
  });

  it('порядок залежить від джерела випадковості (для кожного показу — новий) і не залежить від порядку входу', () => {
    let k = 0;
    const seq = (b: number) => (k++ * 7) % b;
    const a = buildRecallCloud(targets, recallPool, (b) => b - 1);
    const b = buildRecallCloud(
      [...targets].reverse(),
      [...recallPool].reverse(),
      (bound) => bound - 1,
    );
    expect(b).toEqual(a);
    expect(buildRecallCloud(targets, recallPool, seq)).not.toEqual(a);
  });

  it('некоректне джерело випадковості відхиляється', () => {
    expect(() => buildRecallCloud(targets, recallPool, (b) => b)).toThrow(RangeError);
  });
});

const goodPlayer = (a: CatchAttempt): CatchControl => {
  const next = [...(a.roundEngine?.activeObjects ?? [])]
    .filter((o) => o.kind === 'correct')
    .sort((x, y) => x.crossingTimeMs - y.crossingTimeMs)[0];
  return next ? { kind: 'pointer', x: next.centerX } : { kind: 'none' };
};

function attemptAtRecall(recallCandidates = recallPool) {
  const a = new CatchAttempt({
    attempt_id: 'att-1',
    attempt_index: 1,
    rng_seed: '0123456789abcdef',
    items: targets,
    distractorPool: pool,
    measureFallingText: (t) => t.length * 11,
    recallDistractorCandidates: recallCandidates,
    recallRandomInt: (b) => Math.floor(b / 2),
  });
  const log: CatchAttemptEvent[] = [];
  for (let t = 0; a.phase !== 'RECALL_SELECTION' && t < 600_000; t += 16)
    log.push(...a.frame(t, goodPlayer(a)));
  log.push(...a.drainEvents());
  return { a, log };
}

describe('CatchAttempt — recall і результат (§10–§11)', () => {
  it('без 7 валідних recall-дистракторів attempt не створюється (fail-fast)', () => {
    expect(
      () =>
        new CatchAttempt({
          attempt_id: 'x',
          attempt_index: 1,
          rng_seed: '0123456789abcdef',
          items: targets,
          distractorPool: pool,
          measureFallingText: () => 50,
          recallDistractorCandidates: recallPool.slice(0, 3),
          recallRandomInt: () => 0,
        }),
    ).toThrow('CATCH_INPUT_NOT_READY: DISTRACTOR_POOL_INSUFFICIENT');
  });

  it('рівно 5 виборів: шостий відхиляється, «Готово» лише при 5; до перевірки правильність не підказується', () => {
    const { a } = attemptAtRecall();
    expect(a.recallTags).toHaveLength(12);
    expect(a.canSubmitRecall).toBe(false);
    expect(a.submitRecall()).toBe(false);
    const ids = a.recallTags.map((t) => t.learning_item_id);
    for (const id of ids.slice(0, 5)) expect(a.toggleRecallTag(id)).toBe(true);
    expect(a.toggleRecallTag(ids[5]!)).toBe(false);
    expect(a.selectedRecallIds.size).toBe(5);
    expect(a.canSubmitRecall).toBe(true);
    expect(a.recallResult(ids[0]!)).toBeNull();
    expect(a.toggleRecallTag(ids[0]!)).toBe(true); // зняти можна
    expect(a.canSubmitRecall).toBe(false);
    expect(a.toggleRecallTag('unknown')).toBe(false);
  });

  it('5/5 → feedback без тайм-ауту → «Продовжити» → RESULT_SUCCESS і next_game_unlocked', () => {
    const { a } = attemptAtRecall();
    for (const t of a.recallTags.filter((x) => x.is_target)) a.toggleRecallTag(t.learning_item_id);
    expect(a.submitRecall()).toBe(true);
    expect(a.phase).toBe('RECALL_FEEDBACK');
    const es = a.drainEvents();
    const sub = es.find((e) => e.type === 'recall_submitted');
    expect(sub).toMatchObject({ correct_count: 5, passed: true });
    expect(es.some((e) => e.type === 'catch_attempt_completed')).toBe(true);
    // Feedback не закривається сам: кадри нічого не змінюють.
    expect(a.frame(10_000_000, { kind: 'none' })).toEqual([]);
    expect(a.phase).toBe('RECALL_FEEDBACK');
    expect(a.toggleRecallTag(a.recallTags[0]!.learning_item_id)).toBe(false); // заблоковано
    expect(a.continueAfterRecall()).toBe(true);
    expect(a.phase).toBe('RESULT_SUCCESS');
    expect(a.drainEvents().map((e) => e.type)).toEqual(['phase_changed', 'next_game_unlocked']);
    expect(a.result).toMatchObject({ status: 'success', recall_correct: 5 });
    expect(a.result!.catch_accuracy).not.toBeNull();
  });

  it('4/5 — зараховано; 3/5 — RESULT_RETRY і catch_attempt_failed(recall_below_threshold) (§10.2, §15)', () => {
    const pickWith = (correct: number) => {
      const { a } = attemptAtRecall();
      const t = a.recallTags.filter((x) => x.is_target).slice(0, correct);
      const d = a.recallTags.filter((x) => !x.is_target).slice(0, 5 - correct);
      for (const x of [...t, ...d]) a.toggleRecallTag(x.learning_item_id);
      a.submitRecall();
      const es = a.drainEvents();
      a.continueAfterRecall();
      return { a, es };
    };
    expect(pickWith(4).a.phase).toBe('RESULT_SUCCESS');
    const fail = pickWith(3);
    expect(fail.a.phase).toBe('RESULT_RETRY');
    expect(fail.es.filter((e) => e.type === 'catch_attempt_failed')).toEqual([
      {
        type: 'catch_attempt_failed',
        at: expect.any(Number),
        outcome: 'recall_failed',
        failure_reason: 'recall_below_threshold',
      },
    ]);
    expect(fail.a.drainEvents().some((e) => e.type === 'next_game_unlocked')).toBe(false);
    expect(fail.a.result).toMatchObject({ status: 'retry', recall_correct: 3 });
  });

  it('стани тегів після перевірки: correct / wrong / missed / neutral; доступна назва містить стан', () => {
    const { a } = attemptAtRecall();
    const target = a.recallTags.filter((x) => x.is_target);
    const other = a.recallTags.filter((x) => !x.is_target);
    for (const x of [...target.slice(0, 4), other[0]!]) a.toggleRecallTag(x.learning_item_id);
    a.submitRecall();
    expect(a.recallResult(target[0]!.learning_item_id)).toBe('correct');
    expect(a.recallResult(other[0]!.learning_item_id)).toBe('wrong');
    expect(a.recallResult(target[4]!.learning_item_id)).toBe('missed');
    expect(a.recallResult(other[1]!.learning_item_id)).toBe('neutral');
    expect(recallTagAccessibleName(target[4]!, 'missed')).toBe(`${target[4]!.label} — пропущено`);
  });

  it('recall_submitted містить вибір, target і дистрактори з sense_id (§15)', () => {
    const { a } = attemptAtRecall();
    for (const t of a.recallTags.filter((x) => x.is_target)) a.toggleRecallTag(t.learning_item_id);
    a.submitRecall();
    const sub = a.drainEvents().find((e) => e.type === 'recall_submitted');
    expect(sub).toMatchObject({
      target_learning_item_ids: ['li-01', 'li-02', 'li-03', 'li-04', 'li-05'],
      target_sense_ids: ['s-1', 's-2', 's-3', 's-4', 's-5'],
      distractor_learning_item_ids: recallPool.map((d) => d.learning_item_id),
      selected_learning_item_ids: ['li-01', 'li-02', 'li-03', 'li-04', 'li-05'],
    });
  });

  it('вихід під час recall → ABANDONED; після результату вихід нічого не змінює', () => {
    const { a } = attemptAtRecall();
    a.abandon();
    expect(a.phase).toBe('ABANDONED');
    const b = attemptAtRecall().a;
    for (const t of b.recallTags.filter((x) => x.is_target)) b.toggleRecallTag(t.learning_item_id);
    b.submitRecall();
    b.continueAfterRecall();
    b.abandon();
    expect(b.phase).toBe('RESULT_SUCCESS');
  });
});
