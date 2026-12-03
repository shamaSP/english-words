/**
 * GAME-02 Pop Rush — баланс v2 (D-32 / ERRATA E-16): симуляція ботів різного рівня на справжньому `PopRushAttempt`.
 * Детерміновано: фіксовані seed і LCG бота. Синтетичні fixtures.
 */
import { describe, expect, it } from 'vitest';
import {
  POP_RUSH_PREVIEW_MS,
  POP_RUSH_TIMER,
  POP_RUSH_TARGET_SESSIONS,
  PopRushAttempt,
  createRngSeedHex,
  type GameContentItem,
} from '../src/index';

const item = (n: number): GameContentItem => ({
  learning_item_id: `li-${String(n).padStart(2, '0')}`,
  sense_id: `s-${n}`,
  english_display_form: `word${n}`,
  ukrainian_display_form: `слово${n}`,
  accepted_forms: [],
  pictogram_id: `p-${n}`,
  audio_asset_id: null,
});
const items = [1, 2, 3, 4, 5].map(item);
const base = Array.from({ length: 6 }, (_, i) => item(20 + i));
const expanded = Array.from({ length: 6 }, (_, i) => item(40 + i));
const recall = Array.from({ length: 9 }, (_, i) => item(60 + i));

const seedFor = (k: number) =>
  createRngSeedHex((b) => {
    for (let i = 0; i < b.length; i++) b[i] = (k * 40503 + i * 17 + k * k) & 0xff;
  });
const lcg = (s: number) => () => {
  s = (s * 1103515245 + 12345) >>> 0;
  return s / 2 ** 32;
};

/** hit — імовірність натиснути правильне; mistake — неправильне; реакція r0…r1 мс від появи. */
interface Bot {
  readonly hit: number;
  readonly mistake: number;
  readonly r0: number;
  readonly r1: number;
}

function play(bot: Bot, k: number) {
  const a = new PopRushAttempt({
    attempt_id: `a-${k}`,
    attempt_index: 1,
    rng_seed: seedFor(k),
    items,
    baseDistractors: base,
    expandedDistractors: expanded,
    measurePlaqueText: (t) => t.length * 14,
    recallDistractorCandidates: recall,
    recallRandomInt: (n) => (n > 1 ? 1 : 0),
  });
  const rnd = lcg(k * 7919 + 13);
  const plan = new Map<string, number | null>();
  for (let t = 1000; t < 400_000; t += 16) {
    for (const o of a.engine?.activeObjects ?? []) {
      if (!plan.has(o.object_id)) {
        const p = o.kind === 'correct' ? bot.hit : bot.mistake;
        plan.set(
          o.object_id,
          rnd() < p ? o.spawnTimeMs + bot.r0 + rnd() * (bot.r1 - bot.r0) : null,
        );
      }
      const at = plan.get(o.object_id);
      if (at != null && a.activeTimeMs >= at) {
        a.tap(o.object_id);
        plan.set(o.object_id, null);
      }
    }
    a.frame(t);
    if (a.phase !== 'TARGET_PREVIEW' && a.phase !== 'ACTIVE_TARGET') break;
  }
  return { a, won: a.phase === 'RECALL_SELECT' };
}

function winRate(bot: Bot, n = 30) {
  let w = 0;
  for (let k = 0; k < n; k++) if (play(bot, k).won) w++;
  return w / n;
}

describe('Pop Rush баланс v2 (D-32)', () => {
  it('уважна дитина майже завжди проходить; середня — здебільшого', () => {
    expect(winRate({ hit: 0.85, mistake: 0.05, r0: 600, r1: 1300 })).toBeGreaterThanOrEqual(0.95);
    expect(winRate({ hit: 0.7, mistake: 0.1, r0: 700, r1: 1500 })).toBeGreaterThanOrEqual(0.8);
  });

  it('«тисну все підряд» і «вгадую навмання» програють', () => {
    expect(winRate({ hit: 1, mistake: 1, r0: 300, r1: 700 })).toBe(0);
    expect(winRate({ hit: 0.5, mistake: 0.5, r0: 600, r1: 1200 })).toBe(0);
  });

  it('бездіяльність: енергія 0 на другому слові → RESULT_FAILED energy_depleted без recall', () => {
    const { a } = play({ hit: 0, mistake: 0, r0: 0, r1: 0 }, 1);
    expect(a.phase).toBe('RESULT_FAILED');
    expect(a.result).toMatchObject({ failure_reason: 'energy_depleted', completed_sessions: 1 });
    expect(a.recallTags).toHaveLength(0);
    // Енергія 10 s: 8 s першого слова + 2 s другого (preview не витрачає).
    expect(a.activeTimeMs).toBe(2 * POP_RUSH_PREVIEW_MS + POP_RUSH_TIMER.energyStartMs);
  });

  it('повна переможна спроба коротша за 10 × (слово + preview) + запас', () => {
    const { a, won } = play({ hit: 0.85, mistake: 0.05, r0: 600, r1: 1300 }, 3);
    expect(won).toBe(true);
    expect(a.completedSessions).toBe(POP_RUSH_TARGET_SESSIONS);
    expect(a.activeTimeMs).toBe(
      POP_RUSH_TARGET_SESSIONS * (POP_RUSH_TIMER.surviveMs + POP_RUSH_PREVIEW_MS),
    );
  });
});
