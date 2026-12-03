/**
 * Вхідний контроль — ТЗ v1.2 §10.2–10.3 з ERRATA E-15 (D-02: алгоритм прототипу v4), ADR-0010.
 * Пул — реальний словник Stage 1 (185 слів), щоб довести покриття пулу (ТЗ §30, рядок «Assessment pool»).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ASSESSMENT_V4_1,
  type AssessmentPoolItem,
  type AssessmentState,
  agePriorFor,
  answerAssessment,
  assessmentColumns,
  assessmentDifficulty,
  assessmentResult,
  assessmentTextKey,
  assessmentU01,
  bandOf,
  startAssessment,
} from '../src';

interface Enriched {
  candidate_key: string;
  difficulty_level: number;
  external_cefr: string | null;
  semantic_group: string | null;
  pos: string;
}
const items = JSON.parse(
  readFileSync(
    join(__dirname, '../../../content/enrichment/stage1/batch-001.enriched.json'),
    'utf8',
  ),
) as Enriched[];
const POOL: AssessmentPoolItem[] = items.map((i) => ({
  learningItemId: i.candidate_key,
  difficulty: assessmentDifficulty(i.difficulty_level, i.external_cefr),
  semanticGroup: i.semantic_group,
  pos: i.pos,
}));
const byId = new Map(POOL.map((p) => [p.learningItemId, p]));

const start = (
  seed = 'a1b2c3d4e5f60718',
  birthYear: number | null = 2016,
  mode = 'independent_reader' as const,
) => startAssessment({ seed, literacyMode: mode, birthYear, currentYear: 2026 }, POOL);

const wrongOf = (s: AssessmentState) =>
  s.current!.optionIds.find((id) => id !== s.current!.learningItemId)!;

/** Симульований учень: знає всі слова з difficulty ≤ level. */
function run(s0: AssessmentState, knows: (d: number) => boolean): AssessmentState {
  let s = s0;
  for (let guard = 0; guard < 100 && !s.stop; guard++) {
    const q = s.current!;
    const pick = knows(byId.get(q.learningItemId)!.difficulty) ? q.learningItemId : wrongOf(s);
    const r = answerAssessment(s, POOL, { kind: 'select', learningItemId: pick });
    if (!r.ok) throw new Error(r.error);
    s = r.state;
  }
  return s;
}

describe('assessment difficulty (D-31)', () => {
  it('maps level + CEFR into the prototype band of the same level', () => {
    for (const it of POOL) {
      const lvl = items.find((i) => i.candidate_key === it.learningItemId)!.difficulty_level;
      expect(bandOf(it.difficulty)).toBe(lvl);
    }
    expect(assessmentDifficulty(1, 'A1')).toBe(1.1);
    expect(assessmentDifficulty(4, 'B2')).toBe(3.9);
    expect(() => assessmentDifficulty(5, 'A1')).toThrow();
  });
});

describe('age prior (prototype agePriorFor)', () => {
  it('uses birth year and server year; unknown → default', () => {
    expect(agePriorFor(2020, 2026)).toBe(1.15);
    expect(agePriorFor(2017, 2026)).toBe(1.35);
    expect(agePriorFor(2014, 2026)).toBe(1.65);
    expect(agePriorFor(2011, 2026)).toBe(1.9);
    expect(agePriorFor(1990, 2026)).toBe(2.1);
    expect(agePriorFor(null, 2026)).toBe(ASSESSMENT_V4_1.defaultPrior);
  });
});

describe('determinism (ТЗ §20.9: randomness only from persisted seed)', () => {
  it('same seed → same sequence; different seed → different', () => {
    const a = run(start('0011223344556677'), (d) => d < 2);
    const b = run(start('0011223344556677'), (d) => d < 2);
    const c = run(start('8899aabbccddeeff'), (d) => d < 2);
    expect(a).toEqual(b);
    expect(a.history.map((h) => h.learningItemId)).not.toEqual(
      c.history.map((h) => h.learningItemId),
    );
    expect(assessmentU01('x', 1, 'y')).toBeGreaterThanOrEqual(0);
    expect(assessmentU01('x', 1, 'y')).toBeLessThan(1);
  });
});

describe('question shape', () => {
  it('4 options, correct among them, distinct, no repeats in a session', () => {
    const s = run(start(), (d) => d < 4.5);
    const seen = new Set<string>();
    for (const h of s.history) {
      expect(seen.has(h.learningItemId)).toBe(false);
      seen.add(h.learningItemId);
    }
    const q = start().current!;
    expect(q.optionIds).toHaveLength(4);
    expect(new Set(q.optionIds).size).toBe(4);
    expect(q.optionIds).toContain(q.learningItemId);
    const group = byId.get(q.learningItemId)!.semanticGroup;
    for (const id of q.optionIds)
      if (id !== q.learningItemId) expect(byId.get(id)!.semanticGroup).not.toBe(group);
  });

  it('EX-01/EX-02 never more than 2 of the same type in a row (ТЗ §10.2 п. 3)', () => {
    for (const seed of ['01', '02', '03', '04', '05']) {
      const t = run(start(seed), (d) => d < 4.5).history.map((h) => h.exerciseType);
      for (let i = 2; i < t.length; i++) expect(t[i] === t[i - 1] && t[i] === t[i - 2]).toBe(false);
      expect(new Set(t)).toEqual(new Set(['EX-01', 'EX-02']));
    }
  });

  it('pre_reader gets the oral/visual variant only (ТЗ §9.11, TV-14)', () => {
    const t = run(start('09', 2020, 'pre_reader' as never), (d) => d < 2).history.map(
      (h) => h.exerciseType,
    );
    expect(new Set(t)).toEqual(new Set(['AUDIO-IMAGE']));
  });

  it('adjacent questions come from different semantic groups (EC-ASMT-018)', () => {
    const h = run(start(), (d) => d < 4.5).history;
    for (let i = 1; i < h.length; i++) {
      expect(byId.get(h[i]!.learningItemId)!.semanticGroup).not.toBe(
        byId.get(h[i - 1]!.learningItemId)!.semanticGroup,
      );
    }
  });
});

describe('stop rules (ТЗ §10.2 п. 5–6, prototype v4)', () => {
  it('3 errors → stop; only factually correct items are committed (TV-10 as amended by E-15)', () => {
    const s = run(start(), (d) => d < 1.5);
    expect(s.stop).toBe('max_errors');
    expect(s.wrong).toBe(3);
    const r = assessmentResult(s);
    expect(r.committedItemIds).toEqual(
      s.history.filter((h) => h.correct).map((h) => h.learningItemId),
    );
    expect(r.committedItemIds.length).toBe(s.correct);
    expect(assessmentColumns(s)).toMatchObject({
      totalErrors: 3,
      confirmedDifficulty: r.placementDifficulty,
    });
  });

  it('never more than 30 questions (hard cap)', () => {
    for (const seed of ['aa', 'bb', 'cc', 'dd']) {
      const s = run(start(seed, 1990), (d) => d < 4.5);
      expect(s.shown).toBeLessThanOrEqual(ASSESSMENT_V4_1.hardCap);
      expect(['hard_cap', 'upper_bound']).toContain(s.stop);
      expect(s.history).toHaveLength(s.shown);
    }
  });

  it('a beginner who knows nothing stops after 3 questions with placement 1', () => {
    const s = run(start(), () => false);
    expect(s.shown).toBe(3);
    expect(assessmentResult(s)).toMatchObject({ placementDifficulty: 1, committedItemIds: [] });
  });

  it('warm-up: the first 18 correct answers stay easy (≤ warm-up ceiling)', () => {
    const s = run(start('ee', 2018), (d) => d < 4.5);
    const warm = s.history.filter((h) => h.phase === 'warm_up');
    expect(warm.length).toBe(ASSESSMENT_V4_1.warmupCorrectTarget);
    for (const h of warm) expect(h.difficulty).toBeLessThanOrEqual(1.85);
  });

  it('stronger learner gets a higher placement than a weaker one', () => {
    const weak = assessmentResult(run(start('f1', 2010), (d) => d < 1.5));
    const strong = assessmentResult(run(start('f1', 2010), (d) => d < 4.5));
    expect(strong.placementDifficulty).toBeGreaterThan(weak.placementDifficulty);
    expect(strong.committedItemIds.length).toBeGreaterThan(weak.committedItemIds.length);
  });

  it('rejects answers that are not among the options and answers after stop', () => {
    const s = start();
    expect(answerAssessment(s, POOL, { kind: 'select', learningItemId: 'nope' })).toEqual({
      ok: false,
      error: 'invalid_option',
    });
    const done = run(s, () => false);
    expect(answerAssessment(done, POOL, { kind: 'timeout' })).toEqual({
      ok: false,
      error: 'not_active',
    });
  });

  it('timeout counts as an error (ТЗ §9.11)', () => {
    const r = answerAssessment(start(), POOL, { kind: 'timeout' });
    expect(r.ok && r.state.wrong).toBe(1);
    expect(r.ok && r.state.history[0]!.timeout).toBe(true);
  });

  it('pool exhaustion stops instead of repeating', () => {
    const tiny = POOL.slice(0, 4);
    let s = startAssessment(
      { seed: '1', literacyMode: 'independent_reader', birthYear: 2015, currentYear: 2026 },
      tiny,
    );
    while (!s.stop) {
      const r = answerAssessment(s, tiny, {
        kind: 'select',
        learningItemId: s.current!.learningItemId,
      });
      if (!r.ok) throw new Error(r.error);
      s = r.state;
    }
    expect(s.stop).toBe('pool_exhausted');
    expect(s.shown).toBe(4);
  });
});

describe('v4.2: no two correct options', () => {
  it('a distractor never repeats the translation or the English form of the target', () => {
    const mk = (id: string, en: string, ua: string, g: string): AssessmentPoolItem => ({
      learningItemId: id,
      difficulty: 1.1,
      semanticGroup: g,
      pos: 'adjective',
      englishKey: en,
      ukrainianKey: ua,
    });
    const pool = [
      mk('a', 'kind', 'добрий', 'g1'),
      mk('b', 'good', 'добрий', 'g2'),
      mk('c', 'kind', 'вид', 'g3'),
      mk('d', 'big', 'великий', 'g4'),
      mk('e', 'small', 'малий', 'g5'),
      mk('f', 'red', 'червоний', 'g6'),
      mk('g', 'old', 'старий', 'g7'),
      mk('h', 'aged', 'старий', 'g8'),
      mk('i', 'elderly', 'старий', 'g9'),
    ];
    for (const seed of ['1', '2', '3', '4', '5', '6', '7', '8']) {
      let s = startAssessment(
        { seed, literacyMode: 'independent_reader', birthYear: 2015, currentYear: 2026 },
        pool,
      );
      while (!s.stop) {
        const q = s.current!;
        const t = pool.find((x) => x.learningItemId === q.learningItemId)!;
        for (const id of q.optionIds) {
          if (id === t.learningItemId) continue;
          const o = pool.find((x) => x.learningItemId === id)!;
          expect(o.ukrainianKey).not.toBe(t.ukrainianKey);
          expect(o.englishKey).not.toBe(t.englishKey);
        }
        const opts = q.optionIds.map((id) => pool.find((x) => x.learningItemId === id)!);
        expect(new Set(opts.map((o) => o.ukrainianKey)).size).toBe(opts.length);
        expect(new Set(opts.map((o) => o.englishKey)).size).toBe(opts.length);
        const r = answerAssessment(s, pool, { kind: 'select', learningItemId: q.learningItemId });
        if (!r.ok) throw new Error(r.error);
        s = r.state;
      }
    }
  });
  it('text key ignores the stress mark and case', () => {
    expect(assessmentTextKey('Вели́кий ')).toBe('великий');
    expect(assessmentTextKey('їжа')).toBe('їжа');
  });
});
