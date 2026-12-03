/** GAME-01 Catch: fair spawn scheduler v1 (Catch Spec v1.5 §4.1–4.4, §6–§6.5, §13, §14). Синтетичні fixtures. */
import { describe, expect, it } from 'vitest';
import {
  CATCH_GEOMETRY as G,
  CatchSpawnScheduler,
  buildCatchRoundPlan,
  createRngSeedHex,
  objectCenterY,
  type CatchFallingObject,
  type GameContentItem,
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
const targets = [1, 2, 3, 4, 5].map((n) => item(n));
const pool = Array.from({ length: 12 }, (_, i) => item(10 + i, i % 2 === 0));
/** Підстановка вимірювання: 11 LU на символ (у продукті — реальний шрифт). */
const measure = (t: string) => t.length * 11;

let c = 0;
const seed = (): string =>
  createRngSeedHex((b) => {
    c++;
    for (let i = 0; i < b.length; i++) b[i] = (c * 2654435761 + i * 97 + (c >> 3)) & 0xff;
  });

interface Spawn {
  o: CatchFallingObject;
  active: CatchFallingObject[];
  now: number;
}

/** Симуляція раундів фіксованим кроком 16 мс; об'єкт виходить з active у момент crossing (Catch §4.4). */
function simulate(s: string, opts: { roundMs?: number; items?: GameContentItem[] } = {}) {
  const items = opts.items ?? targets;
  const plan = buildCatchRoundPlan(items, s);
  const sch = new CatchSpawnScheduler(s, measure);
  const spawns: Spawn[] = [];
  let now = 0;
  for (const r of plan.rounds) {
    const target = items.find((i) => i.learning_item_id === r.learning_item_id)!;
    sch.startRound(
      { round_index: r.round_index, direction: r.direction, target, distractorPool: pool },
      now,
    );
    let active: CatchFallingObject[] = [];
    const end = now + (opts.roundMs ?? 30_000);
    for (; now < end; now += 16) {
      active = active.filter((o) => o.crossingTimeMs > now);
      const o = sch.tick(now, active);
      if (o) {
        spawns.push({ o, active: [...active], now });
        active.push(o);
      }
    }
    // Раунд закінчено: активні об'єкти зникають разом із раундом.
  }
  return { plan, spawns };
}

describe('CatchSpawnScheduler — інваріанти на 40 attempt × 10 раундів', () => {
  const runs = Array.from({ length: 40 }, () => simulate(seed()));
  const all = runs.flatMap((r) => r.spawns);

  it('створює об’єкти й монотонний spawn_sequence (§4.1)', () => {
    expect(all.length).toBeGreaterThan(10_000);
    for (const r of runs) {
      r.spawns.forEach((s, i) => expect(s.o.spawn_sequence).toBe(i + 1));
    }
  });

  it('жодної бомби серед перших 3 спавнів раунду (§6.5)', () => {
    for (const r of runs) {
      const byRound = new Map<number, CatchFallingObject[]>();
      for (const s of r.spawns)
        byRound.set(s.o.round_index, [...(byRound.get(s.o.round_index) ?? []), s.o]);
      for (const list of byRound.values())
        expect(list.slice(0, 3).some((o) => o.kind === 'bomb')).toBe(false);
    }
  });

  it('максимум 1 активна бомба і ≥ 5 non-bomb між бомбами (§6.5)', () => {
    for (const r of runs) {
      let sinceBomb = Infinity;
      for (const s of r.spawns) {
        if (s.o.kind === 'bomb') {
          expect(s.active.some((o) => o.kind === 'bomb')).toBe(false);
          expect(sinceBomb).toBeGreaterThanOrEqual(5);
          sinceBomb = 0;
        } else sinceBomb++;
      }
    }
  });

  it('не більше 3 wrong non-bomb поспіль (§6.5)', () => {
    for (const r of runs) {
      let wrong = 0;
      for (const s of r.spawns) {
        if (s.o.kind === 'bomb') continue;
        wrong = s.o.kind === 'wrong' ? wrong + 1 : 0;
        expect(wrong).toBeLessThanOrEqual(3);
      }
    }
  });

  it('не більше 5 активних об’єктів у момент спавну (§6.4)', () => {
    for (const s of all) expect(s.active.length).toBeLessThan(5);
  });

  it('safe bounds X, spawnCenterY і crossing time за physics profile (§4.2, §4.4)', () => {
    for (const { o } of all) {
      expect(o.centerX).toBeGreaterThanOrEqual(16 + o.visualWidth / 2);
      expect(o.centerX).toBeLessThanOrEqual(374 - o.visualWidth / 2);
      expect(o.spawnCenterY).toBe(-8 - o.visualHeight / 2);
      expect(o.speedLuPerS).toBeGreaterThanOrEqual(105);
      expect(o.speedLuPerS).toBeLessThan(200);
      expect(o.crossingTimeMs).toBeCloseTo(
        o.spawnTimeMs + ((550 - o.spawnCenterY) / o.speedLuPerS) * 1000,
        6,
      );
      expect(objectCenterY(o, o.crossingTimeMs)).toBeCloseTo(G.catchLineY, 6);
      expect(o.visualHeight).toBe(o.modality === 'text' ? 28 : 72);
    }
  });

  it('у верхній зоні немає перекриття з 8 LU запасом (§6.5)', () => {
    for (const { o, active, now } of all) {
      for (const a of active) {
        const ay = objectCenterY(a, now);
        if (ay + a.visualHeight / 2 > G.upperZoneBottom) continue;
        const sepX = Math.abs(o.centerX - a.centerX) >= (o.visualWidth + a.visualWidth) / 2 + 8;
        const sepY = Math.abs(o.spawnCenterY - ay) >= (o.visualHeight + a.visualHeight) / 2 + 8;
        expect(sepX || sepY).toBe(true);
      }
    }
  });

  it('для горизонтально перекривних траєкторій — arrival gap ≥ 300 мс і без зіткнення boxes (§6.5)', () => {
    for (const { o, active } of all) {
      for (const a of active) {
        if (Math.abs(o.centerX - a.centerX) >= (o.visualWidth + a.visualWidth) / 2) continue;
        expect(o.crossingTimeMs - a.crossingTimeMs).toBeGreaterThanOrEqual(300 - 1e-6);
        // Відстань між центрами лінійна в часі: краї інтервалу й середина.
        for (const t of [o.spawnTimeMs, (o.spawnTimeMs + a.crossingTimeMs) / 2, a.crossingTimeMs]) {
          expect(objectCenterY(a, t) - objectCenterY(o, t)).toBeGreaterThanOrEqual(
            (o.visualHeight + a.visualHeight) / 2 - 1e-6,
          );
        }
      }
    }
  });

  it('інтервал між успішними спавнами не менший за 650 мс (§6.4)', () => {
    for (const r of runs) {
      for (let i = 1; i < r.spawns.length; i++) {
        const a = r.spawns[i - 1]!.o;
        const b = r.spawns[i]!.o;
        if (a.round_index === b.round_index)
          expect(b.spawnTimeMs - a.spawnTimeMs).toBeGreaterThanOrEqual(650 - 16);
      }
    }
  });

  it('вміст: correct — target раунду, wrong — дистрактор, текст мовою цілі напрямку (§3, §6)', () => {
    for (const r of runs) {
      for (const { o } of r.spawns) {
        const round = r.plan.rounds[o.round_index - 1]!;
        if (o.kind === 'bomb') {
          expect(o.learning_item_id).toBeNull();
          continue;
        }
        if (o.kind === 'correct') expect(o.learning_item_id).toBe(round.learning_item_id);
        else expect(targets.some((t) => t.learning_item_id === o.learning_item_id)).toBe(false);
        if (o.modality === 'text') {
          const src = [...targets, ...pool].find((i) => i.learning_item_id === o.learning_item_id)!;
          expect(o.text).toBe(
            round.direction === 'UA_TO_EN' ? src.english_display_form : src.ukrainian_display_form,
          );
        } else {
          expect(o.pictogram_id).toBeTruthy();
        }
      }
    }
  });

  it('частоти близькі до Default Balance Profile v1 (§6.2–6.4)', () => {
    const withDir = runs.flatMap((r) =>
      r.spawns.map((sp) => ({ ...sp, dir: r.plan.rounds[sp.o.round_index - 1]!.direction })),
    );
    const corr = (d: string) => withDir.filter((x) => x.o.kind === 'correct' && x.dir === d);
    const share = (xs: Spawn[]) =>
      xs.filter((s) => s.o.modality === 'pictogram').length / xs.length;
    expect(share(corr('UA_TO_EN'))).toBeGreaterThan(0.03);
    expect(share(corr('UA_TO_EN'))).toBeLessThan(0.07);
    expect(share(corr('EN_TO_UA'))).toBeGreaterThan(0.45);
    expect(share(corr('EN_TO_UA'))).toBeLessThan(0.55);
    const nonBomb = all.filter((s) => s.o.kind !== 'bomb');
    const correctShare = nonBomb.filter((s) => s.o.kind === 'correct').length / nonBomb.length;
    // 38% базово + примусові correct після 3 wrong → трохи вище.
    expect(correctShare).toBeGreaterThan(0.38);
    expect(correctShare).toBeLessThan(0.48);
  });
});

describe('CatchSpawnScheduler — детермінізм і модальність', () => {
  it('той самий seed → ті самі об’єкти (replay, §3.1)', () => {
    const s = 'a1b2c3d4e5f60718';
    expect(simulate(s, { roundMs: 8000 }).spawns.map((x) => x.o)).toEqual(
      simulate(s, { roundMs: 8000 }).spawns.map((x) => x.o),
    );
  });

  it('регресійний знімок перших об’єктів (фіксує поведінку spawn_scheduler_version = 1)', () => {
    const first = simulate('0123456789abcdef', { roundMs: 6000 })
      .spawns.slice(0, 6)
      .map(({ o }) => [
        o.kind,
        o.modality,
        o.learning_item_id,
        o.centerX.toFixed(3),
        o.speedLuPerS.toFixed(3),
        o.spawnTimeMs,
      ]);
    expect(first).toMatchInlineSnapshot(`
      [
        [
          "correct",
          "text",
          "li-01",
          "235.124",
          "186.176",
          944,
        ],
        [
          "correct",
          "text",
          "li-01",
          "224.278",
          "129.515",
          2192,
        ],
        [
          "wrong",
          "text",
          "li-16",
          "81.016",
          "151.090",
          3152,
        ],
        [
          "wrong",
          "pictogram",
          "li-12",
          "125.431",
          "151.723",
          3920,
        ],
        [
          "correct",
          "text",
          "li-01",
          "180.856",
          "188.471",
          5200,
        ],
        [
          "correct",
          "pictogram",
          "li-03",
          "159.504",
          "160.681",
          6912,
        ],
      ]
    `);
  });

  it('без pictogram_id правильна ціль завжди текст (§6.2, §6.3)', () => {
    const noPic = [1, 2, 3, 4, 5].map((n) => item(n, false));
    const { spawns } = simulate('0123456789abcdef', { items: noPic });
    const correct = spawns.filter((s) => s.o.kind === 'correct');
    expect(correct.length).toBeGreaterThan(50);
    expect(correct.every((s) => s.o.modality === 'text')).toBe(true);
  });

  it('wrong-піктограма ніколи не збігається з піктограмою target', () => {
    const shared = pool.map((p, i) => (i === 0 ? { ...p, pictogram_id: 'p-1' } : p));
    const sch = new CatchSpawnScheduler('ffffffffffffffff', measure);
    sch.startRound(
      { round_index: 1, direction: 'EN_TO_UA', target: targets[0]!, distractorPool: shared },
      0,
    );
    let active: CatchFallingObject[] = [];
    for (let now = 0; now < 120_000; now += 16) {
      active = active.filter((o) => o.crossingTimeMs > now);
      const o = sch.tick(now, active);
      if (o) {
        active.push(o);
        if (o.kind === 'wrong' && o.modality === 'pictogram')
          expect(o.pictogram_id).not.toBe('p-1');
      }
    }
  });

  it('порожній відфільтрований пул дистракторів — помилка (preflight мав відсіяти)', () => {
    const sch = new CatchSpawnScheduler('0123456789abcdef', measure);
    expect(() =>
      sch.startRound(
        {
          round_index: 1,
          direction: 'UA_TO_EN',
          target: targets[0]!,
          distractorPool: [targets[0]!],
        },
        0,
      ),
    ).toThrow('DISTRACTOR_POOL_INSUFFICIENT');
  });

  it('до startRound() tick() не працює', () => {
    expect(() => new CatchSpawnScheduler('0123456789abcdef', measure).tick(0, [])).toThrow();
  });
});
