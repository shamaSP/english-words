/** GAME-05 Word Wheels (Spec v1.0 §2–§17, AC-01…AC-18; ADR-0009 §2). Синтетичні fixtures. */
import { describe, expect, it } from 'vitest';
import {
  WORD_WHEELS_LAYOUT_COUNT,
  WORD_WHEELS_V1 as V,
  WordWheelsAttempt,
  WordWheelsEvidenceCollector,
  angleDiff,
  labelGeometryProblem,
  placeWheelWords,
  type GameContentItem,
} from '../src/index';

const vocab = [
  ['кіт', 'cat'],
  ['дім', 'house'],
  ['вода', 'water'],
  ['книга', 'book'],
  ['сад', 'garden'],
  ['рука', 'hand'],
  ['риба', 'fish'],
  ['хліб', 'bread'],
  ['сонце', 'sun'],
  ['двері', 'door'],
  ['нога', 'leg'],
  ['стіл', 'table'],
  ['собака', 'dog'],
] as const;
const items: GameContentItem[] = vocab.map(([ua, en], i) => ({
  learning_item_id: `li-${String(i).padStart(2, '0')}`,
  sense_id: `s-${i}`,
  english_display_form: en,
  ukrainian_display_form: ua,
  accepted_forms: [],
  pictogram_id: null,
  audio_asset_id: null,
}));
const seedOf = (n: number) => n.toString(16).padStart(16, '0');
const make = (n = 1, it = items) =>
  new WordWheelsAttempt({
    attempt_id: `ww-${n}`,
    attempt_index: 1,
    rng_seed: seedOf(n * 2654435761),
    items: it,
  });

describe('WordWheelsAttempt — топологія й старт (AC-01…AC-07)', () => {
  const attempts = Array.from({ length: 120 }, (_, i) => make(i + 1));

  it('каталог має 24 розкладки; за 120 seed використано різні layout і всі 4 дзеркалення', () => {
    expect(WORD_WHEELS_LAYOUT_COUNT).toBe(24);
    expect(new Set(attempts.map((a) => a.layoutId)).size).toBeGreaterThan(15);
    expect(new Set(attempts.map((a) => `${a.mirrorH}${a.mirrorV}`)).size).toBe(4);
  });

  it('6 рухомих кіл, 3–4 slots, статичні з 1 контактом, 10–11 контактів, d ≥ 116, ratio ≥ 0.68', () => {
    for (const a of attempts) {
      expect(a.wheels).toHaveLength(6);
      for (const w of a.wheels) {
        expect(w.slots.length).toBeGreaterThanOrEqual(3);
        expect(w.slots.length).toBeLessThanOrEqual(4);
        expect(2 * w.r).toBeGreaterThanOrEqual(116);
      }
      const ds = a.wheels.map((w) => w.r);
      expect(Math.min(...ds) / Math.max(...ds)).toBeGreaterThanOrEqual(0.68);
      expect(a.edges.length).toBeGreaterThanOrEqual(10);
      expect(a.edges.length).toBeLessThanOrEqual(11);
      for (const s of a.statics)
        expect(
          a.edges.filter((e) => e.type === 'static' && e.b === a.statics.indexOf(s)),
        ).toHaveLength(1);
      // Унікальні пари: кожна пара — рівно на одному ребрі (§2).
      expect(new Set(a.edges.map((e) => e.pair_index)).size).toBe(a.edges.length);
      expect(new Set(a.pairs.map((p) => p.sense_id)).size).toBe(a.pairs.length);
    }
  });

  it('старт: 0 aligned контактів, кожне коло ≥ 12° від кожного legal snap, не SOLVED (AC-06, AC-07)', () => {
    for (const a of attempts) {
      expect(a.alignedContactCount()).toBe(0);
      expect(a.isSolved()).toBe(false);
      a.wheels.forEach((w, i) => {
        for (const l of w.legal)
          expect(angleDiff(a.rotation(i), l)).toBeGreaterThan(V.startSnapClearance);
      });
    }
  });

  it('кожна пара — UA на одному боці й EN на іншому (§2)', () => {
    for (const a of attempts.slice(0, 20)) {
      for (const e of a.edges) {
        const sa = a.wheels[e.a]!.slots.find((s) => s.edge_id === e.edge_id)!;
        const sbLang =
          e.type === 'internal'
            ? a.wheels[e.b]!.slots.find((s) => s.edge_id === e.edge_id)!.lang
            : a.statics[e.b]!.lang;
        expect(sa.lang).not.toBe(sbLang);
      }
    }
  });

  it('детермінований за seed; новий seed — інший рівень (AC-15, AC-17)', () => {
    const x = make(77);
    const y = make(77);
    expect(x.drainEvents()).toEqual(y.drainEvents());
    expect([make(78).layoutId, make(78).initialRotations]).not.toEqual([
      x.layoutId,
      x.initialRotations,
    ]);
  });

  it('замало пар → attempt не створюється', () => {
    expect(() => make(1, items.slice(0, 9))).toThrow(/LEARN_GAME_INPUT_NOT_READY/);
  });
});

describe('snap і SOLVED (AC-08, AC-12…AC-14; ADR-0009 §2)', () => {
  it('snap ставить коло точно в legal rotation; SOLVED лише коли всі контакти правильні одночасно', () => {
    for (let n = 1; n <= 30; n++) {
      const a = make(n);
      const c = new WordWheelsEvidenceCollector(a.input.attempt_id);
      c.push(a.drainEvents());
      // Повертаємо кола до розв'язку (кут 0) по одному: SOLVED не раніше останнього.
      a.wheels.forEach((w, i) => {
        expect(a.phase).toBe('ACTIVE');
        a.setDragRotation(i, 3); // поруч із 0 — snap має дати рівно 0
        const got = a.snap(i, a.initialRotations[i]);
        expect(w.legal).toContain(got);
        expect(got).toBe(0);
      });
      expect(a.phase).toBe('SOLVED');
      const ev = a.drainEvents();
      expect(ev.filter((e) => e.type === 'game05_wheel_snap')).toHaveLength(6);
      const solved = ev.find((e) => e.type === 'game05_level_solved')!;
      expect(solved).toMatchObject({ snap_count_total: 6, layout_id: a.layoutId });
      c.push(ev);
      expect(c.all).toHaveLength(a.edges.length);
      for (const f of c.all)
        expect(f).toMatchObject({ game_id: 'GAME-05', led: 'pair', source_event: 'level_solved' });
      // Після SOLVED input нічого не змінює.
      a.setDragRotation(0, 90);
      expect(a.rotation(0)).toBe(0);
    }
  });

  it('клавіатурний крок переходить до сусіднього legal rotation', () => {
    const a = make(5);
    const before = a.rotation(0);
    const got = a.stepRotation(0, 1);
    expect(a.wheels[0]!.legal).toContain(got);
    expect(got).not.toBeCloseTo(before);
  });

  it('пауза не змінює кути (AC-18)', () => {
    const a = make(9);
    const r = a.wheels.map((_, i) => a.rotation(i));
    a.onHidden();
    a.setDragRotation(0, 123);
    expect(a.wheels.map((_, i) => a.rotation(i))).toEqual(r);
  });
});

describe('placeWheelWords (§5, §6, AC-10)', () => {
  it('слова всередині кола з inset 7 LU і без перекриття для слів типової довжини', () => {
    const a = make(3);
    for (const w of a.wheels) {
      const entries = w.slots.map((s) => ({
        angle: s.baseAngle,
        width: s.text.length * 7,
        height: 13,
      }));
      const pos = placeWheelWords(w.r, entries);
      pos.forEach((p, i) => {
        const e = entries[i]!;
        for (const [dx, dy] of [
          [-1, -1],
          [1, -1],
          [-1, 1],
          [1, 1],
        ])
          expect(
            Math.hypot(p.cx + (dx! * e.width) / 2, p.cy + (dy! * e.height) / 2),
          ).toBeLessThanOrEqual(w.r - V.wordInset + 1e-9);
        expect(p.ok).toBe(true);
      });
    }
  });
});

describe('geometry preflight підписів і пріоритет пулу (§2, §5, §6, AC-10)', () => {
  const measure = (t: string) => t.length * 6.6;
  const long: GameContentItem[] = Array.from({ length: 16 }, (_, i) => ({
    learning_item_id: `long-${String(i).padStart(2, '0')}`,
    sense_id: `long-s-${i}`,
    english_display_form: `w${i}`,
    ukrainian_display_form: `l${i}`,
    accepted_forms: [],
    pictogram_id: null,
    audio_asset_id: null,
  }));

  it('перші item пулу (активний блок) завжди в рівні; порядок пулу — пріоритет оркестратора', () => {
    // Пул 16: 5 «блокових» попереду, далі добір.
    const block = items.slice(0, 5);
    const pool = [...block, ...long.slice(0, 11)];
    for (let n = 1; n <= 30; n++) {
      const a = make(n, pool);
      const ids = new Set(a.pairs.map((p) => p.learning_item_id));
      for (const b of block) expect(ids.has(b.learning_item_id)).toBe(true);
    }
  });

  it('з виміром шрифту: за кожного legal snap слова вміщуються; статичні підписи в полі й не перекриті', () => {
    for (let n = 1; n <= 40; n++) {
      const a = new WordWheelsAttempt({
        attempt_id: `ww-g-${n}`,
        attempt_index: 1,
        rng_seed: seedOf(n * 40503),
        items,
        measureWordText: measure,
      });
      expect(labelGeometryProblem(a.wheels, a.statics, measure)).toBeNull();
      // Стартовий стан теж читається: підписи кожного кола вміщуються за стартового кута.
      a.wheels.forEach((w, wi) => {
        const entries = w.slots.map((sl) => ({
          angle: sl.baseAngle + a.rotation(wi),
          width: measure(sl.text),
          height: V.wordHeight,
        }));
        expect(placeWheelWords(w.r, entries).every((p) => p.ok)).toBe(true);
      });
      a.statics.forEach((_, i) => {
        const c = a.staticLabelPosition(i);
        expect(c.cx).toBeGreaterThan(0);
        expect(c.cx).toBeLessThan(V.boardWidth);
      });
      expect(a.wordPositions(0)).toHaveLength(a.wheels[0]!.slots.length);
    }
  });

  it('слова, що не вміщуються за жодної розкладки, → attempt не створюється (шрифт не зменшується)', () => {
    const huge = items.map((it) => ({
      ...it,
      english_display_form: 'extraordinarily',
      ukrainian_display_form: 'надзвичайнийпредовгий',
    }));
    expect(
      () =>
        new WordWheelsAttempt({
          attempt_id: 'ww-huge',
          attempt_index: 1,
          rng_seed: seedOf(7),
          items: huge,
          measureWordText: measure,
        }),
    ).toThrow(/word_wheels_label_geometry/);
  });
});

describe('підписи не вмістилися з випадкових спроб → слова перепризначаються, задовгі замінюються (§2, §6)', () => {
  const item = ([en, ua]: readonly [string, string]): GameContentItem => ({
    learning_item_id: `li-${en}`,
    sense_id: `s-${en}`,
    english_display_form: en,
    ukrainian_display_form: ua,
    accepted_forms: [],
    pictogram_id: null,
    audio_asset_id: null,
  });
  // Слова блоку з `game-input.stage1.json`, на яких гра іноді не запускалася в `live-games.test.tsx`, і ширина jsdom.
  const stage1 = (
    [
      ['motorbike', 'мотоцикл'],
      ['bear', 'ведмідь'],
      ['drum', 'барабан'],
      ['basketball', 'баскетбол'],
      ['finger', 'палець'],
      ['jeans', 'джинси'],
      ['nose', 'ніс'],
      ['hair', 'волосся'],
      ['toilet', 'туалет'],
      ['desk', 'парта'],
      ['salad', 'салат'],
      ['rice', 'рис'],
      ['chocolate', 'шоколад'],
      ['plane', 'літак'],
      ['lemon', 'лимон'],
    ] as const
  ).map(item);
  // Блок із п'яти найдовших термінів дизайну бази (E-32: у блоці може бути кілька термінів).
  const design = (
    [
      ['usability', 'зручність використання'],
      ['graphic designer', 'графічний дизайнер'],
      ['resolution', 'роздільна здатність'],
      ['minimal', 'мінімалістичний'],
      ['horizontal', 'горизонтальний'],
    ] as const
  ).map(item);
  const jsdomWidth = (t: string) => t.length * 7;
  /** Блок термінів — виміряні ширини справжнього Inter 600, 11 px; решта слів — середні 6,2 LU на знак. */
  const measured: Record<string, number> = {
    usability: 46,
    'зручність використання': 134,
    'graphic designer': 90,
    'графічний дизайнер': 112,
    resolution: 54,
    'роздільна здатність': 111,
    minimal: 42,
    мінімалістичний: 92,
    horizontal: 54,
    горизонтальний: 89,
  };
  const interWidth = (t: string) => measured[t] ?? Math.ceil(t.length * 6.2);
  const start = (
    seed: string,
    pool: readonly GameContentItem[],
    protectedCount?: number,
    measureWordText = jsdomWidth,
  ) =>
    new WordWheelsAttempt({
      attempt_id: `ww-r-${seed}`,
      attempt_index: 1,
      rng_seed: seed,
      items: pool,
      measureWordText,
      ...(protectedCount === undefined ? {} : { protected_item_count: protectedCount }),
    });
  const check = (a: WordWheelsAttempt, block: readonly GameContentItem[]) => {
    expect(labelGeometryProblem(a.wheels, a.statics, a.input.measureWordText!)).toBeNull();
    const ids = a.pairs.map((p) => p.learning_item_id);
    expect(new Set(ids).size).toBe(a.edges.length);
    for (const b of block) expect(ids).toContain(b.learning_item_id);
    expect(new Set(a.edges.map((e) => e.pair_index)).size).toBe(a.edges.length);
    // Рівень розв'язний: за повороту 0 усі контакти правильні (UA ↔ EN тієї самої пари).
    a.wheels.forEach((_, i) => a.setDragRotation(i, 0));
    expect(a.isSolved()).toBe(true);
  };

  it.each([3, 8, 14, 15, 19, 30, 32, 39, 42, 43])(
    'seed %i, що давав word_wheels_label_geometry, тепер запускається',
    (n) => check(start(seedOf(n), stage1, 3), stage1.slice(0, 3)),
  );

  it('80 seed × слова Stage 1 і блок довгих термінів: жодної відмови, слова блоку завжди в рівні', () => {
    for (let n = 1; n <= 80; n++) check(start(seedOf(n), stage1, 3), stage1.slice(0, 3));
    for (let n = 1; n <= 25; n++)
      check(start(seedOf(n), [...design, ...stage1], 5, interWidth), design);
  }, 20_000);

  it('той самий seed → той самий рівень і після перепризначення (AC-17)', () => {
    expect(start(seedOf(3), stage1, 3).drainEvents()).toEqual(
      start(seedOf(3), stage1, 3).drainEvents(),
    );
  });

  it('ще не введене слово не замінює побачене: добору рівно стільки, скільки бракує до 10–11 пар', () => {
    for (let n = 1; n <= 40; n++) {
      const seen = 9;
      const a = new WordWheelsAttempt({
        attempt_id: `ww-i-${n}`,
        attempt_index: 1,
        rng_seed: seedOf(n),
        items: stage1,
        measureWordText: jsdomWidth,
        protected_item_count: 5,
        introduced_item_count: seen,
      });
      const fresh = new Set(stage1.slice(seen).map((i) => i.learning_item_id));
      expect(a.pairs.filter((p) => fresh.has(p.learning_item_id))).toHaveLength(
        a.edges.length - seen,
      );
    }
  });

  it('слово, що не вміщується ніде: з добору — замінюється; зі слів блоку — рівень не створюється', () => {
    const huge = item(['extraordinarily long', 'надзвичайнийпредовгийпідпис']);
    const pool = [...stage1.slice(0, 5), huge, ...stage1.slice(5)];
    const a = start(seedOf(1), pool, 5);
    check(a, stage1.slice(0, 5));
    expect(a.pairs.map((p) => p.learning_item_id)).not.toContain(huge.learning_item_id);
    expect(() => start(seedOf(1), pool, 6)).toThrow(/word_wheels_label_geometry/);
    // Без `protected_item_count` жодне слово не замінюється мовчки.
    expect(() => start(seedOf(1), pool)).toThrow(/word_wheels_label_geometry/);
  });
});
