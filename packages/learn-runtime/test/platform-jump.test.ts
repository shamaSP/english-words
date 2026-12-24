/** GAME-04 Platform Jump (Spec v1.0 §3–§15, AC-01…AC-13; ADR-0009 §2, §4, §5). Синтетичні fixtures. */
import { describe, expect, it } from 'vitest';
import {
  MAX_JUMP_HEIGHT,
  PLATFORM_JUMP_ENDLESS,
  endlessLevel,
  PLATFORM_JUMP_ANSWER_COUNT,
  PLATFORM_JUMP_V1 as C,
  PlatformJumpAttempt,
  PlatformJumpEvidenceCollector,
  routeStage,
  stageTier,
  type GameContentItem,
  type JumpPlatform,
  type PlatformJumpEvent,
} from '../src/index';

const words = [
  ['car', 'машина'],
  ['dog', 'собака'],
  ['book', 'книга'],
  ['water', 'вода'],
  ['school', 'школа'],
  ['apple', 'яблуко'],
  ['tree', 'дерево'],
  ['house', 'будинок'],
] as const;
const items: GameContentItem[] = words.map(([en, ua], i) => ({
  learning_item_id: `li-${i}`,
  sense_id: `s-${i}`,
  english_display_form: en,
  ukrainian_display_form: ua,
  accepted_forms: [],
  pictogram_id: null,
  audio_asset_id: null,
}));
/** Без фінішу (D-36) — щоб перевіряти маршрут далі за 10 етапів. */
const make = (
  seed = '0123456789abcdef',
  finishCorrect = 1000,
  forceThreeAnswers = true,
  lives?: number,
) =>
  new PlatformJumpAttempt({
    finishCorrect,
    lives,
    forceThreeAnswers,
    attempt_id: `pj-${seed}`,
    attempt_index: 1,
    rng_seed: seed,
    items,
    measureAnswerText: (t) => t.length * 9,
    fitsTargetCard: () => true,
  });

/**
 * Бот: веде гравця до безпечної платформи, потім до обраної відповіді; стрибає, коли вирівнявся по X.
 * `choose`: 'correct' / 'wrong' (перша неправильна) або номер платформи-відповіді етапу (0…2, зліва направо).
 */
function bot(a: PlatformJumpAttempt, choose: 'correct' | 'wrong' | number) {
  const p = a.player;
  const stagePl = a.platforms.filter((q) => q.stage_index === a.stageIndex);
  const safe = stagePl.find((q) => q.type === 'safe')!;
  const onSafe = a.support.platform_id === safe.platform_id;
  const answers = stagePl.filter((q) => q.type === 'answer' && !q.hidden);
  const goal: Readonly<JumpPlatform> = onSafe
    ? typeof choose === 'number'
      ? answers[choose]!
      : answers.find((q) => q.role === choose)!
    : safe;
  const dx = goal.x - p.x;
  // Гальмування заздалегідь: v²/(2a) ≈ шлях зупинки.
  const brake = (p.vx * p.vx) / (2 * C.groundAccel);
  a.setHold('left', dx < -4 && !(p.vx < 0 && brake > -dx));
  a.setHold('right', dx > 4 && !(p.vx > 0 && brake > dx));
  // Стрибок: або вже під ціллю, або біля краю опори в бік цілі (розбіг, керування в повітрі доведе).
  const sup = a.support;
  const edge =
    dx < 0 ? p.x - C.playerW / 2 - (sup.x - sup.w / 2) : sup.x + sup.w / 2 - (p.x + C.playerW / 2);
  // Біля краю стрибає лише з розбігом у бік цілі (а не з інерцією попереднього стрибка в інший бік).
  const runUp = Math.sign(p.vx) === Math.sign(dx) && Math.abs(p.vx) > 120;
  if (
    p.grounded &&
    ((Math.abs(dx) < 14 && Math.abs(p.vx) < 60) || (Math.abs(dx) > 14 && edge < 10 && runUp))
  )
    a.jump();
}

function play(
  a: PlatformJumpAttempt,
  opts: { correctUntil?: number; maxMs?: number; finally?: 'wrong' | number } = {},
) {
  const log: PlatformJumpEvent[] = [...a.drainEvents()];
  for (let t = 0; t <= (opts.maxMs ?? 600_000) && a.phase !== 'GAME_OVER'; t += 16) {
    if (a.phase === 'ACTIVE')
      bot(a, a.score < (opts.correctUntil ?? Infinity) ? 'correct' : (opts.finally ?? 'wrong'));
    log.push(...a.frame(t));
  }
  return log;
}

describe('Platform Jump безкінечний підйом (D-49)', () => {
  it('endless: фінішу немає; кожні 10 етапів safe вужча (до −25 %), відповіді вищі (≤ +4 LU), висоти різні й досяжні', () => {
    for (let k = 0; k < 80; k++) {
      const plain = routeStage(k);
      const r = routeStage(k, true);
      const lvl = endlessLevel(k);
      expect(r.safeW).toBe(
        Math.round(
          plain.safeW * Math.max(0.75, 1 - PLATFORM_JUMP_ENDLESS.safeShrinkPerLevel * lvl),
        ),
      );
      const ys = r.answers.map(([, y]) => y - r.safe[1]);
      expect(new Set(ys).size).toBe(3);
      for (const dy of ys) expect(dy).toBeLessThan(MAX_JUMP_HEIGHT - 5);
    }
    expect(routeStage(5, true)).toEqual(routeStage(5));

    const a = new PlatformJumpAttempt({
      ...make('0123456789abcdef').input,
      endless: true,
    });
    expect(a.finishCorrect).toBe(Number.POSITIVE_INFINITY);
    const log = play(a, { correctUntil: 25, maxMs: 900_000 });
    // Бот проходить 25 етапів (2,5 рівня ускладнення), далі стрибає на неправильні — GAME OVER за життями.
    expect(a.score).toBe(25);
    expect(log.find((e) => e.type === 'platform_jump_game_over')).toMatchObject({
      finished: false,
    });
  });
});

describe('маршрут pj-route-v2 і фізика (D-35; §5, §6, AC-03)', () => {
  it('три відповіді на різних висотах, без перекриття по X; неправильні стрибки фізично недосяжні', () => {
    expect(MAX_JUMP_HEIGHT).toBeCloseTo(87.1, 1);
    for (let k = 0; k < 24; k++) {
      const r = routeStage(k);
      const ys = r.answers.map(([, y]) => y - r.safe[1]);
      expect(r.answers).toHaveLength(PLATFORM_JUMP_ANSWER_COUNT);
      // Не на одному рівні: усі три висоти різні.
      expect(new Set(ys).size).toBe(3);
      for (const dy of ys) {
        expect(dy).toBeGreaterThanOrEqual(52);
        expect(dy).toBeLessThan(MAX_JUMP_HEIGHT - 5);
      }
      // Платформи-відповіді не перекриваються і вміщуються в сцену.
      const xs = r.answers.map(([x]) => x).sort((p, q) => p - q);
      for (let i = 1; i < xs.length; i++)
        expect(xs[i]! - xs[i - 1]!).toBeGreaterThanOrEqual(C.answerW + 10);
      expect(xs[0]! - C.answerW / 2).toBeGreaterThanOrEqual(0);
      expect(xs.at(-1)! + C.answerW / 2).toBeLessThanOrEqual(C.sceneWidth);
      // Попередня опора (старт або будь-яка відповідь етапу k−1) → safe: досяжно, але відповіді k — ні.
      const prevSupports = k === 0 ? [0] : routeStage(k - 1).answers.map(([, y]) => y);
      for (const sy of prevSupports) {
        expect(r.safe[1] - sy).toBeGreaterThan(30);
        expect(r.safe[1] - sy).toBeLessThan(MAX_JUMP_HEIGHT - 10);
        for (const [, ay] of r.answers) expect(ay - sy).toBeGreaterThan(MAX_JUMP_HEIGHT);
      }
    }
  });

  it('стрибок лише grounded; у повітрі повторний jump ігнорується (AC-01)', () => {
    const a = make();
    a.drainEvents();
    a.frame(0);
    a.jump();
    a.frame(16);
    a.frame(32);
    const vy = a.player.vy;
    a.jump();
    a.frame(48);
    expect(a.player.vy).toBeLessThan(vy);
    expect(a.drainEvents().filter((e) => e.type === 'platform_jump_jump_started')).toHaveLength(0);
  });

  it('сходження з краю → падіння і GAME OVER walked_off (AC-02, AC-10)', () => {
    const a = make(undefined, undefined, undefined, 1);
    const log: PlatformJumpEvent[] = [...a.drainEvents()];
    a.setHold('right', true);
    for (let t = 0; t < 10_000 && a.phase !== 'GAME_OVER'; t += 16) log.push(...a.frame(t));
    expect(
      log.some((e) => e.type === 'platform_jump_fall_started' && e.reason === 'walked_off'),
    ).toBe(true);
    expect(log.find((e) => e.type === 'platform_jump_game_over')).toMatchObject({
      fail_reason: 'walked_off',
      correct_answer_count: 0,
      outcome: 'failed',
      failure_reason: 'no_progress',
    });
  });
});

describe('3 життя (власник 19.11)', () => {
  it('за замовчуванням 3 життя; помилка забирає життя і повертає на safe; кінець — після третьої', () => {
    const a = make();
    expect(a.lives).toBe(3);
    expect(a.maxLives).toBe(3);
    const log = play(a, { correctUntil: 2 });
    const lost = log.filter((e) => e.type === 'platform_jump_life_lost');
    expect(lost.map((e) => e.type === 'platform_jump_life_lost' && e.lives_left)).toEqual([2, 1]);
    expect(
      lost.every((e) => e.type === 'platform_jump_life_lost' && e.reason === 'wrong_answer'),
    ).toBe(true);
    // після втрати життя — новий етап показано наново, гра триває
    const iLost = log.indexOf(lost[0]!);
    expect(log.slice(iLost).some((e) => e.type === 'platform_jump_stage_presented')).toBe(true);
    expect(log.filter((e) => e.type === 'platform_jump_game_over')).toHaveLength(1);
    expect(log.find((e) => e.type === 'platform_jump_game_over')).toMatchObject({
      fail_reason: 'wrong_answer',
      correct_answer_count: 2,
    });
    expect(a.lives).toBe(0);
  });

  it('після втрати життя можна відігратися і дійти до фінішу', () => {
    const a = make(undefined, 3);
    const log: PlatformJumpEvent[] = [...a.drainEvents()];
    let wrongs = 0;
    for (let t = 0; t <= 600_000 && a.phase !== 'GAME_OVER'; t += 16) {
      if (a.phase === 'ACTIVE') bot(a, wrongs < 2 ? 'wrong' : 'correct');
      const ev = a.frame(t);
      wrongs += ev.filter((e) => e.type === 'platform_jump_life_lost').length;
      log.push(...ev);
    }
    expect(wrongs).toBe(2);
    expect(log.find((e) => e.type === 'platform_jump_game_over')).toMatchObject({
      finished: true,
      correct_answer_count: 3,
    });
  });
});

describe('PlatformJumpAttempt — гра ботом (§8, AC-05…AC-09)', () => {
  it('safe не змінює target і score; correct змінює слова, але не геометрію; камера монотонна', () => {
    const a = make();
    const geometry = () => a.platforms.map((p) => `${p.platform_id}:${p.x},${p.y}`).join('|');
    const log: PlatformJumpEvent[] = [...a.drainEvents()];
    let cam = 0;
    let geom = geometry();
    for (let t = 0; t <= 400_000 && a.score < 10 && a.phase !== 'GAME_OVER'; t += 16) {
      bot(a, 'correct');
      const evs = a.frame(t);
      log.push(...evs);
      expect(a.cameraY).toBeGreaterThanOrEqual(cam);
      // Немає одно-кадрового ривка камери (AC-08).
      expect(a.cameraY - cam).toBeLessThan(20);
      cam = a.cameraY;
      // Геометрія вже побудованих платформ незмінна (AC-07).
      const g = geometry();
      expect(g.startsWith(geom)).toBe(true);
      geom = g;
    }
    expect(a.score).toBe(10);
    const landed = log.filter((e) => e.type === 'platform_jump_platform_landed');
    const safeLandings = landed.filter(
      (e) => e.type === 'platform_jump_platform_landed' && e.platform_type === 'safe',
    );
    expect(safeLandings.length).toBeGreaterThanOrEqual(10);
    const presented = log.filter((e) => e.type === 'platform_jump_stage_presented');
    expect(presented).toHaveLength(11);
    // Без повтору тієї самої UA-форми поспіль.
    presented.forEach((e, i) => {
      if (i > 0 && e.type === 'platform_jump_stage_presented') {
        const prev = presented[i - 1]!;
        if (prev.type === 'platform_jump_stage_presented')
          expect(e.target_ua).not.toBe(prev.target_ua);
      }
      if (e.type === 'platform_jump_stage_presented')
        expect(e.distractor_sense_id).not.toBe(e.target_sense_id);
    });
  });

  it('AC-04 (D-35): з кожної safe бот приземляється на кожну з трьох відповідей; з кожної відповіді — на наступну safe', () => {
    // Після k правильних етап k: бот стрибає на платформу i. Етапи 0…15 = два повні сегменти.
    for (let k = 0; k < 16; k++)
      for (let i = 0; i < PLATFORM_JUMP_ANSWER_COUNT; i++) {
        const a = make(k % 2 ? '0123456789abcdef' : 'fedcba9876543210');
        const log = play(a, { correctUntil: k, finally: i });
        const landed = log.filter(
          (e) => e.type === 'platform_jump_answer_resolved' && e.score === k && !e.correct,
        );
        const resolved = log.filter((e) => e.type === 'platform_jump_answer_resolved');
        // Етапи 0…k−1 пройдено правильно (отже з кожної правильної відповіді досягнуто наступну safe), на етапі k
        // бот приземлився саме на платформу i (правильну чи ні).
        expect(
          resolved.filter((e) => e.type === 'platform_jump_answer_resolved' && e.correct).length,
        ).toBeGreaterThanOrEqual(k);
        const at = resolved[k];
        expect(at, `stage ${k}, platform ${i}`).toBeDefined();
        if (at?.type === 'platform_jump_answer_resolved')
          expect(at.selected_platform_id).toBe(`pj-s${k + 1}-a${i}`);
        void landed;
      }
  });

  it('з кожної з трьох позицій правильної відповіді досяжна наступна safe (усі 10 етапів pj-route-v3)', () => {
    const seen = new Set<string>();
    for (let n = 0; n < 80 && seen.size < 10 * PLATFORM_JUMP_ANSWER_COUNT; n++) {
      const a = make(n.toString(16).padStart(16, '0'));
      const log = play(a, { correctUntil: 11, maxMs: 400_000 });
      expect(a.score).toBeGreaterThanOrEqual(11);
      for (const e of log)
        if (e.type === 'platform_jump_answer_resolved' && e.correct) {
          const m = /pj-s(\d+)-a(\d)/.exec(e.selected_platform_id)!;
          if (Number(m[1]) <= 10) seen.add(`${Number(m[1]) - 1}:${m[2]}`);
        }
    }
    expect(seen.size).toBe(10 * PLATFORM_JUMP_ANSWER_COUNT);
  });

  it('D-36: 10 правильних стрибків → фініш: GAME_OVER finished, outcome completed, без fail_reason', () => {
    const a = make('0123456789abcdef', C.finishCorrect);
    const log = play(a, { maxMs: 400_000 });
    expect(a.finished).toBe(true);
    expect(a.score).toBe(10);
    expect(log.find((e) => e.type === 'platform_jump_game_over')).toMatchObject({
      finished: true,
      fail_reason: null,
      outcome: 'completed',
      correct_answer_count: 10,
    });
    expect(log.filter((e) => e.type === 'platform_jump_stage_presented')).toHaveLength(10);
  });

  it('складність росте з висотою: етапи 1–3 — 2 відповіді, 4–6 — помилка у 2 літерах, 7–10 — в 1 літері; safe вужчає', () => {
    const typos: Record<string, string[]> = {
      book: ['bouk', 'beuk'],
      water: ['woter', 'wotar'],
      school: ['schuol', 'schaal'],
      apple: ['aqple', 'aqqle'],
      house: ['hause', 'hauze'],
      tree: ['tsee', 'tzae'],
    };
    const a = new PlatformJumpAttempt({
      ...make('0123456789abcdef', C.finishCorrect, false).input,
      misspellings: (i) => typos[i.english_display_form] ?? [],
    });
    const log = play(a, { maxMs: 400_000 });
    expect(a.finished).toBe(true);
    const diff = (x: string, y: string) => [...x].filter((ch, i) => ch !== y[i]).length;
    for (const e of log) {
      if (e.type !== 'platform_jump_stage_presented') continue;
      const k = e.stage_index;
      expect(e.difficulty_tier).toBe(k < 3 ? 1 : k < 6 ? 2 : 3);
      const shown = e.answer_labels.filter((l) => l !== null);
      if (k < 3) {
        expect(shown).toHaveLength(2);
        expect(e.misspelling).toBeNull();
      } else {
        expect(shown).toHaveLength(3);
        if (e.misspelling) expect(diff(e.correct_display, e.misspelling)).toBe(k < 6 ? 2 : 1);
      }
    }
    expect(routeStage(0).safeW).toBe(84);
    expect(routeStage(4).safeW).toBe(76);
    expect(routeStage(9).safeW).toBe(64);
    expect(stageTier(9).tier).toBe(3);
  });

  it('D-35: три різні підписи — correct, слово з помилкою, реальне слово; без помилок — два реальні слова', () => {
    const typos: Record<string, string[]> = {
      book: ['bonk'],
      water: ['wafer', 'woter'],
      school: ['schuol'],
    };
    const withTypos = new PlatformJumpAttempt({
      ...make().input,
      misspellings: (i) => typos[i.english_display_form] ?? [],
    });
    const log = play(withTypos, { correctUntil: 12, maxMs: 300_000 });
    const presented = log.filter((e) => e.type === 'platform_jump_stage_presented');
    expect(presented.length).toBeGreaterThan(5);
    let sawTypo = false;
    for (const e of presented) {
      if (e.type !== 'platform_jump_stage_presented') continue;
      expect(e.answer_labels).toHaveLength(3);
      expect(new Set(e.answer_labels).size).toBe(3);
      expect(e.answer_labels).toContain(e.correct_display);
      if (typos[e.correct_display]) {
        // «wafer» — справжнє слово, але ruleset його не відкидає: безпеку гарантує сервер (лише перевірені форми).
        expect(typos[e.correct_display]).toContain(e.misspelling);
        sawTypo = true;
      } else {
        expect(e.misspelling).toBeNull();
        expect(e.distractor2_learning_item_id).not.toBeNull();
      }
    }
    expect(sawTypo).toBe(true);
  });

  it('неправильна платформа → collapse, DEAD_FALL, GAME OVER wrong_answer; outcome completed за ≥ 1 правильної (ADR-0009 §4)', () => {
    const a = make();
    const c = new PlatformJumpEvidenceCollector(a.input.attempt_id);
    const log = play(a, { correctUntil: 3 });
    c.push(log);
    expect(log.find((e) => e.type === 'platform_jump_game_over')).toMatchObject({
      fail_reason: 'wrong_answer',
    });
    expect(log.some((e) => e.type === 'phase_changed' && e.phase === 'DEAD_FALL')).toBe(true);
    const over = log.find((e) => e.type === 'platform_jump_game_over')!;
    expect(over).toMatchObject({
      fail_reason: 'wrong_answer',
      correct_answer_count: 3,
      outcome: 'completed',
    });
    expect(a.platforms.some((p) => p.collapsed)).toBe(true);
    expect(c.all).toHaveLength(3);
    for (const f of c.all)
      expect(f).toMatchObject({ game_id: 'GAME-04', led: 'ua', source_event: 'answer_landing' });
  });

  it('пауза заморожує фізику й камеру без ривка після resume (AC-12)', () => {
    const a = make();
    a.drainEvents();
    a.frame(0);
    a.jump();
    for (let t = 16; t <= 160; t += 16) a.frame(t);
    const y = a.player.y;
    a.onHidden();
    for (let t = 176; t <= 3000; t += 16) a.frame(t);
    expect(a.player.y).toBe(y);
    a.resume();
    a.frame(3016);
    a.frame(3032);
    expect(Math.abs(a.player.y - y)).toBeLessThan(20);
  });

  it('детермінований: той самий seed → ті самі цілі й сторони', () => {
    const presented = (a: PlatformJumpAttempt) =>
      play(a, { correctUntil: 4 })
        .filter((e) => e.type === 'platform_jump_stage_presented')
        .map((e) => JSON.stringify(e));
    expect(presented(make('00000000deadbeef'))).toEqual(presented(make('00000000deadbeef')));
  });

  it('E-35: слова для неправильних відповідей ніколи не стають ціллю; без жодного слова учня гри немає', () => {
    const jump = (own: number) =>
      new PlatformJumpAttempt({
        finishCorrect: 12,
        forceThreeAnswers: true,
        attempt_id: 'pj-short',
        attempt_index: 1,
        rng_seed: '0123456789abcdef',
        items: items.slice(0, own),
        distractorItems: items.slice(own),
        measureAnswerText: (t) => t.length * 9,
        fitsTargetCard: () => true,
      });
    for (const own of [1, 3]) {
      const shown = play(jump(own)).filter((e) => e.type === 'platform_jump_stage_presented');
      expect(shown.length).toBeGreaterThanOrEqual(12);
      const targets = new Set(shown.map((e) => e.target_learning_item_id));
      expect([...targets].sort()).toEqual(items.slice(0, own).map((i) => i.learning_item_id));
    }
    expect(() => jump(0)).toThrow(/LEARN_GAME_INPUT_NOT_READY/);
  });

  it('менше 3 eligible item → attempt не створюється (ADR-0009 §5, D-30)', () => {
    expect(
      () =>
        new PlatformJumpAttempt({
          attempt_id: 'x',
          attempt_index: 1,
          rng_seed: '0123456789abcdef',
          items: items.slice(0, 2),
          measureAnswerText: () => 10,
          fitsTargetCard: () => true,
        }),
    ).toThrow(/LEARN_GAME_INPUT_NOT_READY/);
  });
});
