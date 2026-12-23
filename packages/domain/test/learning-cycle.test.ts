/** D-41 / ADR-0015: цикл блоку v2 — одна гра, перевірка ≤ 20 слів, планувальник v2. */
import { describe, expect, it } from 'vitest';
import {
  CARRY_V1,
  CHECK_SHORT_V1,
  CHECK_V1,
  checkReviewSlots,
  type CheckLearnedWord,
  READINESS_V2,
  type SchedulerInputV2,
  type SchedulerItem,
  checkChannel,
  blockRecallResult,
  canCarryMissed,
  forgottenToLearning,
  checkChannels,
  isReadyForTest,
  nextActivityV2,
  planCheck,
} from '../src';

const NOW = Date.UTC(2026, 10, 26, 12);
const DAY = 86_400_000;

describe('READINESS_V2 (одна гра)', () => {
  it('перший qualified показ у грі — готове; лише картка — ні', () => {
    const item = { hasAudio: true, hasImage: true };
    const zero = { total: 1, enLed: 0, uaLed: 0, audio: 1, visual: 1, distinctGames: 0 };
    expect(isReadyForTest(zero, item, READINESS_V2)).toBe(false);
    expect(isReadyForTest({ ...zero, total: 2, distinctGames: 1 }, item, READINESS_V2)).toBe(true);
    // v1 (ТЗ §8.5) для тих самих лічильників — ще ні.
    expect(isReadyForTest({ ...zero, total: 2, distinctGames: 1 }, item)).toBe(false);
  });
});

describe('checkChannels (D-46: 2 питання різних типів)', () => {
  const P = ['EN_TO_UA', 'UA_TO_EN'] as const;
  it('є переклад і написання — саме вони', () => {
    expect(checkChannels(['EN_TO_UA', 'UA_TO_EN', 'IMAGE_OR_AUDIO'], 'c1', P)).toEqual([...P]);
  });
  it('без одного з пари — два різні доступні канали', () => {
    const r = checkChannels(['EN_TO_UA', 'IMAGE_OR_AUDIO'], 'c1', P);
    expect(new Set(r)).toEqual(new Set(['EN_TO_UA', 'IMAGE_OR_AUDIO']));
  });
  it('лише один канал — лише він; порожньо — помилка', () => {
    expect(checkChannels(['EN_TO_UA'], 'c1', P)).toEqual(['EN_TO_UA']);
    expect(() => checkChannels([], 'c1', P)).toThrow();
  });
});

describe('checkChannel', () => {
  it('детермінований від seed, лише з доступних, і різний для різних слів', () => {
    const av = ['EN_TO_UA', 'UA_TO_EN', 'IMAGE_OR_AUDIO'] as const;
    expect(checkChannel(av, 'cycle-1')).toBe(checkChannel(av, 'cycle-1'));
    expect(checkChannel(['UA_TO_EN'], 'x')).toBe('UA_TO_EN');
    const seen = new Set(Array.from({ length: 30 }, (_, i) => checkChannel(av, `c${i}`)));
    expect(seen.size).toBe(3);
    expect(() => checkChannel([], 'x')).toThrow();
  });
});

describe('planCheck (D-57: ≤ 21 питання, вивчених не більше, ніж нових)', () => {
  const green = (id: string, dueAt: number | null = NOW + DAY): CheckLearnedWord => ({
    learningItemId: id,
    state: 'green',
    dueAt,
    actionable: true,
  });
  const learned = Array.from({ length: 40 }, (_, i) => green(`g${String(i).padStart(2, '0')}`));
  const questions = (p: { newItemIds: readonly string[]; reviewItemIds: readonly string[] }) =>
    p.newItemIds.length * CHECK_SHORT_V1.questionsPerNew + p.reviewItemIds.length;

  it('5 нових + 5 вивчених = 15 питань (було 5 + 15 слів = 25 питань)', () => {
    const p = planCheck({
      readyItemIds: ['n1', 'n2', 'n3', 'n4', 'n5'],
      learned,
      now: NOW,
      seed: 's',
    });
    expect(p.newItemIds).toEqual(['n1', 'n2', 'n3', 'n4', 'n5']);
    expect(p.reviewItemIds).toHaveLength(5);
    expect(questions(p)).toBe(15);
  });

  it('10 нових → 20 + 1 вивчене = 21 питання (було 30): на 30 % коротше', () => {
    const ready = Array.from({ length: 10 }, (_, i) => `n${i}`);
    const p = planCheck({ readyItemIds: ready, learned, now: NOW, seed: 's' });
    expect(p.newItemIds).toHaveLength(10);
    expect(p.reviewItemIds).toHaveLength(1);
    expect(questions(p)).toBe(CHECK_SHORT_V1.maxQuestions);
    expect(questions(p)).toBeLessThanOrEqual(Math.round(30 * 0.7));
  });

  it('лише вивчені (нових немає) — 14 слів замість 20; нові слова ніколи не відкидаються', () => {
    expect(
      planCheck({ readyItemIds: [], learned, now: NOW, seed: 's' }).reviewItemIds,
    ).toHaveLength(CHECK_SHORT_V1.reviewOnlySize);
    const many = Array.from({ length: 12 }, (_, i) => `n${i}`);
    const p = planCheck({ readyItemIds: many, learned, now: NOW, seed: 's' });
    expect(p.newItemIds).toHaveLength(12);
    expect(p.reviewItemIds).toHaveLength(0);
    expect(checkReviewSlots(1)).toBe(1);
    expect(checkReviewSlots(3)).toBe(3);
  });

  it('вивчених менше — усі, що є', () => {
    const p = planCheck({
      readyItemIds: ['n1', 'n2', 'n3', 'n4', 'n5'],
      learned: learned.slice(0, 3),
      now: NOW,
      seed: 's',
    });
    expect([...p.reviewItemIds].sort()).toEqual(['g00', 'g01', 'g02']);
  });

  it('порядок вивчених: SUSPECT/YELLOW, що можна перевіряти → due GREEN → решта випадково; неперевірювані — ні', () => {
    const p = planCheck({
      readyItemIds: [],
      learned: [
        ...learned.slice(0, 10),
        green('due-late', NOW - 1000),
        green('due-early', NOW - 5 * DAY),
        { learningItemId: 'sus', state: 'suspect', dueAt: null, actionable: true },
        { learningItemId: 'sus-wait', state: 'suspect', dueAt: null, actionable: false },
        { learningItemId: 'fallen', state: 'fallen', dueAt: null, actionable: true },
      ],
      now: NOW,
      seed: 's',
    });
    expect(p.reviewItemIds.slice(0, 3)).toEqual(['sus', 'due-early', 'due-late']);
    expect(p.reviewItemIds).not.toContain('sus-wait');
    expect(p.reviewItemIds).not.toContain('fallen');
    expect(p.reviewItemIds).toHaveLength(13);
  });

  it('випадковий порядок решти — від seed (той самий seed — той самий план)', () => {
    const a = planCheck({ readyItemIds: [], learned, now: NOW, seed: 'a' });
    const b = planCheck({ readyItemIds: [], learned, now: NOW, seed: 'a' });
    const c = planCheck({ readyItemIds: [], learned, now: NOW, seed: 'b' });
    expect(a).toEqual(b);
    expect(c.reviewItemIds).not.toEqual(a.reviewItemIds);
  });
});

describe('nextActivityV2', () => {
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
  const input = (o: Partial<SchedulerInputV2> = {}): SchedulerInputV2 => ({
    now: NOW,
    contextAvailable: true,
    items: [],
    openTestCycleItemIds: [],
    activeBlockId: null,
    activeBlockItemIds: [],
    newItemsToday: 0,
    dailyTarget: 10,
    recentFirstTestMastery: null,
    ...o,
  });
  const block = ['b1', 'b2', 'b3', 'b4', 'b5'];

  it('відкритий блок: поки є незіграні слова — learn', () => {
    const playing = input({
      activeBlockId: 'blk',
      activeBlockItemIds: block,
      items: block.map((id, i) => item(id, i < 3 ? 'ready_for_test' : 'learning')),
    });
    expect(nextActivityV2(playing)).toMatchObject({ kind: 'learn' });
  });

  it('5 зіграних слів — наступний блок; 10 зіграних — перевірка (D-41: «вивчити 10 слів, і тоді перевірка»)', () => {
    const five = block.map((id) => item(id, 'ready_for_test'));
    expect(nextActivityV2(input({ newItemsToday: 5, items: five }))).toMatchObject({
      kind: 'new_block',
      size: 5,
    });
    const ten = [...five, ...block.map((id) => item(`${id}x`, 'ready_for_test'))];
    expect(nextActivityV2(input({ newItemsToday: 10, items: ten }))).toMatchObject({
      kind: 'test',
    });
    // Перевірка 10 слів — навіть коли денна ціль ще дозволяє новий блок (наступного дня).
    expect(nextActivityV2(input({ newItemsToday: 0, items: ten }))).toMatchObject({
      kind: 'test',
    });
  });

  it('вичерпана база (короткий список класу): замість нового блоку — перевірка, навіть < 10 слів', () => {
    const seven = ['s1', 's2', 's3', 's4', 's5', 's6', 's7'].map((id) =>
      item(id, 'ready_for_test'),
    );
    expect(nextActivityV2(input({ items: seven }))).toMatchObject({ kind: 'new_block' });
    expect(nextActivityV2(input({ items: seven, newWordsAvailable: false }))).toMatchObject({
      kind: 'test',
      learningItemId: 's1',
    });
    // Невгадані (≤ 3) без нових слів — блок повторення, а не очікування нових.
    const carried = [item('c1', 'learning'), item('g1', 'green', { dueAt: NOW + 86_400_000 })];
    expect(nextActivityV2(input({ items: carried, newWordsAvailable: false }))).toMatchObject({
      kind: 'learn',
      learningItemId: 'c1',
    });
    // Усе вивчено й нічого не чекає — «на сьогодні все», а не новий блок без слів.
    expect(nextActivityV2(input({ items: [carried[1]], newWordsAvailable: false }))).toMatchObject({
      kind: 'done_for_now',
      reason: 'nothing_available',
    });
  });

  it('D-52: вивчено < 7 з 10 (невгаданих > 3) — блок повторення раніше за нові слова', () => {
    const missed = ['m1', 'm2', 'm3', 'm4'].map((id, i) =>
      item(id, 'learning', { queueEnteredAt: NOW - (10 - i) * 1000 }),
    );
    const a = nextActivityV2(
      input({
        newItemsToday: 10,
        items: [...missed, item('g', 'green', { dueAt: NOW - DAY })],
      }),
    );
    expect(a).toMatchObject({ kind: 'learn', learningItemId: 'm1' });
  });

  it('D-52: вивчено ≥ 7 з 10 (невгаданих 1–3) — десятку зараховано, далі нові слова (невгадані — у наступний блок)', () => {
    const passed = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'].map((id) =>
      item(id, 'green', { dueAt: NOW + DAY }),
    );
    for (const n of [1, 2, 3]) {
      const missed = Array.from({ length: n }, (_, i) => item(`m${i}`, 'learning'));
      expect(
        nextActivityV2(input({ blockItemsToday: 10, items: [...passed, ...missed] })),
      ).toMatchObject({ kind: 'new_block', size: 5, targetStatus: 'reached' });
    }
    expect(canCarryMissed(3)).toBe(true);
    expect(canCarryMissed(4)).toBe(false);
    expect(CARRY_V1.passMin + CARRY_V1.maxCarry).toBe(CHECK_V1.newWords);
  });

  it('D-52: після повторення невгаданих стало ≤ 3 — далі нові слова; перенесені слова в блоці — звичайний блок', () => {
    // 5 невгаданих → повторення → повторна перевірка: 3 вгадали, 2 ні → 2 ідуть далі.
    const items = [
      ...['r1', 'r2', 'r3'].map((id) => item(id, 'green', { dueAt: NOW + DAY })),
      item('m1', 'learning'),
      item('m2', 'learning'),
    ];
    expect(nextActivityV2(input({ items }))).toMatchObject({ kind: 'new_block' });
    // Перенесені слова у відкритому блоці нових слів — цей блок, а не окреме повторення.
    expect(
      nextActivityV2(
        input({
          activeBlockId: 'blk',
          activeBlockItemIds: ['m1', 'm2', 'n1', 'n2', 'n3'],
          items: [...items, ...['n1', 'n2', 'n3'].map((id) => item(id, 'learning'))],
        }),
      ),
    ).toMatchObject({ kind: 'learn' });
  });

  it('D-52: обов’язкова десятка дня — `reached` лише коли ≥ 10 слів у блоках за день і нічого не чекає перевірки', () => {
    const green = (id: string) => item(id, 'green', { dueAt: NOW + DAY });
    // Посеред додаткової десятки (5 зіграних чекають перевірки) — без «ціль виконано».
    expect(
      nextActivityV2(
        input({ blockItemsToday: 15, items: block.map((id) => item(id, 'ready_for_test')) }),
      ),
    ).toMatchObject({ kind: 'new_block', targetStatus: 'in_progress' });
    // Наступного дня лічильник з нуля — обов'язкова десятка знову.
    expect(nextActivityV2(input({ blockItemsToday: 0, items: block.map(green) }))).toMatchObject({
      kind: 'new_block',
      targetStatus: 'in_progress',
    });
    // Перенесені слова рахуються в десятку дня (3 перенесені + 7 нових = 10).
    expect(
      nextActivityV2(input({ blockItemsToday: 10, newItemsToday: 7, items: block.map(green) })),
    ).toMatchObject({
      kind: 'new_block',
      targetStatus: 'reached',
    });
  });

  it('повторно вивчене слово — перевірка раніше за новий блок', () => {
    expect(
      nextActivityV2(input({ items: [item('again', 'ready_for_test')], retestItemIds: ['again'] })),
    ).toMatchObject({ kind: 'test', learningItemId: 'again' });
    // Без провалу 1 зігране слово ще не привід перевіряти.
    expect(nextActivityV2(input({ items: [item('one', 'ready_for_test')] }))).toMatchObject({
      kind: 'new_block',
    });
  });

  it('D-44: денну ціль досягнуто — нові слова не забороняються (наступні 10 після перевірки)', () => {
    // 10 слів за день вивчено й перевірено (GREEN) — одразу новий блок, ціль позначено як виконану.
    const checked = [...block, 'c1', 'c2', 'c3', 'c4', 'c5'].map((id) =>
      item(id, 'green', { dueAt: NOW + DAY }),
    );
    expect(nextActivityV2(input({ newItemsToday: 10, items: checked }))).toMatchObject({
      kind: 'new_block',
      size: 5,
      targetStatus: 'reached',
    });
    // 20, 30… за день — так само.
    expect(nextActivityV2(input({ newItemsToday: 30, items: checked }))).toMatchObject({
      kind: 'new_block',
    });
    // Друга п'ятірка наступної десятки — теж без заборони.
    expect(
      nextActivityV2(
        input({ newItemsToday: 15, items: block.map((id) => item(id, 'ready_for_test')) }),
      ),
    ).toMatchObject({ kind: 'new_block' });
    // Шлюз лишається: 10 зіграних неперевірених слів — спершу перевірка.
    const ten = [...block, 'c1', 'c2', 'c3', 'c4', 'c5'].map((id) => item(id, 'ready_for_test'));
    expect(nextActivityV2(input({ newItemsToday: 20, items: ten }))).toMatchObject({
      kind: 'test',
    });
  });

  it('backlog > 10: перевірка, далі done з backlog_hard_limit (не daily_target_reached)', () => {
    const many = Array.from({ length: 11 }, (_, i) => item(`s${i}`, 'relearning'));
    expect(nextActivityV2(input({ newItemsToday: 10, items: many }))).toMatchObject({
      kind: 'done_for_now',
      reason: 'backlog_hard_limit',
    });
  });

  it('D-46: перед новим десятком — спершу прострочені повторення, потім нові слова', () => {
    expect(
      nextActivityV2(input({ items: [item('g', 'green', { dueAt: NOW - DAY })] })),
    ).toMatchObject({ kind: 'practice', learningItemId: 'g' });
    expect(
      nextActivityV2(input({ items: [item('y', 'yellow', { dueAt: NOW - DAY })] })),
    ).toMatchObject({ kind: 'confirm', learningItemId: 'y' });
    // Не прострочене — не заважає.
    expect(
      nextActivityV2(input({ items: [item('g', 'green', { dueAt: NOW + DAY })] })),
    ).toMatchObject({ kind: 'new_block' });
    // Посеред десятка (5 слів чекають перевірки) повторення не переривають цикл — вони підуть у перевірку.
    const five = block.map((id) => item(id, 'ready_for_test'));
    expect(
      nextActivityV2(input({ items: [...five, item('g', 'green', { dueAt: NOW - DAY })] })),
    ).toMatchObject({ kind: 'new_block' });
  });

  it('контекст недоступний → immediate_stop', () => {
    expect(nextActivityV2(input({ contextAvailable: false }))).toEqual({
      kind: 'immediate_stop',
    });
  });
});

describe('D-52: гру блоку зараховано лише за повного вибору слів', () => {
  const block = ['a', 'b', 'c', 'd', 'e'];
  it('усі слова блоку в будь-якому порядку — зараховано', () => {
    expect(blockRecallResult(['e', 'd', 'c', 'b', 'a'], block)).toEqual({
      passed: true,
      correct: 5,
      need: 5,
    });
  });
  it('не всі, зайве слово чи порожньо — не зараховано', () => {
    expect(blockRecallResult(['a', 'b', 'c', 'd', 'x'], block)).toMatchObject({
      passed: false,
      correct: 4,
    });
    expect(blockRecallResult([...block, 'x'], block)).toMatchObject({ passed: false, correct: 5 });
    expect(blockRecallResult([], block)).toMatchObject({ passed: false, correct: 0 });
    expect(blockRecallResult([], [])).toMatchObject({ passed: false });
  });
});

describe('D-54: забуті слова — знову невивчені', () => {
  it('FALLEN / RELEARNING / READY_FOR_RETEST → learning; решта без змін', () => {
    for (const st of ['fallen', 'relearning', 'ready_for_retest'] as const)
      expect(forgottenToLearning(st)).toBe('learning');
    for (const st of ['learning', 'ready_for_test', 'green', 'suspect', 'yellow'] as const)
      expect(forgottenToLearning(st)).toBe(st);
  });
});
