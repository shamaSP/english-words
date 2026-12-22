/** GAME-03 Lane Runner (Spec v1.0 §2–§15, ADR-0009 §2, §4, §5). Синтетичні fixtures. */
import { describe, expect, it } from 'vitest';
import {
  LANE_RUNNER_ENDLESS,
  LANE_RUNNER_V1,
  LANE_CENTERS,
  LANE_RUNNER_V1 as V,
  LaneRunnerAttempt,
  LaneRunnerEvidenceCollector,
  difficultyTier,
  isValidTypoDistractor,
  laneRunnerEligibility,
  nearestLane,
  speedMultiplier,
  typoCandidates,
  type LaneRunnerEvent,
  type LaneRunnerItem,
} from '../src/index';

const words = [
  ['cat', 'кіт'],
  ['dog', 'собака'],
  ['sun', 'сонце'],
  ['tree', 'дерево'],
  ['milk', 'молоко'],
  ['house', 'будинок'],
  ['apple', 'яблуко'],
  ['window', 'вікно'],
  ['garden', 'сад'],
  ['teacher', 'вчитель'],
  ['kitchen', 'кухня'],
  ['elephant', 'слон'],
  ['mountain', 'гора'],
] as const;
const items: LaneRunnerItem[] = words.map(([en, ua], i) => ({
  learning_item_id: `li-${String(i).padStart(2, '0')}`,
  sense_id: `s-${i}`,
  english_display_form: en,
  ukrainian_display_form: ua,
  accepted_forms: [],
  pictogram_id: null,
  audio_asset_id: null,
  source_bucket: i < 10 ? 'new_today' : 'known',
}));
const lexicon = new Set(['cot', 'cut', 'sin', 'son', 'bog', 'log', 'tee', 'mile']);
const make = (seed = '0123456789abcdef', it = items) =>
  new LaneRunnerAttempt({
    attempt_id: `lr-${seed}`,
    attempt_index: 1,
    rng_seed: seed,
    items: it,
    measurePlaqueText: (t) => t.length * 9,
    fitsTargetCard: (t) => t.length <= 14,
    isRealWord: (w) => lexicon.has(w.toLowerCase()),
  });

type Bot = (a: LaneRunnerAttempt) => void;
/** Ідеальний гравець: завжди обирає correct lane активного gate. */
const perfect: Bot = (a) => {
  const g = a.activeGate;
  if (g && a.targetLane !== g.correct_lane) a.selectLane(g.correct_lane);
};
/** Завжди обирає неправильну lane. */
const wrong: Bot = (a) => {
  const g = a.activeGate;
  if (g) {
    const bad = g.correct_lane === 0 ? 1 : 0;
    if (a.targetLane !== bad) a.selectLane(bad);
  }
};

function run(
  a: LaneRunnerAttempt,
  bot: Bot | null,
  opts: { maxMs?: number; until?: () => boolean } = {},
) {
  const log: LaneRunnerEvent[] = [...a.drainEvents()];
  for (
    let t = 0;
    t <= (opts.maxMs ?? 3_600_000) && a.phase !== 'GAME_OVER' && !(opts.until?.() ?? false);
    t += 16
  ) {
    bot?.(a);
    log.push(...a.frame(t));
  }
  return log;
}

describe('typo-ruleset-v1 (§3)', () => {
  it('кожен кандидат — 1–2 внутрішні заміни; перша/остання літери й довжина незмінні', () => {
    for (const it of items) {
      const { oneLetter, twoLetter } = typoCandidates(it, (w) => lexicon.has(w));
      for (const w of oneLetter)
        expect(isValidTypoDistractor(it.english_display_form, w)).toBe(true);
      for (const w of twoLetter)
        expect(isValidTypoDistractor(it.english_display_form, w)).toBe(true);
      if (it.english_display_form.length === 3) expect(twoLetter).toHaveLength(0);
    }
  });

  it('CAR → COR допустимо; BAR / CAT / CR / CARS — ні', () => {
    expect(isValidTypoDistractor('car', 'cor')).toBe(true);
    expect(isValidTypoDistractor('car', 'bar')).toBe(false);
    expect(isValidTypoDistractor('car', 'cat')).toBe(false);
    expect(isValidTypoDistractor('car', 'cr')).toBe(false);
    expect(isValidTypoDistractor('cars', 'carss')).toBe(false);
    expect(isValidTypoDistractor('house', 'hoose')).toBe(true);
    expect(isValidTypoDistractor('house', 'haasa')).toBe(false); // остання змінена
    expect(isValidTypoDistractor('house', 'haase')).toBe(true); // дві внутрішні
    expect(isValidTypoDistractor('house', 'haaze')).toBe(false); // три внутрішні
  });

  it('semantic safety: лексикон і accepted forms відкидаються', () => {
    const cat = typoCandidates(items[0]!, (w) => lexicon.has(w));
    expect(cat.oneLetter).not.toContain('cot');
    expect(cat.oneLetter).not.toContain('cut');
    const withAccepted = typoCandidates({
      ...items[0]!,
      accepted_forms: [{ lang: 'en', value: 'cet' }],
    });
    expect(withAccepted.oneLetter).not.toContain('cet');
  });
});

describe('eligibility і pool (§2.2, ADR-0009 §5)', () => {
  it('відкидає форми поза 3–8 літер, задовгі за шириною, UA поза card', () => {
    const bad: LaneRunnerItem[] = [
      { ...items[0]!, learning_item_id: 'x1', english_display_form: 'ox' },
      { ...items[0]!, learning_item_id: 'x2', english_display_form: 'hospitals' },
      { ...items[0]!, learning_item_id: 'x3', english_display_form: 'ice cream' },
      { ...items[0]!, learning_item_id: 'x4', ukrainian_display_form: 'дуже-дуже довга назва' },
    ];
    const r = laneRunnerEligibility({
      items: bad,
      measurePlaqueText: (t) => t.length * 9,
      fitsTargetCard: (t) => t.length <= 14,
    });
    expect(r.eligible).toHaveLength(0);
    expect(r.rejected.map((x) => x.reason)).toEqual([
      'en_form',
      'en_form',
      'en_form',
      'ua_target_card',
    ]);
  });

  it('менше 3 eligible item → attempt не створюється; 3 — достатньо (D-30)', () => {
    expect(() => make('0123456789abcdef', items.slice(0, 2))).toThrow(/LEARN_GAME_INPUT_NOT_READY/);
    expect(() => make('0123456789abcdef', items.slice(0, 4))).not.toThrow();
  });
});

describe('розділ «Ігри»: слова без пасток (QA 01.12.2026)', () => {
  // Як у клієнті «Ігор» для нового слова (D-43): жодна форма не є безпечною пасткою.
  const noTypos = {
    items: items.slice(0, 5),
    measurePlaqueText: (t: string) => t.length * 9,
    fitsTargetCard: (t: string) => t.length <= 14,
    isRealWord: () => true,
  };

  it('навчання: без пасток слово не береться (GAME-03 §3 без змін)', () => {
    const r = laneRunnerEligibility(noTypos);
    expect(r.eligible).toHaveLength(0);
    expect(new Set(r.rejected.map((x) => x.reason))).toEqual(new Set(['typo_generation']));
  });

  it('«Ігри»: distractors — інші слова пулу, без форми й перекладу цілі', () => {
    const twin: LaneRunnerItem = {
      ...items[1]!,
      learning_item_id: 'li-twin',
      english_display_form: 'hound',
      ukrainian_display_form: 'собака',
    };
    const r = laneRunnerEligibility({
      ...noTypos,
      items: [...items.slice(0, 5), twin],
      endless: true,
    });
    expect(r.rejected).toHaveLength(0);
    const dog = r.eligible.find((e) => e.item.english_display_form === 'dog')!;
    expect(dog.one).toEqual(['cat', 'milk', 'sun', 'tree']);
    expect(dog.two).toEqual([]);
  });

  it('«Ігри»: гра стартує, у воротах лише справжні слова пулу і рівно одна правильна відповідь', () => {
    const a = new LaneRunnerAttempt({
      ...noTypos,
      attempt_id: 'lr-arcade',
      attempt_index: 1,
      rng_seed: '0123456789abcdef',
      endless: true,
    });
    const forms = new Set(items.slice(0, 5).map((i) => i.english_display_form));
    const g = a.activeGate!;
    expect(g.options.every((o) => forms.has(o))).toBe(true);
    expect(g.options.filter((o) => o === g.correct_en)).toHaveLength(1);
  });

  it('«Ігри»: слово з пастками далі отримує пастки, а не інші слова', () => {
    const r = laneRunnerEligibility({
      items: items.slice(0, 5),
      measurePlaqueText: (t) => t.length * 9,
      fitsTargetCard: (t) => t.length <= 14,
      isRealWord: (w) => lexicon.has(w.toLowerCase()),
      endless: true,
    });
    const tree = r.eligible.find((e) => e.item.english_display_form === 'tree')!;
    expect(tree.one.every((w) => w.length === 4 && w.startsWith('t') && w.endsWith('e'))).toBe(
      true,
    );
  });
});

describe('криві й геометрія (§4.2, §5, §5.1, §6.3)', () => {
  it('tiers: межі 80 / 160 / 240 / 340 / 460; 3 lanes лише з 240 m', () => {
    expect(
      [0, 79.99, 80, 159.99, 160, 239.99, 240, 339.99, 340, 459.99, 460, 900].map(
        (d) => difficultyTier(d).tier,
      ),
    ).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6]);
    expect(difficultyTier(239.99).lanes).toBe(2);
    expect(difficultyTier(240).lanes).toBe(3);
  });

  it('швидкість 77 → 92.4 LU/s на 300 m і не більше 120 %', () => {
    expect(V.baseGateSpeed * speedMultiplier(0)).toBe(77);
    expect(V.baseGateSpeed * speedMultiplier(150)).toBeCloseTo(84.7);
    expect(V.baseGateSpeed * speedMultiplier(300)).toBeCloseTo(92.4);
    expect(V.baseGateSpeed * speedMultiplier(5000)).toBeCloseTo(92.4);
  });

  it('nearest lane; рівна відстань → нижчий індекс', () => {
    expect(nearestLane(195, LANE_CENTERS[2])).toBe(0);
    expect(nearestLane(196, LANE_CENTERS[2])).toBe(1);
    expect(nearestLane(130, LANE_CENTERS[3])).toBe(0);
    expect(nearestLane(260, LANE_CENTERS[3])).toBe(2);
  });
});

describe('LaneRunnerAttempt (§6–§10, §14)', () => {
  it('ідеальний гравець: gate рухаються безперервно, один resolve на crossing, 3 lanes лише після 240 m', () => {
    const a = make();
    const log = run(a, perfect, { until: () => a.distanceM > 520 });
    const spawned = log.filter((e) => e.type === 'lane_runner_gate_spawned');
    const resolved = log.filter((e) => e.type === 'lane_runner_gate_resolved');
    expect(resolved.every((e) => e.type === 'lane_runner_gate_resolved' && e.correct)).toBe(true);
    // Кожен spawned gate (крім останнього, ще в дорозі) resolve-нувся рівно раз.
    const ids = resolved.map((e) => (e.type === 'lane_runner_gate_resolved' ? e.gate_id : ''));
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThanOrEqual(spawned.length - 1);
    for (const e of spawned) {
      if (e.type !== 'lane_runner_gate_spawned') continue;
      const g = e.gate;
      expect(g.lane_count).toBe(g.spawn_distance_m >= 240 ? 3 : 2);
      expect(g.difficulty_tier).toBe(difficultyTier(g.spawn_distance_m).tier);
      expect(g.options[g.correct_lane]).toBe(g.correct_en);
      const wrongs = g.options.filter((_, i) => i !== g.correct_lane);
      expect(new Set(wrongs).size).toBe(wrongs.length);
      for (const w of wrongs) expect(isValidTypoDistractor(g.correct_en, w)).toBe(true);
    }
    // Немає двох однакових EN-форм поспіль (§2.1).
    const ens = spawned.map((e) =>
      e.type === 'lane_runner_gate_spawned' ? e.gate.correct_en : '',
    );
    ens.forEach((w, i) => i > 0 && expect(w).not.toBe(ens[i - 1]));
    // Не більше одного unresolved gate.
    expect(a.gates.filter((g) => !g.resolved).length).toBe(1);
  });

  it('дистанція: 8 m/s активного часу; пауза заморожує gate, runner і дистанцію (§7, §10)', () => {
    const a = make();
    run(a, null, { maxMs: 2000 });
    const d = a.distanceM;
    expect(d).toBeCloseTo(16, 0);
    const y = a.gates[0]!.y;
    a.onHidden();
    for (let t = 2016; t < 5000; t += 16) a.frame(t);
    expect(a.distanceM).toBe(d);
    expect(a.gates[0]!.y).toBe(y);
    a.resume();
    for (let t = 5000; t < 5100; t += 16) a.frame(t);
    expect(a.distanceM).toBeGreaterThan(d);
    expect(a.distanceM - d).toBeLessThan(1);
  });

  it('runner рухається 520 LU/s без teleport (§6.3)', () => {
    const a = make();
    a.drainEvents();
    a.frame(0);
    a.selectLane(1);
    const xs: number[] = [];
    for (let t = 16; t <= 400; t += 16) {
      a.frame(t);
      xs.push(a.runnerX);
    }
    for (let i = 1; i < xs.length; i++)
      expect(xs[i]! - xs[i - 1]!).toBeLessThanOrEqual((520 * 16.67) / 1000 + 1e-9);
    expect(xs.at(-1)).toBe(260);
  });

  it('D-60: шоста помилка → GAME_OVER_PENDING → GAME_OVER; final distance — у її crossing (§7, §8, §9)', () => {
    const a = make('fedcba9876543210');
    const log = run(a, wrong);
    expect(a.phase).toBe('GAME_OVER');
    const errs = log.filter((e) => e.type === 'lane_runner_error_recorded');
    expect(errs.map((e) => (e.type === 'lane_runner_error_recorded' ? e.error_index : 0))).toEqual([
      1, 2, 3, 4, 5, 6,
    ]);
    const last = errs[5]!;
    const over = log.find((e) => e.type === 'lane_runner_game_over')!;
    if (last.type !== 'lane_runner_error_recorded' || over.type !== 'lane_runner_game_over')
      throw new Error();
    expect(over.final_distance_m).toBe(last.distance_m);
    expect(a.distanceM).toBe(last.distance_m);
    expect(over.at - last.at).toBeCloseTo(V.gameOverPendingMs, 5);
    expect(over).toMatchObject({
      total_errors: 6,
      outcome: 'failed',
      failure_reason: 'no_progress',
    });
    // Після останньої помилки нових gate немає.
    const lastSpawn = log.filter((e) => e.type === 'lane_runner_gate_spawned').at(-1)!;
    expect(lastSpawn.at).toBeLessThan(last.at);
    expect(a.mistakes.reduce((s, m) => s + m.count, 0)).toBe(6);
    for (const m of a.mistakes) expect(m.correct_en).toBeTruthy();
  });

  it('детермінований: той самий seed і дії → ті самі gate', () => {
    const spawns = (a: LaneRunnerAttempt) =>
      run(a, perfect, { maxMs: 60_000 })
        .filter((e) => e.type === 'lane_runner_gate_spawned')
        .map((e) => JSON.stringify(e));
    expect(spawns(make('00000000deadbeef'))).toEqual(spawns(make('00000000deadbeef')));
    expect(spawns(make('00000000deadbeef'))).not.toEqual(spawns(make('1111222233334444')));
  });
});

describe('Lane Runner безкінечний забіг (D-49)', () => {
  it('endless: фінішу немає, швидкість росте до ×1.6 на 1 000 м', () => {
    const a = new LaneRunnerAttempt({
      attempt_id: 'lr-endless',
      attempt_index: 1,
      rng_seed: '0123456789abcdef',
      items,
      measurePlaqueText: (t) => t.length * 9,
      fitsTargetCard: (t) => t.length <= 14,
      isRealWord: (w) => lexicon.has(w.toLowerCase()),
      endless: true,
    });
    run(a, perfect, { until: () => a.distanceM >= 1_050, maxMs: 200_000 });
    expect(a.phase).not.toBe('GAME_OVER');
    expect(a.finished).toBe(false);
    expect(a.distanceM).toBeGreaterThan(1_000);
    expect(a.speedMultiplier).toBeCloseTo(LANE_RUNNER_ENDLESS.maxSpeedMultiplier, 5);
    // Рекорди — за старим правилом: три помилки (D-60 стосується лише навчання).
    expect(a.errorLimit).toBe(3);
    expect(speedMultiplier(500, true)).toBeCloseTo(1.3, 5);
    expect(speedMultiplier(500)).toBeCloseTo(1.2, 5);
  });
});

describe('Lane Runner фініш (D-36; D-58 — 1 000 м)', () => {
  it('ідеальний гравець доходить до 1 000 м → GAME_OVER finished, outcome completed; ворота після фінішу не вирішуються', () => {
    const a = make();
    const log = run(a, perfect);
    expect(a.finished).toBe(true);
    expect(a.distanceM).toBe(LANE_RUNNER_V1.finishDistanceM);
    const over = log.find((e) => e.type === 'lane_runner_game_over')!;
    expect(over).toMatchObject({
      finished: true,
      outcome: 'completed',
      final_distance_m: 1000,
      total_errors: 0,
    });
    const finishAt = log.find(
      (e) => e.type === 'phase_changed' && e.phase === 'GAME_OVER_PENDING',
    )!.at;
    expect(
      log.filter((e) => e.type === 'lane_runner_gate_resolved' && e.at > finishAt),
    ).toHaveLength(0);
    // D-58: ≈ 2 хв активного часу (було ≈ 50 с на 400 м).
    expect(over.at).toBeGreaterThan(90_000);
    expect(over.at).toBeLessThan(150_000);
  });

  it('шість помилок до фінішу — звичайний GAME OVER без finished', () => {
    const a = make();
    const log = run(a, wrong);
    expect(log.find((e) => e.type === 'lane_runner_game_over')).toMatchObject({
      finished: false,
      total_errors: 6,
    });
  });

  it('D-60: п’ять помилок не завершують гру — до фінішу можна добігти', () => {
    const a = make();
    const bot: Bot = (x) => {
      const g = x.activeGate;
      if (!g) return;
      const lane = x.errorCount >= 5 ? g.correct_lane : g.correct_lane === 0 ? 1 : 0;
      if (x.targetLane !== lane) x.selectLane(lane);
    };
    const log = run(a, bot);
    expect(log.find((e) => e.type === 'lane_runner_game_over')).toMatchObject({
      finished: true,
      total_errors: 5,
    });
  });

  it('D-60: учень із 90 % правильних відповідей добігає до фінішу у більшості спроб', () => {
    const winRate = (accuracy: number) => {
      let won = 0;
      const n = 100;
      for (let i = 0; i < n; i++) {
        const seed = (i + 1).toString(16).padStart(16, '0');
        const a = make(seed);
        // Детермінований вибір «правильно / ні» на кожні ворота (без Math.random).
        let h = (i + 1) * 2654435761;
        let gate = '';
        let ok = true;
        run(a, (x) => {
          const g = x.activeGate;
          if (!g) return;
          if (g.gate_id !== gate) {
            gate = g.gate_id;
            h = (Math.imul(h ^ (h >>> 15), 2246822519) + 0x9e3779b9) >>> 0;
            ok = ((h ^ (h >>> 13)) >>> 0) / 4294967296 < accuracy;
          }
          const lane = ok ? g.correct_lane : g.correct_lane === 0 ? 1 : 0;
          if (x.targetLane !== lane) x.selectLane(lane);
        });
        if (a.finished) won++;
      }
      return won / n;
    };
    expect(winRate(0.9)).toBeGreaterThanOrEqual(0.75);
    // Навмання (2–3 доріжки) гру не пройти.
    expect(winRate(0.45)).toBeLessThan(0.05);
  }, 60_000);
});

describe('LaneRunnerEvidenceCollector (ADR-0009 §2, §4)', () => {
  it('fact лише за правильну lane: led = ua, text; із ≥ 1 fact attempt — completed', () => {
    const a = make('a5a5a5a55a5a5a5a');
    const c = new LaneRunnerEvidenceCollector(a.input.attempt_id);
    let n = 0;
    // 4 правильні gate, потім лише неправильні.
    const bot: Bot = (x) => {
      const g = x.activeGate;
      if (!g) return;
      n = x.correctGates + x.errorCount;
      const lane = n < 4 ? g.correct_lane : g.correct_lane === 0 ? 1 : 0;
      if (x.targetLane !== lane) x.selectLane(lane);
    };
    c.push(a.drainEvents());
    for (let t = 0; a.phase !== 'GAME_OVER'; t += 16) {
      bot(a);
      c.push(a.frame(t));
    }
    expect(c.all).toHaveLength(4);
    for (const f of c.all)
      expect(f).toMatchObject({
        game_id: 'GAME-03',
        led: 'ua',
        representation: ['text'],
        source_event: 'gate_correct',
      });
    expect(a.correctGates).toBe(4);
  });
});
