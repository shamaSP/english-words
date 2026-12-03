/** ТЗ v1.2 §20.8, §8.4, §8.6; TV-12, TV-13; EC-LEARN-005..007, EC-VOC-004. */
import { describe, expect, it } from 'vitest';
import { type SchedulerInput, type SchedulerItem, nextActivity, requestPlusFive } from '../src';

const NOW = Date.UTC(2026, 10, 5, 9);
const item = (
  id: string,
  state: SchedulerItem['state'],
  extra: Partial<SchedulerItem> = {},
): SchedulerItem => ({
  learningItemId: id,
  state,
  queueEnteredAt: null,
  dueAt: null,
  fallCount: 0,
  ...extra,
});
const input = (o: Partial<SchedulerInput> = {}): SchedulerInput => ({
  now: NOW,
  contextAvailable: true,
  items: [],
  openTestCycleItemIds: [],
  activeBlockId: null,
  newItemsToday: 0,
  dailyTarget: 10,
  recentFirstTestMastery: null,
  ...o,
});
const learningN = (n: number, prefix = 'l') =>
  Array.from({ length: n }, (_, i) => item(`${prefix}${i}`, 'learning', { actionable: false }));

describe('Session Scheduler priority order (§20.8)', () => {
  it('security/context check first → immediate_stop', () => {
    expect(
      nextActivity(input({ contextAvailable: false, items: [item('a', 'ready_for_test')] })),
    ).toEqual({ kind: 'immediate_stop' });
  });

  it('100 > 90 > 80 > 70 > 60 > NEW', () => {
    const all = [
      item('learn', 'learning', { queueEnteredAt: 1 }),
      item('green', 'green', { dueAt: NOW - 1 }),
      item('sus', 'suspect', { dueAt: NOW }),
      item('fall', 'fallen', { queueEnteredAt: 5 }),
      item('rft', 'ready_for_test', { queueEnteredAt: 9 }),
    ];
    const order: string[] = [];
    let items = all;
    for (let k = 0; k < 5; k++) {
      const a = nextActivity(input({ items }));
      if (!('learningItemId' in a)) throw new Error(a.kind);
      order.push(`${a.kind}:${a.learningItemId}:${a.priority}`);
      items = items.filter((i) => i.learningItemId !== a.learningItemId);
    }
    expect(order).toEqual([
      'test:rft:100',
      'relearn:fall:90',
      'confirm:sus:80',
      'practice:green:70',
      'learn:learn:60',
    ]);
    expect(nextActivity(input({ items }))).toMatchObject({ kind: 'new_block', size: 5 });
  });

  it('tie-breaker: queue_entered_at ASC (null last) → fall_count DESC → id ASC', () => {
    const items = [
      item('c', 'ready_for_retest', { queueEnteredAt: null, fallCount: 9 }),
      item('b', 'ready_for_test', { queueEnteredAt: 10, fallCount: 0 }),
      item('a', 'ready_for_test', { queueEnteredAt: 10, fallCount: 2 }),
    ];
    expect(nextActivity(input({ items }))).toMatchObject({ learningItemId: 'a' });
    expect(
      nextActivity(
        input({
          items: [
            item('z', 'ready_for_test', { queueEnteredAt: 3 }),
            item('y', 'ready_for_test', { queueEnteredAt: 3 }),
          ],
        }),
      ),
    ).toMatchObject({ learningItemId: 'y' });
  });

  it('green not yet due is not practice; non-actionable learning is skipped but counted in backlog', () => {
    const r = nextActivity(
      input({ items: [item('g', 'green', { dueAt: NOW + 1 }), ...learningN(3)] }),
    );
    expect(r).toMatchObject({ kind: 'new_block' });
  });
});

describe('backlog and daily target (§8.4, EC-LEARN-005..007)', () => {
  it('EC-LEARN-005: backlog > 10 → no new items', () => {
    expect(nextActivity(input({ items: learningN(11) }))).toMatchObject({
      kind: 'done_for_now',
      reason: 'backlog_hard_limit',
      backlog: 11,
    });
  });
  it('EC-LEARN-006: backlog 6–10 within base 10 → one block of 5', () => {
    expect(nextActivity(input({ items: learningN(8), newItemsToday: 5 }))).toMatchObject({
      kind: 'new_block',
      size: 5,
    });
  });
  it('EC-LEARN-007: backlog 0–5 → new block toward the daily target', () => {
    expect(nextActivity(input({ items: learningN(2) }))).toMatchObject({
      kind: 'new_block',
      targetStatus: 'in_progress',
    });
  });
  it('backlog counts open test cycles once, not twice', () => {
    const items = [...learningN(9), item('t', 'learning', { actionable: false })];
    const r = nextActivity(input({ items, openTestCycleItemIds: ['t', 'x'] }));
    expect(r).toMatchObject({ kind: 'done_for_now', backlog: 11 });
  });

  it('TV-12: teacher target 20, after 10 backlog 8 → no +5, target paused_by_review', () => {
    const r = nextActivity(
      input({ dailyTarget: 20, newItemsToday: 10, items: learningN(8), recentFirstTestMastery: 1 }),
    );
    expect(r).toMatchObject({
      kind: 'done_for_now',
      reason: 'paused_by_review',
      targetStatus: 'paused_by_review',
      plusFive: { open: false, reasons: ['backlog'] },
    });
  });
  it('teacher target 20, after 10 with gate open → next block (gate per block)', () => {
    const r = nextActivity(
      input({
        dailyTarget: 20,
        newItemsToday: 10,
        items: learningN(3),
        recentFirstTestMastery: 0.85,
      }),
    );
    expect(r).toMatchObject({ kind: 'new_block', targetStatus: 'in_progress' });
  });

  it('Self Mode target reached → done_for_now with optional practice and +5 gate', () => {
    const r = nextActivity(
      input({
        newItemsToday: 10,
        items: [item('g', 'green', { dueAt: NOW + 1 })],
        recentFirstTestMastery: 0.9,
      }),
    );
    expect(r).toMatchObject({
      kind: 'done_for_now',
      reason: 'daily_target_reached',
      optionalPractice: true,
      plusFive: { open: true },
    });
  });

  it('EC-VOC-004: +5 only when backlog ≤ 5, mastery ≥ 80 %, no fallen/ready_for_retest', () => {
    const base = { newItemsToday: 10, recentFirstTestMastery: 0.8 };
    expect(requestPlusFive(input({ ...base, items: learningN(5) }))).toMatchObject({
      kind: 'new_block',
      size: 5,
    });
    expect(requestPlusFive(input({ ...base, recentFirstTestMastery: 0.79 }))).toMatchObject({
      kind: 'done_for_now',
      plusFive: { open: false, reasons: ['first_test_mastery'] },
    });
    expect(requestPlusFive(input({ ...base, recentFirstTestMastery: null }))).toMatchObject({
      plusFive: { open: false },
    });
    const lapsed = [item('f', 'fallen', { actionable: false })];
    expect(requestPlusFive(input({ ...base, items: lapsed }))).toMatchObject({
      plusFive: { open: false, reasons: ['unresolved_lapse_or_retest'] },
    });
  });
});

describe('TV-13: active block resumes unchanged', () => {
  it('existing active block is resumed instead of building a new one', () => {
    expect(nextActivity(input({ activeBlockId: 'block-1' }))).toEqual({
      kind: 'resume_block',
      blockId: 'block-1',
      priority: 10,
    });
  });
});
