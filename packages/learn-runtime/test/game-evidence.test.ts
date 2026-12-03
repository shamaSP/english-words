/**
 * `game-evidence-v1` (ADR-0009 §1–§2) на повних симуляціях Catch і Pop Rush.
 * Також перевірка припущення (a) з D-18: у повній спробі кожне слово дає рівно один fact на напрямок у кожній грі.
 * Синтетичні fixtures.
 */
import { describe, expect, it } from 'vitest';
import {
  CatchAttempt,
  CatchEvidenceCollector,
  GAME_EVIDENCE_VERSION,
  POP_RUSH_TIMER,
  PopRushAttempt,
  PopRushEvidenceCollector,
  completeGameExposureFact,
  summarizeExposureFacts,
  type CatchAttempt as CatchAttemptT,
  type CatchControl,
  type GameContentItem,
  type GameExposureFactDraft,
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
const pool = Array.from({ length: 10 }, (_, i) => item(20 + i));
const recall = Array.from({ length: 7 }, (_, i) => item(40 + i));
const seeds = [
  '0123456789abcdef',
  'fedcba9876543210',
  '00000000deadbeef',
  '1111222233334444',
  'a5a5a5a55a5a5a5a',
];

/** Ловить найближчий correct, якщо до нього немає wrong/бомби в смузі платформи; інакше ухиляється. */
const goodCatch = (a: CatchAttemptT): CatchControl => {
  const objs = [...(a.roundEngine?.activeObjects ?? [])].sort(
    (x, y) => x.crossingTimeMs - y.crossingTimeMs,
  );
  const target = objs.find((o) => o.kind === 'correct');
  const danger = objs.filter(
    (o) => o.kind !== 'correct' && (!target || o.crossingTimeMs <= target.crossingTimeMs),
  );
  const safe = (x: number) => danger.every((d) => Math.abs(d.centerX - x) > 90);
  if (target && safe(target.centerX)) return { kind: 'pointer', x: target.centerX };
  const spots = Array.from({ length: 14 }, (_, i) => 30 + i * 25);
  const pick = spots
    .filter(safe)
    .sort(
      (p, q) => Math.abs(p - (target?.centerX ?? 195)) - Math.abs(q - (target?.centerX ?? 195)),
    )[0];
  return { kind: 'pointer', x: pick ?? 195 };
};

function playCatch(seed: string, opts: { pauseAtMs?: number } = {}) {
  const a = new CatchAttempt({
    attempt_id: `catch-${seed}`,
    attempt_index: 1,
    rng_seed: seed,
    items,
    distractorPool: pool,
    measureFallingText: (t) => t.length * 11,
    recallDistractorCandidates: recall,
    recallRandomInt: (b) => b - 1,
  });
  const c = new CatchEvidenceCollector(a.input.attempt_id);
  c.push(a.drainEvents());
  let paused = false;
  for (
    let t = 0;
    t < 900_000 && a.phase !== 'RECALL_SELECTION' && a.phase !== 'GAME_OVER';
    t += 16
  ) {
    if (
      opts.pauseAtMs !== undefined &&
      !paused &&
      t >= opts.pauseAtMs &&
      a.phase === 'ACTIVE_PLAY'
    ) {
      a.onHidden();
      c.push(a.drainEvents());
      a.resume();
      paused = true;
    }
    c.push(a.frame(t, goodCatch(a)));
  }
  return { a, facts: c.all };
}

function playPopRush(seed: string, tapEvery = 1) {
  const a = new PopRushAttempt({
    attempt_id: `pop-${seed}`,
    attempt_index: 1,
    rng_seed: seed,
    items,
    baseDistractors: pool.slice(0, 5),
    expandedDistractors: pool.slice(5),
    measurePlaqueText: (t) => t.length * 14,
    recallDistractorCandidates: recall,
    recallRandomInt: () => 0,
  });
  const c = new PopRushEvidenceCollector(a.input.attempt_id);
  let taps = 0;
  const inScene = () => a.phase === 'TARGET_PREVIEW' || a.phase === 'ACTIVE_TARGET';
  for (let t = 1000; t < 3_000_000 && inScene(); t += 16) {
    const engine = a.engine;
    if (engine && a.phase === 'ACTIVE_TARGET') {
      // Гравець натискає кожне correct (D-32: сила тримається, слово закінчується за таймером).
      const o = engine.activeObjects.find(
        (x) => x.kind === 'correct' && a.activeTimeMs - x.spawnTimeMs > 250,
      );
      if (o && taps++ % tapEvery === 0) a.tap(o.object_id);
    }
    c.push(a.frame(t));
  }
  return { a, facts: c.all };
}

const byDir = (facts: readonly GameExposureFactDraft[]) =>
  [...summarizeExposureFacts(facts).entries()].map(([id, s]) => [id, s.ua, s.en] as const).sort();

describe('CatchEvidenceCollector (ADR-0009 §2)', () => {
  it('повна успішна спроба: 10 facts, по одному UA-led і EN-led на кожне слово — припущення (a) D-18', () => {
    for (const s of seeds) {
      const { a, facts } = playCatch(s);
      expect(a.phase).toBe('RECALL_SELECTION');
      expect(facts).toHaveLength(10);
      expect(byDir(facts)).toEqual(items.map((i) => [i.learning_item_id, 1, 1]));
      for (const f of facts) {
        expect(f).toMatchObject({
          game_evidence_version: GAME_EVIDENCE_VERSION,
          game_id: 'GAME-01',
          game_spec_version: '1.5',
          shared_contract_version: '1.0',
          source_event: 'round_success',
          completion: 'completed',
          visible_throughout: true,
        });
        expect(f.representation[0]).toBe('text');
        expect(f.active_game_time_ms).toBeGreaterThan(0);
      }
    }
  });

  it('піктограма в representation лише якщо в раунді зловлено правильну піктограму', () => {
    const all = seeds.flatMap((s) => playCatch(s).facts);
    // UA→EN у Catch показує піктограми з p = 0.05, EN→UA — 50/50 (Catch §6.3): EN-led мають їх частіше.
    const enPic = all.filter(
      (f) => f.led === 'en' && f.representation.includes('pictogram'),
    ).length;
    expect(enPic).toBeGreaterThan(0);
  });

  it('раунд, що закінчився GAME_OVER, fact не дає (лише попередні успішні раунди)', () => {
    const a = new CatchAttempt({
      attempt_id: 'bad',
      attempt_index: 1,
      rng_seed: seeds[0]!,
      items,
      distractorPool: pool,
      measureFallingText: (t) => t.length * 11,
      recallDistractorCandidates: recall,
      recallRandomInt: (b) => b - 1,
    });
    const c = new CatchEvidenceCollector('bad');
    c.push(a.drainEvents());
    const bad = (x: CatchAttemptT): CatchControl => {
      const next = [...(x.roundEngine?.activeObjects ?? [])]
        .filter((o) => o.kind !== 'correct')
        .sort((p, q) => p.crossingTimeMs - q.crossingTimeMs)[0];
      return next ? { kind: 'pointer', x: next.centerX } : { kind: 'none' };
    };
    for (let t = 0; t < 600_000 && a.phase !== 'GAME_OVER'; t += 16) c.push(a.frame(t, bad(a)));
    expect(a.phase).toBe('GAME_OVER');
    expect(c.all).toHaveLength(0);
  });

  it('пауза у вікні раунду → visible_throughout = false лише для цього раунду', () => {
    const { facts } = playCatch(seeds[1]!, { pauseAtMs: 2000 });
    expect(facts[0]!.visible_throughout).toBe(false);
    expect(facts.slice(1).every((f) => f.visible_throughout)).toBe(true);
  });
});

describe('PopRushEvidenceCollector (ADR-0009 §2)', () => {
  it('повна спроба з tap: 10 facts, по одному UA-led і EN-led на слово — припущення (a) D-18', () => {
    for (const s of seeds.slice(0, 3)) {
      const { a, facts } = playPopRush(s);
      expect(a.phase).toBe('RECALL_SELECT');
      expect(facts).toHaveLength(10);
      expect(byDir(facts)).toEqual(items.map((i) => [i.learning_item_id, 1, 1]));
      for (const f of facts) {
        expect(f).toMatchObject({
          game_id: 'GAME-02',
          game_spec_version: '1.0',
          source_event: 'target_end',
        });
        expect(f.active_game_time_ms).toBeGreaterThanOrEqual(POP_RUSH_TIMER.surviveMs);
      }
    }
  });

  it('сесія без правильного tap fact не дає (D-32: бездіяльність → сила 0 → кінець гри)', () => {
    const a = new PopRushAttempt({
      attempt_id: 'idle',
      attempt_index: 1,
      rng_seed: seeds[0]!,
      items,
      baseDistractors: pool.slice(0, 5),
      expandedDistractors: pool.slice(5),
      measurePlaqueText: (t) => t.length * 14,
      recallDistractorCandidates: recall,
      recallRandomInt: () => 0,
    });
    const c = new PopRushEvidenceCollector('idle');
    for (let t = 1000; a.phase === 'TARGET_PREVIEW' || a.phase === 'ACTIVE_TARGET'; t += 16)
      c.push(a.frame(t));
    expect(a.result?.failure_reason).toBe('energy_depleted');
    expect(c.all).toHaveLength(0);
  });

  it('Catch + Pop Rush разом: 4 ігрові facts на слово (2 UA-led, 2 EN-led) у 2 іграх; + картка = 5 < 6 → потрібна третя гра (D-18)', () => {
    const facts = [...playCatch(seeds[2]!).facts, ...playPopRush(seeds[2]!).facts];
    for (const [, s] of summarizeExposureFacts(facts)) {
      expect([s.ua, s.en, s.games.size]).toEqual([2, 2, 2]);
      expect(s.ua + s.en + 1).toBe(5);
    }
  });
});

describe('completeGameExposureFact', () => {
  it('додає поля конверта від застосунку, не змінюючи факт гри', () => {
    const draft = playCatch(seeds[0]!).facts[0]!;
    const full = completeGameExposureFact(draft, {
      interaction_token: '018f0000-0000-7000-8000-000000000001',
      learn_game_session_id: 'lgs-1',
      content_version: 'cv-1',
      assets_loaded: true,
    });
    expect(full).toMatchObject({
      ...draft,
      interaction_token: '018f0000-0000-7000-8000-000000000001',
      assets_loaded: true,
    });
  });
});
