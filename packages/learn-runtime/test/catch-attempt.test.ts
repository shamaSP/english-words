/** GAME-01 Catch: перебіг спроби (Catch Spec v1.5 §2.4, §5.1–5.2, §8.1, §9, §11.1, §12, §15). Синтетичні fixtures. */
import { describe, expect, it } from 'vitest';
import {
  CatchAttempt,
  catchAccuracy,
  catchEndlessSpeedFactor,
  type CatchAttemptEvent,
  type CatchControl,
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
const pool = Array.from({ length: 10 }, (_, i) => item(20 + i));

const newAttempt = (seed = '0123456789abcdef') =>
  new CatchAttempt({
    attempt_id: 'att-1',
    attempt_index: 1,
    rng_seed: seed,
    items,
    distractorPool: pool,
    measureFallingText: (t) => t.length * 11,
    recallDistractorCandidates: Array.from({ length: 7 }, (_, i) => item(40 + i)),
    recallRandomInt: (bound) => bound - 1,
  });

type Player = (a: CatchAttempt) => CatchControl;
/** Ловить найближчий правильний об'єкт. */
const goodPlayer: Player = (a) => {
  const next = [...(a.roundEngine?.activeObjects ?? [])]
    .filter((o) => o.kind === 'correct')
    .sort((x, y) => x.crossingTimeMs - y.crossingTimeMs)[0];
  return next ? { kind: 'pointer', x: next.centerX } : { kind: 'none' };
};
/** Навмисно ловить неправильні об'єкти й бомби. */
const badPlayer: Player = (a) => {
  const next = [...(a.roundEngine?.activeObjects ?? [])]
    .filter((o) => o.kind !== 'correct')
    .sort((x, y) => x.crossingTimeMs - y.crossingTimeMs)[0];
  return next ? { kind: 'pointer', x: next.centerX } : { kind: 'none' };
};

/** Кадри кожні 16 мс wall-clock, поки виконується умова. */
function drive(
  a: CatchAttempt,
  player: Player,
  opts: { from?: number; maxMs?: number; until?: () => boolean } = {},
) {
  const log: CatchAttemptEvent[] = [];
  let t = opts.from ?? 0;
  const end = t + (opts.maxMs ?? 600_000);
  for (; t <= end && !(opts.until?.() ?? false); t += 16) log.push(...a.frame(t, player(a)));
  return { log, t };
}
const phases = (log: CatchAttemptEvent[]) =>
  log
    .filter((e) => e.type === 'phase_changed')
    .map((e) => (e.type === 'phase_changed' ? [e.phase, e.at] : null));

describe('старт спроби (§12, §15)', () => {
  it('catch_attempt_started з seed, версіями й планом; потім ROUND_INTRO і round_started для раунду 1', () => {
    const a = newAttempt();
    const es = a.drainEvents();
    expect(es.map((e) => e.type)).toEqual([
      'catch_attempt_started',
      'phase_changed',
      'round_started',
    ]);
    const started = es[0]!;
    if (started.type !== 'catch_attempt_started') throw new Error();
    expect(started).toMatchObject({
      rng_seed: '0123456789abcdef',
      prng_algorithm_version: 'pcg32-xsh-rr-64-32-v1',
      spawn_scheduler_version: 1,
      balance_profile_version: 1,
      physics_profile_version: 1,
      round_order_version: 'catch-round-order-v1',
    });
    expect(started.ordered_round_plan).toHaveLength(10);
    expect(a.phase).toBe('ROUND_INTRO');
  });
});

describe('повний прохід хорошим гравцем', () => {
  const a = newAttempt();
  const { log } = drive(a, goodPlayer, { until: () => a.phase === 'RECALL_SELECTION' });

  it('10 раундів → RECALL_SELECTION (§12)', () => {
    expect(a.phase).toBe('RECALL_SELECTION');
    expect(log.filter((e) => e.type === 'round_completed')).toHaveLength(10);
    expect(
      log
        .filter((e) => e.type === 'round_started')
        .map((e) => (e.type === 'round_started' ? e.round_index : 0)),
    ).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], // перший frame() віддає й події конструктора
    );
  });

  it('тривалості фаз за Animation Profile v1: 1200 / 1700 / 300 мс; після раунду 10 — без transition (§8.1, §9)', () => {
    const ps = phases(log) as [string, number][];
    for (let i = 0; i < ps.length - 1; i++) {
      const [p, at] = ps[i]!;
      const next = ps[i + 1]![1];
      if (p === 'ROUND_INTRO') expect(next - at).toBe(1200);
      if (p === 'ROUND_SUCCESS') expect(next - at).toBe(1700);
      if (p === 'ROUND_TRANSITION') expect(next - at).toBe(300);
    }
    expect(ps.at(-2)![0]).toBe('ROUND_SUCCESS');
    expect(ps.at(-1)![0]).toBe('RECALL_SELECTION');
  });

  it('round_completed має поля §15 і сумуються в stats; catch_accuracy за §11.1', () => {
    const rc = log.filter((e) => e.type === 'round_completed');
    const sum = (k: 'correct_caught' | 'wrong_caught' | 'bombs_caught' | 'misses') =>
      rc.reduce((n, e) => n + (e.type === 'round_completed' ? e[k] : 0), 0);
    expect(a.stats).toEqual({
      correct_caught: sum('correct_caught'),
      wrong_caught: sum('wrong_caught'),
      bombs_caught: sum('bombs_caught'),
      misses: sum('misses'),
    });
    expect(a.stats.correct_caught).toBeGreaterThanOrEqual(60); // кожен раунд 40 → 100
    for (const e of rc)
      if (e.type === 'round_completed') expect(e.duration_active_ms).toBeGreaterThan(0);
  });

  it('після RECALL_SELECTION кадри нічого не роблять, пауза не діє', () => {
    a.pause();
    expect(a.suspension).toBeNull();
    expect(a.frame(10_000_000, { kind: 'none' })).toEqual([]);
  });
});

describe('пауза, видимість і viewport (§5.1–5.2, §12)', () => {
  it('пауза заморожує таймер фази; після resume час паузи не додається', () => {
    const a = newAttempt();
    a.drainEvents();
    drive(a, () => ({ kind: 'none' }), { maxMs: 512 }); // ~496 мс активного часу
    const left = a.phaseRemainingMs!;
    a.pause();
    expect(a.suspension).toBe('PAUSED');
    drive(a, () => ({ kind: 'none' }), { from: 600, maxMs: 60_000 });
    expect(a.phaseRemainingMs).toBe(left);
    expect(a.phase).toBe('ROUND_INTRO');
    expect(a.resume()).toBe(true);
    drive(a, () => ({ kind: 'none' }), { from: 70_000, maxMs: 1_000 });
    expect(a.phase).toBe('ACTIVE_PLAY');
  });

  it('прихована вкладка → PAUSED; відновлення лише явною дією', () => {
    const a = newAttempt();
    a.onHidden();
    expect(a.suspension).toBe('PAUSED');
    drive(a, () => ({ kind: 'none' }), { maxMs: 5_000 });
    expect(a.activeTimeMs).toBe(0);
    expect(a.suspension).toBe('PAUSED');
  });

  it('VIEWPORT_BLOCKED: resume неможливий; після придатного viewport — PAUSED, далі явний resume', () => {
    const a = newAttempt();
    a.setViewportEligible(false);
    expect(a.suspension).toBe('VIEWPORT_BLOCKED');
    a.onHidden(); // пауза не перекриває блок
    expect(a.suspension).toBe('VIEWPORT_BLOCKED');
    expect(a.resume()).toBe(false);
    a.setViewportEligible(true);
    expect(a.suspension).toBe('PAUSED');
    expect(a.resume()).toBe(true);
    expect(a.suspension).toBeNull();
  });

  it('suspended / resumed фіксують фазу (suspended_from_state)', () => {
    const a = newAttempt();
    a.drainEvents();
    a.pause();
    a.resume();
    expect(a.drainEvents()).toEqual([
      { type: 'suspended', at: 0, reason: 'PAUSED', from: 'ROUND_INTRO' },
      { type: 'resumed', at: 0, phase: 'ROUND_INTRO' },
    ]);
  });
});

describe('завершення без успіху', () => {
  it('прогрес 0 → GAME_OVER і catch_attempt_failed(progress_zero); recall не запускається (§7, §11, §15)', () => {
    const a = newAttempt('a1b2c3d4e5f60718');
    const { log } = drive(a, badPlayer, {
      until: () => a.phase === 'GAME_OVER' || a.phase === 'RECALL_SELECTION',
    });
    expect(a.phase).toBe('GAME_OVER');
    expect(log.filter((e) => e.type === 'catch_attempt_failed')).toEqual([
      {
        type: 'catch_attempt_failed',
        at: expect.any(Number),
        outcome: 'game_over',
        failure_reason: 'progress_zero',
      },
    ]);
    expect(
      log.some((e) => e.type === 'round_completed' && e.round_index === a.round!.round_index),
    ).toBe(false);
    expect(a.frame(1e9, { kind: 'none' })).toEqual([]);
  });

  it('явний вихід → ABANDONED з failure_reason (§2.4)', () => {
    const a = newAttempt();
    drive(a, goodPlayer, { maxMs: 3_000 });
    a.abandon();
    expect(a.phase).toBe('ABANDONED');
    expect(a.drainEvents().filter((e) => e.type === 'catch_attempt_abandoned')).toEqual([
      {
        type: 'catch_attempt_abandoned',
        at: expect.any(Number),
        outcome: 'abandoned',
        failure_reason: 'user_exit',
      },
    ]);
    a.abandon('crash_recovery'); // повторно — без нових подій
    expect(a.drainEvents()).toEqual([]);
  });
});

describe('детермінізм і catch_accuracy', () => {
  it('той самий seed, кадри й гравець → той самий журнал подій', () => {
    const run = () => {
      const a = newAttempt('ffffffffffffffff');
      return [...a.drainEvents(), ...drive(a, goodPlayer, { maxMs: 20_000 }).log];
    };
    expect(run()).toEqual(run());
  });

  it('catch_accuracy: ціле, null без correct/wrong (§11.1)', () => {
    expect(catchAccuracy({ correct_caught: 0, wrong_caught: 0 })).toBeNull();
    expect(catchAccuracy({ correct_caught: 2, wrong_caught: 1 })).toBe(67);
    expect(catchAccuracy({ correct_caught: 60, wrong_caught: 0 })).toBe(100);
  });
});

/** Обережний гравець: під правильне — ловить, під неправильне чи бомбу — відходить. */
const carefulPlayer: Player = (a) => {
  const next = [...(a.roundEngine?.activeObjects ?? [])].sort(
    (x, y) => x.crossingTimeMs - y.crossingTimeMs,
  )[0];
  if (!next) return { kind: 'none' };
  if (next.kind === 'correct') return { kind: 'pointer', x: next.centerX };
  return { kind: 'pointer', x: next.centerX < 195 ? 340 : 50 };
};

describe('безкінечна гра (D-49)', () => {
  const second = [6, 7, 8, 9, 10].map(item);
  const endless = (seed = '0123456789abcdef') =>
    new CatchAttempt({
      attempt_id: 'att-endless',
      attempt_index: 1,
      rng_seed: seed,
      items,
      distractorPool: pool,
      measureFallingText: (t) => t.length * 11,
      recallDistractorCandidates: [],
      recallRandomInt: (bound) => bound - 1,
      endless: { nextItems: (cycle) => (cycle % 2 === 1 ? second : items) },
    });

  it('після 10 раундів — без recall: нова п’ятірка слів, раунди йдуть далі, швидкість росте до ×1.6', () => {
    const a = endless();
    const { log } = drive(a, carefulPlayer, { until: () => a.roundNumber > 21, maxMs: 2_000_000 });
    expect(a.phase).not.toBe('RECALL_SELECTION');
    expect(log.some((e) => e.type === 'phase_changed' && e.phase === 'RECALL_SELECTION')).toBe(
      false,
    );
    const started = log.filter((e) => e.type === 'round_started');
    expect(started.length).toBeGreaterThanOrEqual(21);
    const ids = (from: number, to: number) =>
      new Set(
        started.slice(from, to).map((e) => (e.type === 'round_started' ? e.learning_item_id : '')),
      );
    expect(ids(0, 10)).toEqual(new Set(items.map((i) => i.learning_item_id)));
    expect(ids(10, 20)).toEqual(new Set(second.map((i) => i.learning_item_id)));
    // D-56: ціль раунду з другої п'ятірки знаходиться — UI показує її підпис (раніше шукав лише в першій п'ятірці).
    for (const w of second) expect(a.item(w.learning_item_id)).toEqual(w);
    expect(a.correctCaughtSoFar).toBeGreaterThanOrEqual(20 * 3);
    expect(catchEndlessSpeedFactor(0)).toBe(1);
    expect(catchEndlessSpeedFactor(3)).toBeCloseTo(1.08);
    expect(catchEndlessSpeedFactor(300)).toBe(1.6);
  });

  it('детермінований: той самий seed — та сама послідовність раундів', () => {
    const run = () => {
      const a = endless('fedcba9876543210');
      const { log } = drive(a, carefulPlayer, {
        until: () => a.roundNumber > 15,
        maxMs: 2_000_000,
      });
      return log
        .filter((e) => e.type === 'round_started')
        .map((e) => (e.type === 'round_started' ? `${e.learning_item_id}:${e.direction}` : ''));
    };
    expect(run()).toEqual(run());
  });

  it('D-50: 3 життя — неправильне слово чи бомба −1 життя, шкала не падає; 0 життів — GAME OVER', () => {
    const a = endless();
    expect(a.lives).toBe(3);
    const { log } = drive(a, badPlayer, { until: () => a.phase === 'GAME_OVER' });
    expect(a.phase).toBe('GAME_OVER');
    expect(a.lives).toBe(0);
    const bad = log.filter((e) => e.type === 'object_caught' && e.outcome !== 'correct');
    expect(bad).toHaveLength(3);
    for (const e of bad)
      if (e.type === 'object_caught') expect(e.progress_after).toBe(e.progress_before);
    expect(log.find((e) => e.type === 'catch_attempt_failed')).toMatchObject({
      failure_reason: 'lives_depleted',
    });
  });
});
