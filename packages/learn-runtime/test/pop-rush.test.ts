/** GAME-02 Pop Rush: план, wave scheduler v1, рушій target-сесії (Pop Rush Spec v1.0 §3, §5–§11, §14, §16). Синтетичні fixtures. */
import { describe, expect, it } from 'vitest';
import {
  POP_RUSH_BALANCE_PROFILE_V1 as P,
  POP_RUSH_GEOMETRY as G,
  POP_RUSH_TIMER as T,
  PopRushTargetEngine,
  PopRushWaveScheduler,
  buildPopRushTargetPlan,
  createRngSeedHex,
  formatPopRushRemaining,
  popRushPlaqueSize,
  popRushTargetOrderViolations,
  rectsTooClose,
  type GameContentItem,
  type PopRushObject,
  type PopRushTargetContext,
  type PopRushTargetEvent,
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
const block = [1, 2, 3, 4, 5].map((n) => item(n));
const external = Array.from({ length: 6 }, (_, i) => item(20 + i, i % 2 === 0));
const expandedExtra = Array.from({ length: 8 }, (_, i) => item(40 + i, i % 3 === 0));
/** 14 LU на символ при 28 LU (у продукті — реальний шрифт). */
const measure = (t: string) => t.length * 14;

let c = 0;
const seed = (): string =>
  createRngSeedHex((b) => {
    c++;
    for (let i = 0; i < b.length; i++) b[i] = (c * 2654435761 + i * 131 + (c >> 2)) & 0xff;
  });

function ctxFor(
  target: GameContentItem,
  index = 1,
  direction: 'UA_TO_EN' | 'EN_TO_UA' = 'UA_TO_EN',
): PopRushTargetContext {
  return {
    target_session_index: index,
    direction,
    target,
    basePool: [...block.filter((b) => b !== target), ...external],
    expandedPool: expandedExtra,
  };
}

interface Run {
  events: PopRushTargetEvent[];
  spawnSnapshots: { o: PopRushObject; others: PopRushObject[]; expanded: boolean }[];
  engine: PopRushTargetEngine;
}

/** Симуляція сесії кроком 16 мс. `tapPolicy` вирішує, чи натиснути об'єкт через 400 мс після появи. */
function runSession(
  s: string,
  opts: {
    target?: GameContentItem;
    direction?: 'UA_TO_EN' | 'EN_TO_UA';
    tap?: (o: PopRushObject) => boolean;
    maxMs?: number;
    energyMs?: number;
  } = {},
): Run {
  const sch = new PopRushWaveScheduler(s, measure);
  const engine = new PopRushTargetEngine(
    ctxFor(opts.target ?? block[0]!, 1, opts.direction),
    sch,
    0,
    opts.energyMs,
    opts.energyMs === undefined ? T : { ...T, energyCapMs: opts.energyMs },
  );
  const events: PopRushTargetEvent[] = [];
  const spawnSnapshots: Run['spawnSnapshots'] = [];
  for (let now = 0; now <= (opts.maxMs ?? 120_000) && !engine.isEnded; now += 16) {
    for (const o of engine.activeObjects) {
      if (opts.tap?.(o) && now - o.spawnTimeMs >= 400 && now - o.spawnTimeMs < 416)
        engine.tap(o.object_id, now);
    }
    const evs = engine.advance(now);
    const after = engine.activeObjects;
    for (const e of evs) {
      if (e.type === 'object_spawned') {
        spawnSnapshots.push({
          o: e.object,
          // Активні в момент placement: усі живі, крім самого об'єкта й тих, що з'явилися пізніше в цьому ж кроці.
          others: after.filter(
            (x) =>
              x !== e.object && (x.spawnTimeMs < now || x.spawn_sequence < e.object.spawn_sequence),
          ),
          expanded: engine.expanded,
        });
      }
    }
    events.push(...evs);
  }
  return { events, spawnSnapshots, engine };
}

/** Видимий вираз об'єкта: той самий текст або та сама піктограма. */
const visible = (o: PopRushObject) =>
  o.modality === 'pictogram' ? `p:${o.pictogram_id}` : `t:${o.text}`;

describe('buildPopRushTargetPlan (Pop Rush §3, §16)', () => {
  it('10 сесій: кожен item раз UA→EN і раз EN→UA, без сусіднього того самого item', () => {
    for (let i = 0; i < 300; i++) {
      const plan = buildPopRushTargetPlan(block, seed());
      expect(plan.sessions).toHaveLength(10);
      expect(popRushTargetOrderViolations(plan.sessions)).toEqual([]);
      expect(plan.sessions.map((s) => s.target_session_index)).toEqual([
        1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
      ]);
    }
  });

  it('детермінований за seed і не залежить від порядку вхідних item', () => {
    const s = seed();
    const a = buildPopRushTargetPlan(block, s);
    const b = buildPopRushTargetPlan([...block].reverse(), s);
    expect(b).toEqual(a);
    expect(buildPopRushTargetPlan(block, seed()).sessions).not.toEqual(a.sessions);
  });

  it('не обмежує напрямок поспіль (на відміну від Catch): трапляються 3+ однакових напрямки підряд', () => {
    let seen = false;
    for (let i = 0; i < 400 && !seen; i++) {
      const d = buildPopRushTargetPlan(block, seed()).sessions.map((s) => s.direction);
      seen = d.some((x, j) => j >= 2 && x === d[j - 1] && x === d[j - 2]);
    }
    expect(seen).toBe(true);
  });

  it('вимагає рівно 5 item (§2)', () => {
    expect(() => buildPopRushTargetPlan(block.slice(0, 4), seed())).toThrow(RangeError);
  });
});

describe('popRushPlaqueSize (§6.2)', () => {
  it('auto-width із padding 24 LU, min 96×66, max 366', () => {
    expect(popRushPlaqueSize(10)).toEqual({ width: 96, height: 66 });
    expect(popRushPlaqueSize(100)).toEqual({ width: 148, height: 66 });
    expect(popRushPlaqueSize(318)).toEqual({ width: 366, height: 66 });
    expect(popRushPlaqueSize(319)).toBeNull();
  });
});

describe('PopRushWaveScheduler — інваріанти на 60 сесіях (§7, §9, §10, §14)', () => {
  const runs = Array.from({ length: 60 }, (_, i) =>
    runSession(seed(), {
      direction: i % 2 ? 'EN_TO_UA' : 'UA_TO_EN',
      // Натискаємо лише wrong — енергії без межі, тож слово триває surviveMs і проходить EXPANDED phase.
      tap: (o) => o.kind === 'wrong' && o.spawn_sequence % 3 === 0,
      energyMs: 1e9,
    }),
  );
  const spawns = runs.flatMap((r) => r.spawnSnapshots);

  it('перша wave сесії — correct base, у момент старту ACTIVE_TARGET (§9)', () => {
    for (const r of runs) {
      const first = r.spawnSnapshots[0]!.o;
      expect(first.kind).toBe('correct');
      expect(first.role).toBe('base');
      expect(first.spawnTimeMs).toBe(0);
    }
  });

  it('не більше 2 послідовних base waves без correct (§9)', () => {
    for (const r of runs) {
      let streak = 0;
      for (const { o } of r.spawnSnapshots.filter((x) => x.o.role === 'base')) {
        streak = o.kind === 'correct' ? 0 : streak + 1;
        expect(streak).toBeLessThanOrEqual(2);
      }
    }
  });

  it('extra завжди wrong; ≤ 5 активних; rect у зоні; gap ≥ 14 LU між активними (§7, §9.2)', () => {
    const z = G.spawnZone;
    for (const { o, others } of spawns) {
      if (o.role === 'extra') expect(o.kind).toBe('wrong');
      expect(others.length + 1).toBeLessThanOrEqual(P.maxActiveObjects);
      expect(o.x).toBeGreaterThanOrEqual(z.left);
      expect(o.y).toBeGreaterThanOrEqual(z.top);
      expect(o.x + o.width).toBeLessThanOrEqual(z.right);
      expect(o.y + o.height).toBeLessThanOrEqual(z.bottom);
      for (const other of others) expect(rectsTooClose(o, other, G.safetyGap)).toBe(false);
    }
  });

  it('lifetime 1.8–2.6 s (§8); розміри: піктограма 100×100, текст ≥ 96×66', () => {
    for (const { o } of spawns) {
      const life = o.expiresAtMs - o.spawnTimeMs;
      expect(life).toBeGreaterThanOrEqual(1800);
      expect(life).toBeLessThan(2600);
      if (o.modality === 'pictogram') expect([o.width, o.height]).toEqual([100, 100]);
      else {
        expect(o.width).toBeGreaterThanOrEqual(96);
        expect(o.height).toBe(66);
      }
    }
  });

  it('правильність вмісту: correct = target sense; wrong ≠ target; текст за напрямком (§9.1)', () => {
    runs.forEach((r, i) => {
      const dir = i % 2 ? 'EN_TO_UA' : 'UA_TO_EN';
      for (const { o } of r.spawnSnapshots) {
        const src = [...block, ...external, ...expandedExtra].find(
          (x) => x.sense_id === o.sense_id,
        )!;
        if (o.kind === 'correct') expect(o.sense_id).toBe(block[0]!.sense_id);
        else expect(o.sense_id).not.toBe(block[0]!.sense_id);
        if (o.modality === 'text')
          expect(o.text).toBe(
            dir === 'UA_TO_EN' ? src.english_display_form : src.ukrainian_display_form,
          );
        else expect(o.pictogram_id).toBe(src.pictogram_id);
      }
    });
  });

  it('до 10 s — лише BASE pool; EXPANDED-кандидати з’являються лише після переходу (§10)', () => {
    const expandedIds = new Set(expandedExtra.map((x) => x.sense_id));
    let afterSeen = 0;
    for (const { o, expanded } of spawns) {
      if (!expanded) expect(expandedIds.has(o.sense_id)).toBe(false);
      else if (expandedIds.has(o.sense_id)) afterSeen++;
    }
    expect(afterSeen).toBeGreaterThan(0);
  });

  it('wrong display-form не повторюється підряд; у EXPANDED — не з останніх 4 (§10)', () => {
    for (const r of runs) {
      const wrong = r.spawnSnapshots.filter((x) => x.o.kind === 'wrong');
      const key = (o: PopRushObject) =>
        o.modality === 'pictogram' ? `p:${o.pictogram_id}` : `t:${o.text}`;
      wrong.forEach((w, i) => {
        const window = w.expanded ? 4 : 1;
        const recent = wrong.slice(Math.max(0, i - window), i).map((x) => key(x.o));
        expect(recent).not.toContain(key(w.o));
      });
    }
  });

  it('однаковий wrong-вираз не стоїть на полі двічі — ні в BASE, ні в EXPANDED (N-37 п. 6, E-39)', () => {
    for (const { o, others } of spawns) {
      if (o.kind !== 'wrong') continue;
      const onField = others.filter((x) => x.kind === 'wrong').map(visible);
      expect(onField).not.toContain(visible(o));
    }
  });

  it('частка піктограм серед об’єктів із доступною піктограмою ≈ 20 % (§9.1)', () => {
    const correct = spawns.filter((x) => x.o.kind === 'correct');
    const share = correct.filter((x) => x.o.modality === 'pictogram').length / correct.length;
    expect(share).toBeGreaterThan(0.14);
    expect(share).toBeLessThan(0.26);
  });

  it('target без піктограми → лише текст', () => {
    const r = runSession(seed(), { target: { ...block[0]!, pictogram_id: null } });
    expect(
      r.spawnSnapshots.filter((x) => x.o.kind === 'correct').every((x) => x.o.modality === 'text'),
    ).toBe(true);
  });

  it('детермінований: той самий seed і ті самі дії → ті самі події', () => {
    const s = seed();
    const tap = (o: PopRushObject) => o.kind === 'correct';
    expect(runSession(s, { tap }).events).toEqual(runSession(s, { tap }).events);
  });
});

describe('PopRushWaveScheduler — defer (§9.2 п. 1, п. 5)', () => {
  it('єдиний wrong-вираз уже на полі → не дублюється: base чекає 120 мс, extra пропускається (E-39)', () => {
    let deferred = 0;
    for (let i = 0; i < 40; i++) {
      const sch = new PopRushWaveScheduler(seed(), measure);
      sch.startTarget({ ...ctxFor(block[0]!), basePool: [item(2, false)], expandedPool: [] }, 0);
      let active: PopRushObject[] = [];
      for (let now = 0; now <= 20_000; now += 20) {
        active = active.filter((o) => o.expiresAtMs > now);
        const due = now >= sch.counters.nextWaveAtMs;
        const hadWrong = active.some((o) => o.kind === 'wrong');
        const streak = sch.counters.wrongBaseStreak;
        const spawned = sch.tick(now, active, false);
        active = [...active, ...spawned];
        expect(active.filter((o) => o.kind === 'wrong').length).toBeLessThanOrEqual(1);
        if (due && spawned.length === 0 && hadWrong && active.length < P.maxActiveObjects) {
          deferred++;
          expect(sch.counters.nextWaveAtMs).toBe(now + G.deferMs);
          expect(sch.counters.wrongBaseStreak).toBe(streak);
        }
      }
    }
    expect(deferred).toBeGreaterThan(0);
  });

  it('при 5 активних wave не створюється і переноситься на 120 мс', () => {
    const sch = new PopRushWaveScheduler(seed(), measure);
    sch.startTarget(ctxFor(block[0]!), 0);
    const fake = Array.from({ length: 5 }, (_, i) => ({
      x: 0,
      y: 0,
      width: 1,
      height: 1,
      object_id: `f${i}`,
    })) as unknown as PopRushObject[];
    expect(sch.tick(0, fake, false)).toEqual([]);
    expect(sch.counters.nextWaveAtMs).toBe(120);
  });

  it('нерозміщений гарантований correct не рахується: streak не змінюється, correct повторюється після defer', () => {
    const sch = new PopRushWaveScheduler(seed(), measure);
    sch.startTarget(ctxFor(block[0]!), 0);
    // Зону повністю займає один «об'єкт» — розмістити нічого не можна.
    const z = G.spawnZone;
    const wall = [
      { x: z.left, y: z.top, width: z.right - z.left, height: z.bottom - z.top },
    ] as unknown as PopRushObject[];
    expect(sch.tick(0, wall, false)).toEqual([]);
    expect(sch.counters.nextWaveAtMs).toBe(120);
    expect(sch.counters.wrongBaseStreak).toBe(0);
    const [first] = sch.tick(120, [], false);
    expect(first!.kind).toBe('correct');
  });
});

describe('PopRushTargetEngine — таймер слова й енергія (D-32 / E-16, §5.1, §11)', () => {
  it('без натискань слово триває рівно surviveMs; залишок енергії переходить далі', () => {
    const r = runSession(seed());
    const end = r.events.at(-1)!;
    expect(end).toMatchObject({
      type: 'target_session_completed',
      at: T.surviveMs,
      correct_taps: 0,
      wrong_taps: 0,
      active_elapsed_ms: T.surviveMs,
      energy_left_ms: T.energyStartMs - T.surviveMs,
    });
    expect(r.engine.outcome).toBe('survived');
    expect(r.engine.activeObjects).toHaveLength(0);
  });

  it('correct +bonus із cap; wrong −penalty не нижче 0; натискання не подовжують слово; EXPANDED один раз', () => {
    const r = runSession(seed(), { tap: (o) => o.kind === 'correct' });
    const taps = r.events.filter((e) => e.type === 'object_tapped');
    expect(taps.length).toBeGreaterThan(0);
    for (const t of taps) {
      if (t.type !== 'object_tapped') continue;
      expect(t.energy_after_ms).toBe(
        Math.min(T.energyCapMs, t.energy_before_ms + T.correctBonusMs),
      );
    }
    const exp = r.events.filter((e) => e.type === 'distractor_pool_expanded');
    expect(exp).toHaveLength(1);
    expect(exp[0]!.at).toBe(T.distractorExpandAtMs);
    expect(r.events.at(-1)).toMatchObject({
      type: 'target_session_completed',
      active_elapsed_ms: T.surviveMs,
    });

    const w = runSession(seed(), { tap: (o) => o.kind !== 'correct' });
    for (const t of w.events) {
      if (t.type !== 'object_tapped') continue;
      expect(t.correct).toBe(false);
      expect(t.energy_after_ms).toBe(Math.max(0, t.energy_before_ms - T.wrongPenaltyMs));
    }
  });

  it('енергія закінчилась раніше за слово → energy_depleted у момент вичерпання', () => {
    const e = new PopRushTargetEngine(
      ctxFor(block[0]!),
      new PopRushWaveScheduler(seed(), measure),
      1000,
      3000,
    );
    let evs: PopRushTargetEvent[] = [];
    for (let now = 1000; !e.isEnded; now += 16) evs = e.advance(now);
    expect(e.outcome).toBe('depleted');
    expect(evs.at(-1)).toMatchObject({
      type: 'energy_depleted',
      at: 4000,
      active_elapsed_ms: 3000,
    });
    expect(e.activeObjects).toHaveLength(0);
  });

  it('енергія рівно на кінець слова — слово пройдене (нічия на користь дитини)', () => {
    const e = new PopRushTargetEngine(
      ctxFor(block[0]!),
      new PopRushWaveScheduler(seed(), measure),
      0,
      T.surviveMs,
    );
    for (let now = 0; !e.isEnded; now += 16) e.advance(now);
    expect(e.outcome).toBe('survived');
  });

  it('неправильне натискання, що обнуляє енергію, завершує гру в момент натискання', () => {
    let checked = false;
    for (let k = 0; k < 30 && !checked; k++) {
      const e = new PopRushTargetEngine(
        ctxFor(block[0]!),
        new PopRushWaveScheduler(seed(), measure),
        0,
        T.wrongPenaltyMs - 500,
      );
      for (let now = 0; now <= 400 && !e.isEnded; now += 16) {
        e.advance(now);
        const wrong = e.activeObjects.find((o) => o.kind !== 'correct');
        if (wrong && !checked) {
          e.tap(wrong.object_id, now);
          const evs = e.advance(now + 16);
          expect(evs.at(-1)).toMatchObject({ type: 'energy_depleted', at: now });
          checked = true;
        }
      }
    }
    expect(checked).toBe(true);
  });

  it('correct tap рівно в момент вичерпання енергії в тому ж кроці рятує', () => {
    let checked = false;
    for (let k = 0; k < 50 && !checked; k++) {
      const e = new PopRushTargetEngine(
        ctxFor(block[0]!),
        new PopRushWaveScheduler(seed(), measure),
        0,
        3000,
      );
      for (let now = 0; now <= 2992; now += 16) e.advance(now);
      const correct = e.activeObjects.find((o) => o.kind === 'correct' && o.expiresAtMs > 3000);
      if (!correct) continue;
      e.tap(correct.object_id, 3000);
      const evs = e.advance(3010);
      expect(evs.find((x) => x.type === 'object_tapped')).toMatchObject({
        correct: true,
        energy_before_ms: 0,
        energy_after_ms: T.correctBonusMs,
      });
      expect(e.isEnded).toBe(false);
      expect(e.energyMs).toBe(T.correctBonusMs - 10);
      checked = true;
    }
    expect(checked).toBe(true);
  });

  it('tap після кінця слова ігнорується', () => {
    const sch = new PopRushWaveScheduler(seed(), measure);
    const e = new PopRushTargetEngine(ctxFor(block[0]!), sch, 0);
    for (let now = 0; now <= T.surviveMs - 16; now += 16) e.advance(now);
    const any = e.activeObjects[0];
    if (any) e.tap(any.object_id, T.surviveMs + 5);
    const evs = e.advance(T.surviveMs + 10);
    expect(evs.some((x) => x.type === 'object_tapped')).toBe(false);
    expect(e.isEnded).toBe(true);
  });

  it('tap по об’єкту поза його життям ігнорується; повторний tap — теж', () => {
    const sch = new PopRushWaveScheduler(seed(), measure);
    const e = new PopRushTargetEngine(ctxFor(block[0]!), sch, 0);
    e.advance(0);
    const o = e.activeObjects[0]!;
    e.tap(o.object_id, 100);
    e.tap(o.object_id, 110);
    const evs = e.advance(200);
    expect(evs.filter((x) => x.type === 'object_tapped')).toHaveLength(1);
  });

  it('display: ceil(remaining × 10) / 10, після expiry 0,0 (§11)', () => {
    expect(formatPopRushRemaining(8_000)).toBe('8,0');
    expect(formatPopRushRemaining(1)).toBe('0,1');
    expect(formatPopRushRemaining(12_340)).toBe('12,4');
    expect(formatPopRushRemaining(0)).toBe('0,0');
    expect(formatPopRushRemaining(-5)).toBe('0,0');
  });
});
