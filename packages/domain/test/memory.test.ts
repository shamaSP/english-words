/**
 * FSRS / MemoryState — ТЗ v1.2 §9.9, §20.12, §20.21; TV-17; conformance fixture (§20.25).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  FSRS6_BASELINE,
  type MemoryState,
  type SchedulerConfig,
  type SchedulerGrade,
  SchedulerVersionMismatchError,
  initMemoryState,
  migrateMemoryState,
  reviewMemory,
  selectScheduler,
} from '../src';

const H = 60 * 60 * 1000;
const D = 24 * H;
const T0 = Date.UTC(2026, 10, 4, 9, 0, 0);
const NEXT_DAY = Date.UTC(2026, 10, 4, 22, 0, 0); // 00:00 Europe/Kyiv наступного дня

describe('FSRS-6 baseline (ТЗ v1.2 §20.12, §20.14)', () => {
  it('pins the official 21-parameter vector and retention 0.90 without fuzz', () => {
    expect(FSRS6_BASELINE.w).toHaveLength(21);
    expect(FSRS6_BASELINE.w[0]).toBe(0.212);
    expect(FSRS6_BASELINE.w[20]).toBe(0.1542);
    expect(FSRS6_BASELINE.desiredRetention).toBe(0.9);
    expect(FSRS6_BASELINE.enableFuzz).toBe(false);
    expect(FSRS6_BASELINE.parameterSetVersion).toBe('fsrs6_default_2026_09');
  });

  it('refuses a scheduler whose package version does not match the installed one', () => {
    const wrong: SchedulerConfig = { ...FSRS6_BASELINE, packageVersion: '6.0.0' };
    expect(() => initMemoryState(T0, NEXT_DAY, wrong)).toThrow(/does not match pinned/);
  });
});

describe('MemoryState lifecycle', () => {
  it('first GREEN: FSRS Good, but due_at forced to next learning day (§9.9, EC-PRACT-001)', () => {
    const m = initMemoryState(T0, NEXT_DAY);
    expect(m.dueAt).toBe(NEXT_DAY);
    expect(m.fsrs.reps).toBe(1);
    expect(m.lastReviewAt).toBe(T0);
    expect(m.schedulerVersion).toBe(FSRS6_BASELINE.schedulerVersion);
  });

  it('Again shortens the interval compared with Good (§9.9)', () => {
    const m = reviewMemory(initMemoryState(T0, NEXT_DAY), 'good', NEXT_DAY + H, FSRS6_BASELINE);
    const later = m.dueAt + H;
    const good = reviewMemory(m, 'good', later, FSRS6_BASELINE);
    const again = reviewMemory(m, 'again', later, FSRS6_BASELINE);
    expect(again.dueAt).toBeLessThan(good.dueAt);
    expect(again.fsrs.lapses).toBe(m.fsrs.lapses + 1);
  });

  it('is deterministic: same inputs give the same state', () => {
    const a = reviewMemory(initMemoryState(T0, NEXT_DAY), 'hard', T0 + 2 * D, FSRS6_BASELINE);
    const b = reviewMemory(initMemoryState(T0, NEXT_DAY), 'hard', T0 + 2 * D, FSRS6_BASELINE);
    expect(a).toEqual(b);
  });
});

describe('TV-17: FSRS upgrade available but not activated', () => {
  const V2: SchedulerConfig = {
    ...FSRS6_BASELINE,
    schedulerVersion: 'fsrs_6+ts-fsrs@5.4.2#v2',
    parameterSetVersion: 'fsrs6_optimized_test',
    desiredRetention: 0.85,
  };
  const registry = [FSRS6_BASELINE, V2];

  it('keeps the pinned scheduler_version authoritative and due_at unchanged', () => {
    const state = initMemoryState(T0, NEXT_DAY);
    const frozen = structuredClone(state);
    const chosen = selectScheduler(state, registry, { activatedConfig: null });
    expect(chosen).toBe(FSRS6_BASELINE);
    expect(state).toEqual(frozen);
    expect(reviewMemory(state, 'good', NEXT_DAY + H, chosen).schedulerVersion).toBe(
      FSRS6_BASELINE.schedulerVersion,
    );
  });

  it('rejects reviewing a pinned state with another version without migration', () => {
    expect(() => reviewMemory(initMemoryState(T0, NEXT_DAY), 'good', NEXT_DAY + H, V2)).toThrow(
      SchedulerVersionMismatchError,
    );
  });

  it('after explicit activation the new version applies on the next review, not on deploy', () => {
    const state = initMemoryState(T0, NEXT_DAY);
    const chosen = selectScheduler(state, registry, { activatedConfig: V2 });
    const migrated = migrateMemoryState(state, chosen);
    expect(migrated.dueAt).toBe(state.dueAt);
    const reviewed = reviewMemory(migrated, 'good', NEXT_DAY + H, chosen);
    expect([reviewed.schedulerVersion, reviewed.parameterSetVersion]).toEqual([
      V2.schedulerVersion,
      V2.parameterSetVersion,
    ]);
  });
});

/**
 * Deterministic replay fixture: якщо пакет/параметри зміняться, CI впаде
 * (ТЗ v1.2 §20.12 «Conformance», §20.25 «FSRS conformance fixture»).
 * Оновлення фікстури — лише разом з новою scheduler_version: UPDATE_FSRS_FIXTURE=1 pnpm test.
 */
describe('FSRS conformance fixture', () => {
  const FIXTURE = fileURLToPath(new URL('./fixtures/fsrs-conformance.v1.json', import.meta.url));
  const scenarios: { name: string; reviews: [offsetMs: number, grade: SchedulerGrade][] }[] = [
    {
      name: 'steady good',
      reviews: [
        [1 * D, 'good'],
        [4 * D, 'good'],
        [15 * D, 'good'],
        [60 * D, 'good'],
      ],
    },
    {
      name: 'lapse and recover',
      reviews: [
        [1 * D, 'good'],
        [5 * D, 'again'],
        [5 * D + 10 * 60 * 1000, 'good'],
        [7 * D, 'good'],
      ],
    },
    {
      name: 'hard then good',
      reviews: [
        [1 * D, 'hard'],
        [3 * D, 'hard'],
        [8 * D, 'good'],
      ],
    },
    {
      name: 'same-day retries',
      reviews: [
        [1 * D, 'again'],
        [1 * D + 60_000, 'again'],
        [1 * D + 11 * 60_000, 'good'],
      ],
    },
  ];

  function replay(): Record<string, MemoryState[]> {
    const out: Record<string, MemoryState[]> = {};
    for (const s of scenarios) {
      let m = initMemoryState(T0, NEXT_DAY);
      const trail = [m];
      for (const [offset, grade] of s.reviews) {
        m = reviewMemory(m, grade, T0 + offset, FSRS6_BASELINE);
        trail.push(m);
      }
      out[s.name] = trail;
    }
    return out;
  }

  it('replays to the recorded states', () => {
    const actual = replay();
    if (process.env.UPDATE_FSRS_FIXTURE) {
      writeFileSync(
        FIXTURE,
        JSON.stringify(
          {
            schedulerVersion: FSRS6_BASELINE.schedulerVersion,
            parameterSetVersion: FSRS6_BASELINE.parameterSetVersion,
            T0,
            NEXT_DAY,
            scenarios: actual,
          },
          null,
          2,
        ) + '\n',
      );
    }
    const expected = JSON.parse(readFileSync(FIXTURE, 'utf8'));
    expect(expected.schedulerVersion).toBe(FSRS6_BASELINE.schedulerVersion);
    expect(actual).toEqual(expected.scenarios);
  });
});
