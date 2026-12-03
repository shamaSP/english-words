import type { Channel, Instant } from './word-state';

/** ТЗ v1.2 §20.3 test_cycle_state. */
export type TestCycleState = 'active' | 'passed' | 'needs_relearn' | 'expired' | 'cancelled';
export type ChannelResult = 'pass' | 'fail';

/** ТЗ v1.2 §20.14 test.channel_pass_ttl_hours (global/versioned). */
export const DEFAULT_CHANNEL_PASS_TTL_HOURS = 24;
const HOUR_MS = 60 * 60 * 1000;

/**
 * Один TestCycle = один LearningItem (ТЗ v1.2 §20.11). PASS-канали живуть у межах циклу
 * й дійсні до expires_at = start + TTL (§9.7, §20.11 «Start snapshot»).
 */
export interface TestCycle {
  readonly state: TestCycleState;
  readonly startedAt: Instant;
  readonly expiresAt: Instant;
  readonly requiredChannels: readonly Channel[];
  readonly results: Readonly<
    Record<Channel, { readonly result: ChannelResult; readonly at: Instant }>
  >;
}

export function startTestCycle(input: {
  now: Instant;
  requiredChannels: readonly Channel[];
  ttlHours?: number;
}): TestCycle {
  const required = [...new Set(input.requiredChannels)];
  if (required.length === 0) throw new Error('TestCycle requires at least one evidence channel');
  return {
    state: 'active',
    startedAt: input.now,
    expiresAt: input.now + (input.ttlHours ?? DEFAULT_CHANNEL_PASS_TTL_HOURS) * HOUR_MS,
    requiredChannels: required,
    results: {},
  };
}

export type TestCycleError =
  | 'TEST_CYCLE_EXPIRED'
  | 'TEST_CYCLE_NOT_ACTIVE'
  | 'CHANNEL_NOT_REQUIRED'
  | 'CHANNEL_ALREADY_RECORDED';

export type TestCycleUpdate =
  | { readonly ok: true; readonly cycle: TestCycle }
  | { readonly ok: false; readonly error: TestCycleError; readonly cycle: TestCycle };

/**
 * Записати результат каналу. Повний TEST — без early-fail: цикл завершується лише коли
 * пройдено всі required channels, щоб отримати діагностику weak_channels (ТЗ v1.2 §20.11 «Full TEST»).
 * Прострочений цикл не приймає PASS (§20.4 TestCycle; §20.19 test_cycle_expiry — lazy-expire).
 */
export function recordChannelResult(
  cycle: TestCycle,
  channel: Channel,
  result: ChannelResult,
  now: Instant,
): TestCycleUpdate {
  if (cycle.state !== 'active') return { ok: false, error: 'TEST_CYCLE_NOT_ACTIVE', cycle };
  if (now >= cycle.expiresAt) {
    return { ok: false, error: 'TEST_CYCLE_EXPIRED', cycle: { ...cycle, state: 'expired' } };
  }
  if (!cycle.requiredChannels.includes(channel))
    return { ok: false, error: 'CHANNEL_NOT_REQUIRED', cycle };
  if (cycle.results[channel]) return { ok: false, error: 'CHANNEL_ALREADY_RECORDED', cycle };

  const results = { ...cycle.results, [channel]: { result, at: now } };
  const done = cycle.requiredChannels.every((c) => results[c]);
  if (!done) return { ok: true, cycle: { ...cycle, results } };

  const passed = cycle.requiredChannels.every((c) => results[c].result === 'pass');
  // §20.11 PASS: усі required channels passed до expires_at → passed; FAIL: 1+ failed → needs_relearn.
  return { ok: true, cycle: { ...cycle, results, state: passed ? 'passed' : 'needs_relearn' } };
}

export function weakChannelsOf(cycle: TestCycle): Channel[] {
  return cycle.requiredChannels.filter((c) => cycle.results[c]?.result === 'fail');
}

export type RetestPlan =
  | { readonly kind: 'retest'; readonly channels: readonly Channel[]; readonly validUntil: Instant }
  | { readonly kind: 'full_test_required'; readonly reason: 'PASS_EXPIRED' };

/**
 * RETEST перевіряє лише failed channels, поки PASS решти ще дійсні; інакше — новий повний TestCycle
 * (ТЗ v1.2 §20.11 RETEST, §9.7, TV-07).
 */
export function planRetest(failedCycle: TestCycle, now: Instant): RetestPlan {
  if (failedCycle.state !== 'needs_relearn') {
    throw new Error(`planRetest expects a needs_relearn cycle, got ${failedCycle.state}`);
  }
  if (now >= failedCycle.expiresAt) return { kind: 'full_test_required', reason: 'PASS_EXPIRED' };
  return {
    kind: 'retest',
    channels: weakChannelsOf(failedCycle),
    validUntil: failedCycle.expiresAt,
  };
}

export type RetestOutcome =
  | { readonly kind: 'passed' }
  | { readonly kind: 'needs_relearn'; readonly weakChannels: readonly Channel[] }
  | { readonly kind: 'full_test_required'; readonly reason: 'PASS_EXPIRED' };

/**
 * Застосувати результати RETEST до попереднього циклу. Якщо до моменту відповіді PASS старих каналів
 * прострочені — GREEN неможливий, потрібен новий повний TEST (TV-07).
 */
export function completeRetest(
  failedCycle: TestCycle,
  retestResults: Readonly<Record<Channel, ChannelResult>>,
  now: Instant,
): RetestOutcome {
  const plan = planRetest(failedCycle, now);
  if (plan.kind === 'full_test_required') return plan;
  const stillWeak = plan.channels.filter((c) => retestResults[c] !== 'pass');
  return stillWeak.length === 0
    ? { kind: 'passed' }
    : { kind: 'needs_relearn', weakChannels: stillWeak };
}
