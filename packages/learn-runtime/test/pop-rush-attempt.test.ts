/** GAME-02 Pop Rush: перебіг спроби (Pop Rush Spec v1.0 §4, §4.1, §12, §12.1, §13, §15). Синтетичні fixtures. */
import { describe, expect, it } from 'vitest';
import {
  POP_RUSH_PREVIEW_MS,
  POP_RUSH_TIMER,
  PopRushAttempt,
  createRngSeedHex,
  popAccuracy,
  POP_RUSH_ENDLESS,
  popRushEndlessSpeedFactor,
  type GameContentItem,
  type PopRushAttemptEvent,
} from '../src/index';

const item = (n: number, pic = true): GameContentItem => ({
  learning_item_id: `li-${String(n).padStart(2, '0')}`,
  sense_id: `s-${n}`,
  english_display_form: `word${n}`,
  ukrainian_display_form: `слово${n}`,
  accepted_forms: [],
  pictogram_id: pic ? `p-${n}` : null,
  audio_asset_id: null,
});
const items = [1, 2, 3, 4, 5].map((n) => item(n));
const base = Array.from({ length: 6 }, (_, i) => item(20 + i));
const expanded = Array.from({ length: 6 }, (_, i) => item(40 + i));
const recall = Array.from({ length: 9 }, (_, i) => item(60 + i));

let c = 0;
const seed = () =>
  createRngSeedHex((b) => {
    c++;
    for (let i = 0; i < b.length; i++) b[i] = (c * 40503 + i * 17) & 0xff;
  });

/** Енергія без межі — щоб дійти до recall без натискань (перевірки кола, не балансу). */
const ENDLESS = { ...POP_RUSH_TIMER, energyStartMs: 1e9, energyCapMs: 1e9 };
const SLOT = POP_RUSH_TIMER.surviveMs + POP_RUSH_PREVIEW_MS;

const make = (s = seed(), timer = ENDLESS) =>
  new PopRushAttempt({
    attempt_id: 'a-1',
    attempt_index: 1,
    rng_seed: s,
    items,
    baseDistractors: base,
    expandedDistractors: expanded,
    measurePlaqueText: (t) => t.length * 14,
    recallDistractorCandidates: recall,
    recallRandomInt: (n) => (n > 1 ? 1 : 0),
    timer,
  });

/** Кадри по 16 мс від raf=1000 (перший кадр задає baseline). */
function run(a: PopRushAttempt, ms: number, from = 1000, onFrame?: (a: PopRushAttempt) => void) {
  const out: PopRushAttemptEvent[] = [];
  for (let t = from; t <= from + ms; t += 16) {
    onFrame?.(a);
    out.push(...a.frame(t));
  }
  return out;
}

describe('PopRushAttempt', () => {
  it('стартує з preview 1000 мс; countdown і spawn під час preview не йдуть (§4.1)', () => {
    const a = make();
    const ev = run(a, 900);
    expect(a.phase).toBe('TARGET_PREVIEW');
    expect(ev.some((e) => e.type === 'object_spawned')).toBe(false);
    expect(ev[0]).toMatchObject({ type: 'pop_attempt_started', target_plan: a.plan.sessions });
    run(a, 200, 1916);
    expect(a.phase).toBe('ACTIVE_TARGET');
    expect(a.engine!.startMs).toBe(POP_RUSH_PREVIEW_MS);
  });

  it('10 слів по surviveMs (енергії вистачає) → RECALL_SELECT із 12 тегами; прогрес 10/10 (§3, §12)', () => {
    const a = make();
    const ev = run(a, 10 * SLOT + 500);
    expect(a.phase).toBe('RECALL_SELECT');
    expect(a.completedSessions).toBe(10);
    const ends = ev.filter((e) => e.type === 'target_session_completed');
    expect(ends).toHaveLength(10);
    const previews = ev.filter((e) => e.type === 'pop_target_preview_started');
    expect(
      previews.map((p) => (p as { target_session_index: number }).target_session_index),
    ).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    // Слово k починається через preview після кінця попереднього: кінець k-го = k × (preview + surviveMs).
    ends.forEach((e, k) => expect(e.at).toBe((k + 1) * SLOT));
    expect(a.recallTags).toHaveLength(12);
  });

  it('пауза заморожує таймер і не скидає об’єкти; відновлення лише явне (§13)', () => {
    const a = make();
    run(a, 3000);
    const remaining = a.engine!.surviveRemainingMs;
    const objects = a.engine!.activeObjects.length;
    a.onHidden();
    run(a, 5000, 4100);
    expect(a.suspension).toBe('PAUSED');
    expect(a.engine!.surviveRemainingMs).toBe(remaining);
    expect(a.engine!.activeObjects.length).toBe(objects);
    expect(a.resume()).toBe(true);
    run(a, 100, 9200);
    expect(a.engine!.surviveRemainingMs).toBeLessThan(remaining);
  });

  it('VIEWPORT_BLOCKED сильніший за паузу; після придатного viewport — PAUSED до resume', () => {
    const a = make();
    run(a, 1500);
    a.setViewportEligible(false);
    a.pause();
    expect(a.suspension).toBe('VIEWPORT_BLOCKED');
    expect(a.resume()).toBe(false);
    a.setViewportEligible(true);
    expect(a.suspension).toBe('PAUSED');
    expect(a.resume()).toBe(true);
  });

  it('correct tap рахується; pop_accuracy без expired (§5, §15.1)', () => {
    const a = make();
    let tapped = 0;
    run(a, 6000, 1000, (x) => {
      const o = x.engine?.activeObjects.find((o) => o.kind === 'correct');
      if (o && tapped < 3 && x.activeTimeMs - o.spawnTimeMs > 300) {
        x.tap(o.object_id);
        tapped++;
      }
    });
    const taps = a.engine!.stats;
    expect(taps.correct_taps).toBe(3);
    expect(popAccuracy(3, 1)).toBe(75);
    expect(popAccuracy(0, 0)).toBeNull();
  });

  it('recall: рівно 5, ≥ 4/5 → RESULT_SUCCESS і next_game_unlocked; ≤ 3/5 → RESULT_FAILED recall_failed (§12.1)', () => {
    for (const good of [5, 4, 3]) {
      const a = make();
      run(a, 10 * SLOT + 200);
      const targets = a.recallTags.filter((t) => t.is_target).slice(0, good);
      const wrong = a.recallTags.filter((t) => !t.is_target).slice(0, 5 - good);
      for (const t of [...targets, ...wrong]) a.toggleRecallTag(t.learning_item_id);
      expect(a.canSubmitRecall).toBe(true);
      expect(
        a.toggleRecallTag(
          a.recallTags.find((t) => !a.selectedRecallIds.has(t.learning_item_id))!.learning_item_id,
        ),
      ).toBe(false);
      a.submitRecall();
      expect(a.phase).toBe('RECALL_CHECKED');
      a.continueAfterRecall();
      const ev = a.drainEvents();
      if (good >= 4) {
        expect(a.phase).toBe('RESULT_SUCCESS');
        expect(ev.some((e) => e.type === 'next_game_unlocked')).toBe(true);
        expect(a.result).toMatchObject({
          status: 'success',
          completed_sessions: 10,
          recall_correct: good,
        });
      } else {
        expect(a.phase).toBe('RESULT_FAILED');
        expect(a.result).toMatchObject({ status: 'failed', failure_reason: 'recall_failed' });
      }
    }
  });

  it('навмисний вихід до 10/10 → RESULT_FAILED circle_incomplete; технічний → ABANDONED (§12.1)', () => {
    const a = make();
    run(a, 3000);
    a.exitEarly();
    expect(a.phase).toBe('RESULT_FAILED');
    expect(a.result?.failure_reason).toBe('circle_incomplete');
    const b = make();
    run(b, 3000);
    b.abandon('reload_recovery');
    expect(b.phase).toBe('ABANDONED');
    expect(b.drainEvents().at(-1)).toMatchObject({
      type: 'pop_attempt_abandoned',
      failure_reason: 'reload_recovery',
    });
  });

  it('детермінований: той самий seed → той самий план і ті самі spawn', () => {
    const s = seed();
    const spawns = (a: PopRushAttempt) =>
      run(a, 25_000)
        .filter((e) => e.type === 'object_spawned')
        .map((e) => JSON.stringify(e));
    expect(spawns(make(s))).toEqual(spawns(make(s)));
  });

  it('без 7 валідних recall-дистракторів attempt не створюється (fail-fast)', () => {
    expect(
      () =>
        new PopRushAttempt({
          attempt_id: 'x',
          attempt_index: 1,
          rng_seed: seed(),
          items,
          baseDistractors: base,
          expandedDistractors: expanded,
          measurePlaqueText: (t) => t.length * 14,
          recallDistractorCandidates: recall.slice(0, 3),
          recallRandomInt: () => 0,
        }),
    ).toThrow(/LEARN_GAME_INPUT_NOT_READY/);
  });
});

describe('безкінечна гра (D-49, D-50: 5 життів, 3 влучання на слово)', () => {
  const second = [6, 7, 8, 9, 10].map((n) => item(n));
  const endless = () =>
    new PopRushAttempt({
      attempt_id: 'a-endless',
      attempt_index: 1,
      rng_seed: '0123456789abcdef',
      items,
      baseDistractors: base,
      expandedDistractors: expanded,
      measurePlaqueText: (t) => t.length * 14,
      recallDistractorCandidates: [],
      recallRandomInt: (n) => (n > 1 ? 1 : 0),
      endless: { nextItems: (cycle) => (cycle % 2 === 1 ? second : items) },
    });
  const tapKind = (kind: 'correct' | 'wrong') => (a: PopRushAttempt) => {
    const o = a.engine?.activeObjects.find((x) => x.kind === kind);
    if (o) a.tap(o.object_id);
  };

  it('3 правильні натискання — наступне слово; кожні 10 — нова п\u2019ятірка; без recall і без таймера', () => {
    const a = endless();
    const ev = run(a, 400_000, 1000, (x) => {
      if (x.completedSessions < 25) tapKind('correct')(x);
    });
    expect(a.phase).toBe('ACTIVE_TARGET');
    expect(a.completedSessions).toBe(25);
    expect(a.correctChoices).toBe(25 * POP_RUSH_ENDLESS.hitsPerWord);
    expect(a.lives).toBe(POP_RUSH_ENDLESS.lives);
    const previews = ev.filter((e) => e.type === 'pop_target_preview_started') as {
      learning_item_id: string;
    }[];
    const ids = (from: number, to: number) =>
      new Set(previews.slice(from, to).map((p) => p.learning_item_id));
    expect(ids(0, 10)).toEqual(new Set(items.map((i) => i.learning_item_id)));
    expect(ids(10, 20)).toEqual(new Set(second.map((i) => i.learning_item_id)));
    expect(ev.filter((e) => e.type === 'target_session_completed')).toHaveLength(25);
    expect(popRushEndlessSpeedFactor(5)).toBeCloseTo(1.1);
    expect(popRushEndlessSpeedFactor(500)).toBe(1.7);
  });

  it('пропущені бульбашки не забирають життя: без натискань гра не закінчується', () => {
    const a = endless();
    run(a, 120_000);
    expect(a.phase).toBe('ACTIVE_TARGET');
    expect(a.lives).toBe(5);
  });

  it('кожне неправильне натискання −1 життя; 5 помилок — кінець гри (lives_depleted)', () => {
    const a = endless();
    const ev = run(a, 120_000, 1000, tapKind('wrong'));
    expect(ev.filter((e) => e.type === 'pop_life_lost')).toHaveLength(5);
    expect(a.phase).toBe('RESULT_FAILED');
    expect(a.result?.failure_reason).toBe('lives_depleted');
  });
});
