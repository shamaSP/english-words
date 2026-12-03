/**
 * Канонічні тест-вектори ТЗ v1.2 §20.20 — перші тести домену (CLAUDE.md).
 * Тут — вектори, що належать чистому домену; решта позначені todo з шаром, де їх буде доведено.
 */
import { describe, expect, it } from 'vitest';
import {
  type WordProgress,
  type WordState,
  applyWordEvent,
  completeRetest,
  leafOf,
  newWordProgress,
  recordChannelResult,
  startTestCycle,
  weakChannelsOf,
} from '../src';

const H = 60 * 60 * 1000;
const T0 = Date.UTC(2026, 10, 4, 9, 0, 0);
const correct = { outcome: 'correct' } as const;
const incorrect = { outcome: 'incorrect' } as const;

function at(state: WordState, extra: Partial<WordProgress> = {}): WordProgress {
  return { ...newWordProgress(), state, learnedAt: state === 'new' ? null : T0 - 48 * H, ...extra };
}

function expectOk(r: ReturnType<typeof applyWordEvent>) {
  if (!r.ok) throw new Error(`transition rejected: ${r.error}`);
  return r;
}

describe('ТЗ v1.2 §20.20 canonical test vectors — domain', () => {
  it('TV-01: GREEN + PRACTICE incorrect → SUSPECT, FSRS Again, leaf still green, confirmation queued', () => {
    const r = expectOk(
      applyWordEvent(at('green'), { type: 'PRACTICE_ANSWER', answer: incorrect, at: T0 }),
    );
    expect(r.next.state).toBe('suspect');
    expect(r.grade).toBe('again');
    expect(leafOf(r.next.state)).toBe('green');
    expect(r.effects).toContainEqual({ type: 'schedule_confirmation', afterOtherItems: 2 });
    expect(r.next.errorCount).toBe(1);
  });

  it('TV-01 (timeout): timeout is treated as incorrect', () => {
    const r = expectOk(
      applyWordEvent(at('green'), {
        type: 'PRACTICE_ANSWER',
        answer: { outcome: 'timeout' },
        at: T0,
      }),
    );
    expect(r.next.state).toBe('suspect');
    expect(r.grade).toBe('again');
  });

  it('TV-02: SUSPECT confirmation correct after ≥2 other items → GREEN, FSRS Good, fall_count unchanged', () => {
    const before = at('suspect', { fallCount: 1, suspectAt: T0 });
    const r = expectOk(
      applyWordEvent(before, {
        type: 'CONFIRMATION_ANSWER',
        answer: correct,
        otherItemsSinceSuspect: 2,
      }),
    );
    expect(r.next.state).toBe('green');
    expect(r.grade).toBe('good');
    expect(r.next.fallCount).toBe(1);
  });

  it('TV-02 guard: confirmation before 2 other items is not eligible', () => {
    const r = applyWordEvent(at('suspect'), {
      type: 'CONFIRMATION_ANSWER',
      answer: correct,
      otherItemsSinceSuspect: 1,
    });
    expect(r).toEqual({ ok: false, error: 'CONFIRMATION_NOT_ELIGIBLE' });
  });

  it('TV-03: SUSPECT confirmation incorrect → YELLOW, FSRS Again, leaf yellow', () => {
    const r = expectOk(
      applyWordEvent(at('suspect'), {
        type: 'CONFIRMATION_ANSWER',
        answer: incorrect,
        otherItemsSinceSuspect: 3,
      }),
    );
    expect(r.next.state).toBe('yellow');
    expect(r.grade).toBe('again');
    expect(leafOf(r.next.state)).toBe('yellow');
    expect(r.effects).toContainEqual({ type: 'leaf_turns_yellow' });
  });

  it('TV-04: YELLOW incorrect → FALLEN, fall_count+1, leaf falls', () => {
    const r = expectOk(
      applyWordEvent(at('yellow', { fallCount: 2 }), {
        type: 'PRACTICE_ANSWER',
        answer: incorrect,
        at: T0,
      }),
    );
    expect(r.next.state).toBe('fallen');
    expect(r.next.fallCount).toBe(3);
    expect(r.grade).toBe('again');
    expect(r.effects).toContainEqual({ type: 'leaf_falls' });
    expect(leafOf(r.next.state)).toBe('none');
  });

  it('TV-05: A/B/C all pass before TTL → cycle passed, GREEN, learned_at set once, MemoryState due next learning day', () => {
    let cycle = startTestCycle({ now: T0, requiredChannels: ['A', 'B', 'C'] });
    for (const [i, ch] of ['A', 'B', 'C'].entries()) {
      const u = recordChannelResult(cycle, ch, 'pass', T0 + (i + 1) * H);
      expect(u.ok).toBe(true);
      cycle = u.cycle;
    }
    expect(cycle.state).toBe('passed');

    const passedAt = T0 + 3 * H;
    const r = expectOk(
      applyWordEvent(at('ready_for_test', { learnedAt: null }), {
        type: 'TEST_CYCLE_PASSED',
        at: passedAt,
      }),
    );
    expect(r.next.state).toBe('green');
    expect(r.next.learnedAt).toBe(passedAt);
    expect(r.effects).toContainEqual({
      type: 'memory_state_init',
      consolidationDue: 'next_learning_day',
    });
    expect(r.effects).toContainEqual({ type: 'leaf_appears' });

    // learned_at не переписується повторним проходженням (§9.8)
    const again = expectOk(
      applyWordEvent(at('ready_for_test', { learnedAt: T0 - 100 * H }), {
        type: 'TEST_CYCLE_PASSED',
        at: passedAt,
      }),
    );
    expect(again.next.learnedAt).toBe(T0 - 100 * H);
  });

  it('TV-06: A/B pass, C fail → needs_relearn, LEARNING, weak_channels=[C], no leaf', () => {
    let cycle = startTestCycle({ now: T0, requiredChannels: ['A', 'B', 'C'] });
    cycle = recordChannelResult(cycle, 'A', 'pass', T0 + H).cycle;
    cycle = recordChannelResult(cycle, 'C', 'fail', T0 + 2 * H).cycle;
    expect(cycle.state).toBe('active'); // no early-fail (§20.11 Full TEST)
    cycle = recordChannelResult(cycle, 'B', 'pass', T0 + 3 * H).cycle;
    expect(cycle.state).toBe('needs_relearn');
    expect(weakChannelsOf(cycle)).toEqual(['C']);

    const r = expectOk(
      applyWordEvent(at('ready_for_test', { learnedAt: null }), {
        type: 'TEST_CYCLE_NEEDS_RELEARN',
        weakChannels: weakChannelsOf(cycle),
      }),
    );
    expect(r.next.state).toBe('learning');
    expect(r.next.weakChannels).toEqual(['C']);
    expect(r.effects).toContainEqual({ type: 'targeted_exposure_required', channels: ['C'] });
    expect(leafOf(r.next.state)).toBe('none');
    expect(r.next.learnedAt).toBeNull();
  });

  it('TV-07: RETEST C pass at +25h → old PASS expired, no GREEN, new full TestCycle required', () => {
    let cycle = startTestCycle({ now: T0, requiredChannels: ['A', 'B', 'C'] });
    cycle = recordChannelResult(cycle, 'A', 'pass', T0 + H).cycle;
    cycle = recordChannelResult(cycle, 'B', 'pass', T0 + H).cycle;
    cycle = recordChannelResult(cycle, 'C', 'fail', T0 + H).cycle;

    expect(completeRetest(cycle, { C: 'pass' }, T0 + 25 * H)).toEqual({
      kind: 'full_test_required',
      reason: 'PASS_EXPIRED',
    });
    // Контроль: у межах 24h той самий RETEST закриває цикл.
    expect(completeRetest(cycle, { C: 'pass' }, T0 + 23 * H)).toEqual({ kind: 'passed' });
  });

  // TV-08, TV-18, TV-19, TV-26 (PRACTICE) — packages/application/test/answer-practice.test.ts
  // TV-09 — @ew/application test/answer-practice.test.ts («TV-09: stale expected_state_version…»), також learning,
  //   test-cycle, assessment, classroom (ротація посилання зі старою версією) — 409 STATE_VERSION_CONFLICT без мутації.
  it.todo(
    'TV-25: approve JoinRequest зі старою версією — режиму вступу з підтвердженням ще немає (N-41)',
  );
  // TV-10 (за ERRATA E-15), TV-14 — test/assessment.test.ts і @ew/application test/assessment.test.ts (ADR-0010)
  // TV-11 — test/stage-unlock.test.ts
  // TV-12, TV-13 — test/session-scheduler.test.ts
  // TV-15, TV-20 — @ew/db test/baseline-ddl.test.ts (partial UNIQUE) + @ew/application test/classroom.test.ts
  //   «one active class membership»: другий клас → 409 DUPLICATE_ACTIVE_MEMBERSHIP, одночасні вступи → одне Active.
  // TV-16 — @ew/content-tools test/revise.test.ts: виправлення опублікованого слова = нова версія, стара `deprecated`
  //   і незмінна, історія не зачеплена (службова ревізія, D-22; черга Draft → review у редакторі — ще немає).
  // TV-17 — test/memory.test.ts (FSRS, ts-fsrs 5.4.2 pinned)
  // TV-21 — @ew/contracts test/openapi.test.ts: закомічений docs/api/openapi.json має збігатися з контрактами (CI).
  it.todo(
    'TV-22, TV-23, TV-27: event replay / outbox — споживача outbox ще немає; restore drill — workflow штабу',
  );
  // TV-24 — @ew/application test/classroom.test.ts «rotation…»: старе посилання → JOIN_CREDENTIAL_REVOKED, нове — той
  //   самий class_id, членства не змінюються.
  // TV-28 — test/literacy.test.ts
  it.todo('TV-29: Stage 5 validator FAIL — Stage 5 ще не побудовано (§25)');
});
