/** GAME-01 Catch: рушій раунду (Catch Spec v1.5 §4.1–4.2, §5, §7, §9, §15). Синтетичні fixtures. */
import { describe, expect, it } from 'vitest';
import {
  CATCH_PLATFORM,
  CatchRoundEngine,
  CatchSpawnScheduler,
  formatCatchProgress,
  type CatchFallingObject,
  type CatchObjectKind,
  type CatchRoundEvent,
  type CatchRoundTarget,
  type GameContentItem,
} from '../src/index';

const item = (n: number): GameContentItem => ({
  learning_item_id: `li-${n}`,
  sense_id: `s-${n}`,
  english_display_form: `word${n}`,
  ukrainian_display_form: `слово${n}`,
  accepted_forms: [],
  pictogram_id: `p-${n}`,
  audio_asset_id: null,
});
const round: CatchRoundTarget = {
  round_index: 1,
  direction: 'UA_TO_EN',
  target: item(1),
  distractorPool: [item(2), item(3), item(4)],
};

let seq = 0;
/** Об'єкт, що перетне catch-line у `crossAt` мс у точці `x`. */
const obj = (kind: CatchObjectKind, x: number, crossAt: number): CatchFallingObject => {
  seq++;
  const speed = 150;
  const spawnCenterY = -22;
  return {
    object_id: `o-${seq}`,
    spawn_sequence: seq,
    round_index: 1,
    kind,
    modality: kind === 'bomb' ? 'bomb' : 'text',
    learning_item_id: kind === 'bomb' ? null : 'li-1',
    text: kind === 'bomb' ? null : 'word1',
    pictogram_id: null,
    centerX: x,
    spawnCenterY,
    visualWidth: 60,
    visualHeight: 28,
    speedLuPerS: speed,
    spawnTimeMs: crossAt - ((550 - spawnCenterY) / speed) * 1000,
    crossingTimeMs: crossAt,
  };
};

/** Підставний scheduler: віддає заздалегідь задані об'єкти на першому tick не раніше їхнього spawnTime. */
function fakeScheduler(objects: CatchFallingObject[]): CatchSpawnScheduler {
  const queue = [...objects];
  return {
    startRound: () => undefined,
    tick: (now: number) => (queue.length && queue[0]!.spawnTimeMs <= now ? queue.shift()! : null),
  } as unknown as CatchSpawnScheduler;
}

/** Прогнати engine кроками по 16 мс до `until`, тримаючи центр платформи в `platformX`. */
function run(
  engine: CatchRoundEngine,
  until: number,
  platformX = 195,
  from = 0,
): CatchRoundEvent[] {
  const events: CatchRoundEvent[] = [];
  for (let t = from + 16; t <= until; t += 16)
    events.push(...engine.step(t, { kind: 'pointer', x: platformX }));
  return events;
}
const caught = (es: CatchRoundEvent[]) => es.filter((e) => e.type === 'object_caught');

describe('прогрес раунду (Catch §7)', () => {
  it('старт: 40 %, платформа по центру (§7, §9)', () => {
    const e = new CatchRoundEngine(round, fakeScheduler([]), 0);
    expect(e.progress).toBe(40);
    expect(e.platformLeft).toBe(139);
    expect(e.state).toBe('ACTIVE_PLAY');
  });

  it('+10 / −10 / бомба × 0.10 з дробовим залишком (80 → 8, 4 → 0.4)', () => {
    const objects = [
      obj('correct', 195, 1000),
      obj('correct', 195, 2000),
      obj('correct', 195, 3000),
      obj('correct', 195, 4000), // 80
      obj('bomb', 195, 5000), // 8
      obj('wrong', 195, 6000), // −2 → 0? ні: 8 − 10 = −2 → GAME_OVER
    ];
    const e = new CatchRoundEngine(round, fakeScheduler(objects), 0);
    const es = caught(run(e, 5100));
    expect(es.map((x) => (x.type === 'object_caught' ? x.progress_after : 0))).toEqual([
      50, 60, 70, 80, 8,
    ]);
    const bomb2 = new CatchRoundEngine(
      round,
      fakeScheduler([obj('bomb', 195, 1000), obj('bomb', 195, 2000)]),
      0,
    );
    run(bomb2, 2100);
    expect(bomb2.progress).toBeCloseTo(0.4, 12);
    expect(formatCatchProgress(bomb2.progress)).toBe('<1%');
  });

  it('≥ 100 після correct → clamp 100 і ROUND_SUCCESS; далі нічого не відбувається', () => {
    const objects = [1, 2, 3, 4, 5, 6, 7].map((k) => obj('correct', 195, k * 1000));
    const e = new CatchRoundEngine(round, fakeScheduler(objects), 0);
    const es = run(e, 8000);
    expect(e.progress).toBe(100);
    expect(e.state).toBe('ROUND_SUCCESS');
    expect(es.filter((x) => x.type === 'round_success')).toEqual([
      { type: 'round_success', at: 6000 },
    ]);
    expect(caught(es)).toHaveLength(6);
    expect(e.step(9000, { kind: 'none' })).toEqual([]);
    expect(e.activeObjects).toEqual([]);
  });

  it('≤ 0 → clamp 0 і GAME_OVER', () => {
    const objects = [1, 2, 3, 4].map((k) => obj('wrong', 195, k * 1000));
    const e = new CatchRoundEngine(round, fakeScheduler(objects), 0);
    const es = run(e, 5000);
    expect(e.progress).toBe(0);
    expect(e.state).toBe('GAME_OVER');
    expect(es.at(-1)).toEqual({ type: 'game_over', at: 4000 });
  });

  it('пропуск не змінює прогрес; подія object_missed (§6.1, §15)', () => {
    const e = new CatchRoundEngine(
      round,
      fakeScheduler([obj('correct', 30, 1000), obj('bomb', 360, 2000)]),
      0,
    );
    const es = run(e, 2100);
    expect(e.progress).toBe(40);
    expect(es.filter((x) => x.type === 'object_missed')).toEqual([
      {
        type: 'object_missed',
        object_id: expect.any(String),
        object_type: 'text',
        correct: true,
        crossing_time: 1000,
      },
      {
        type: 'object_missed',
        object_id: expect.any(String),
        object_type: 'bomb',
        correct: false,
        crossing_time: 2000,
      },
    ]);
  });

  it('межі платформи включні: centerX = left і left + 112 ловляться (§4.1)', () => {
    const e = new CatchRoundEngine(
      round,
      fakeScheduler([obj('correct', 139, 1000), obj('correct', 251, 2000)]),
      0,
    );
    run(e, 2100);
    expect(e.progress).toBe(60);
  });
});

describe('порядок подій у кроці (Catch §4.1)', () => {
  it('за crossing_time, при рівності — за spawn_sequence; після terminal решта не застосовується', () => {
    // progress 90 → correct (100, ROUND_SUCCESS) і бомба в тому самому кроці: бомба не застосовується.
    const lead = [1, 2, 3, 4, 5].map((k) => obj('correct', 195, k * 1000)); // 90
    const bomb = obj('bomb', 195, 6005);
    const win = obj('correct', 195, 6003);
    const e = new CatchRoundEngine(round, fakeScheduler([...lead, win, bomb]), 0);
    const es = run(e, 6100);
    expect(es.filter((x) => x.type === 'object_caught' && x.crossing_time > 6000)).toHaveLength(1);
    expect(e.state).toBe('ROUND_SUCCESS');
    expect(e.progress).toBe(100);
  });

  it('однаковий crossing_time: раніше створений об’єкт першим', () => {
    const lead = [1, 2, 3, 4, 5].map((k) => obj('correct', 195, k * 1000)); // 90
    const bombFirst = obj('bomb', 195, 6000);
    const winSecond = obj('correct', 195, 6000);
    const e = new CatchRoundEngine(round, fakeScheduler([...lead, bombFirst, winSecond]), 0);
    run(e, 6010);
    // 90 × 0.1 = 9, потім +10 = 19 — бомба (менший spawn_sequence) застосовується першою.
    expect(e.progress).toBeCloseTo(19, 12);
    expect(e.state).toBe('ACTIVE_PLAY');
  });
});

describe('керування платформою (Catch §4.2, §5)', () => {
  it('keyboard: 290 LU/s без інерції, clamp у 0…278', () => {
    const e = new CatchRoundEngine(round, fakeScheduler([]), 0);
    e.step(1000, { kind: 'keyboard', direction: 1 });
    expect(e.platformLeft).toBe(278); // 139 + 290 → clamp
    e.step(1500, { kind: 'keyboard', direction: -1 });
    expect(e.platformLeft).toBe(133);
    e.step(1600, { kind: 'keyboard', direction: 0 });
    expect(e.platformLeft).toBe(133);
    e.step(3000, { kind: 'keyboard', direction: -1 });
    expect(e.platformLeft).toBe(CATCH_PLATFORM.minLeft);
  });

  it('pointer: центр платформи слідує за X, clamp у сцені', () => {
    const e = new CatchRoundEngine(round, fakeScheduler([]), 0);
    e.step(16, { kind: 'pointer', x: 100 });
    expect(e.platformLeft).toBe(44);
    e.step(32, { kind: 'pointer', x: 5 });
    expect(e.platformLeft).toBe(0);
    e.step(48, { kind: 'pointer', x: 1000 });
    expect(e.platformLeft).toBe(278);
  });

  it('позиція в момент перетину інтерполюється в межах кроку', () => {
    // Крок 1 → 17 мс, keyboard праворуч: left 139 → 143.64. Перетин у 9 мс → left ≈ 141.32, правий край ≈ 253.32.
    // Із позицією на кінець кроку (255.64) обидва об'єкти були б зловлені.
    const e1 = new CatchRoundEngine(round, fakeScheduler([obj('correct', 253, 9)]), 0);
    e1.step(1, { kind: 'none' }); // об'єкт з'являється
    e1.step(17, { kind: 'keyboard', direction: 1 });
    expect(e1.progress).toBe(50);
    const e2 = new CatchRoundEngine(round, fakeScheduler([obj('correct', 254, 9)]), 0);
    e2.step(1, { kind: 'none' });
    e2.step(17, { kind: 'keyboard', direction: 1 });
    expect(e2.progress).toBe(40);
  });

  it('час не може йти назад', () => {
    const e = new CatchRoundEngine(round, fakeScheduler([]), 100);
    expect(() => e.step(50, { kind: 'none' })).toThrow(RangeError);
  });
});

describe('formatCatchProgress (§7)', () => {
  it('ціле у відсотках, <1% для 0 < p < 1', () => {
    expect(formatCatchProgress(40)).toBe('40%');
    expect(formatCatchProgress(8)).toBe('8%');
    expect(formatCatchProgress(0.4)).toBe('<1%');
    expect(formatCatchProgress(0)).toBe('0%');
    expect(formatCatchProgress(100)).toBe('100%');
  });
});

describe('інтеграція зі справжнім scheduler', () => {
  /** «Ідеальний гравець»: ставить платформу під найближчий правильний об'єкт, інакше тікає від бомб. */
  function play(seedHex: string) {
    const engine = new CatchRoundEngine(
      round,
      new CatchSpawnScheduler(seedHex, (t) => t.length * 11),
      0,
    );
    const log: CatchRoundEvent[] = [];
    for (let t = 16; t <= 120_000 && engine.state === 'ACTIVE_PLAY'; t += 16) {
      const next = [...engine.activeObjects]
        .filter((o) => o.kind === 'correct')
        .sort((a, b) => a.crossingTimeMs - b.crossingTimeMs)[0];
      log.push(...engine.step(t, next ? { kind: 'pointer', x: next.centerX } : { kind: 'none' }));
    }
    return { engine, log };
  }

  it('гравець, що ловить правильні цілі, доходить до ROUND_SUCCESS', () => {
    const { engine, log } = play('0123456789abcdef');
    expect(engine.state).toBe('ROUND_SUCCESS');
    expect(engine.progress).toBe(100);
    expect(log.filter((e) => e.type === 'round_success')).toHaveLength(1);
  });

  it('детермінований: той самий seed і ті самі кроки → той самий журнал подій', () => {
    expect(play('a1b2c3d4e5f60718').log).toEqual(play('a1b2c3d4e5f60718').log);
  });
});
