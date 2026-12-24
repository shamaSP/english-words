/**
 * Внутрішня демо-сторінка GAME-05 Word Wheels — /__games/word-wheels. Синтетичні слова; логіка — `@ew/learn-runtime`.
 *
 * Spec v1.0: дошка 390×620 LU; 6 рухомих кіл (drag = неперервний поворот, pointer-up = snap, §8); статичні крайові
 * півкола (§3); слова 11 LU / 600 однакові для всіх (§6), розміщені всередині кола (§5); без проміжного фідбеку — жодних
 * кольорів чи лічильників до SOLVED (§10); клавіатура: Tab до кола, ← / → — сусідній legal snap (§15).
 * Візуально — DS (папір, «ручка»); затверджений прототип v14 — еталон поведінки.
 */
import { Button, FxBurst, GraphPaper, PenCircle, PenMarker, Text, color } from '@ew/design-system';
import { ExitButton } from '../exit-button';
import { type EndlessRun, recordIntro } from '../endless';
import { EndlessVerdict } from '../endless-ui';
import {
  WORD_WHEELS_V1 as V,
  WordWheelsAttempt,
  createRngSeedHex,
  viewportEligibility,
  type GameContentItem,
  type WordWheelsEvent,
} from '@ew/learn-runtime';
import { useCallback, useEffect, useId, useReducer, useRef, useState } from 'react';
import { isInputNotReady } from '../../student/games-progress';
import { useCorrectWordAudio } from '../game-audio';
import '../lane-runner/lane-runner-demo.css';

const SCENE = { width: V.boardWidth, height: V.boardHeight };
const FONT = "'Inter Variable', Inter, system-ui, sans-serif";
const WORD_FONT = `${V.wordWeight} ${V.wordFontSize}px ${FONT}`;

const DEMO_VOCAB: readonly (readonly [string, string])[] = [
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
  ['машина', 'car'],
];

const DEMO_ITEMS: readonly GameContentItem[] = DEMO_VOCAB.map(([ua, en], i) => ({
  learning_item_id: `demo-ww-${i}`,
  sense_id: `demo-ww-sense-${i}`,
  english_display_form: en,
  ukrainian_display_form: ua,
  accepted_forms: [],
  pictogram_id: null,
  audio_asset_id: null,
}));

let measureCtx: CanvasRenderingContext2D | null | undefined;
function measureWord(t: string): number {
  if (measureCtx === undefined)
    measureCtx =
      typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
  if (!measureCtx) return t.length * 7;
  measureCtx.font = WORD_FONT;
  return Math.ceil(measureCtx.measureText(t).width);
}

export function newWordWheelsAttempt(
  index: number,
  items: readonly GameContentItem[] = DEMO_ITEMS,
  blockCount = items.length,
  introducedCount = items.length,
): WordWheelsAttempt {
  return new WordWheelsAttempt({
    attempt_id: crypto.randomUUID(),
    attempt_index: index,
    rng_seed: newSeed(),
    items,
    protected_item_count: blockCount,
    introduced_item_count: introducedCount,
    measureWordText: measureWord,
  });
}

function newSeed(): string {
  return createRngSeedHex((b) => {
    crypto.getRandomValues(b as Uint8Array<ArrayBuffer>);
  });
}

/** Скільки нових seed пробує `nextWordWheelsAttempt`, перш ніж повторити розкладку попереднього рівня. */
const NEXT_LEVEL_SEEDS = 5;

/**
 * Наступний рівень. Чи підходять слова, вирішується до рівня 1 (`GameBoundary` пропонує іншу гру); посеред гри відмови
 * немає (власник 24.12.2026): якщо слова не вмістилися, беремо слова попереднього рівня з новим seed, а востаннє —
 * і з його seed, який уже дав рівень.
 */
export function nextWordWheelsAttempt(
  prev: WordWheelsAttempt,
  makeAttempt: (index: number) => WordWheelsAttempt,
): WordWheelsAttempt {
  const index = prev.input.attempt_index + 1;
  const again = (rng_seed: string) =>
    new WordWheelsAttempt({
      ...prev.input,
      attempt_id: crypto.randomUUID(),
      attempt_index: index,
      rng_seed,
    });
  const tries = [
    () => makeAttempt(index),
    ...Array.from({ length: NEXT_LEVEL_SEEDS }, () => () => again(newSeed())),
  ];
  for (const t of tries)
    try {
      return t();
    } catch (e) {
      if (!isInputNotReady(e instanceof Error ? e.message : String(e))) throw e;
    }
  return again(prev.input.rng_seed);
}

/**
 * D-36 (власник 18.11.2026: «в грі з словами які потрібно крутити теж робим 5 рівнів щоб закінчити вивчення»): гра
 * пройдена, коли розв'язано 5 рівнів поспіль. Кожен рівень — окремий attempt (GAME-05 §11), «Інший рівень» без
 * розв'язання до лічильника не йде.
 */
export const WORD_WHEELS_LEVELS = 5;

/**
 * D-49 + D-50 (власник 27.11.2026 07:57: «з кожнем рівнем часу стає менше до 15 секунд мінімум на рівень, починаємо з
 * 90 і кожен новий рівень віднімає по 10 секунд поки не стане 30 секунд на рівень потім від 30 до 15 віднімаємо по 5
 * секунд а далі сталі 15 секунд»): у розділі «Ігри» рівні без кінця, на кожен рівень — свій час: 90, 80 … 30, 25, 20,
 * далі 15 с. Не встиг — кінець гри. «Інший рівень» дає іншу розкладку, але час рівня не скидає. Відступ від GAME-05 §1
 * (без таймера) лише для розділу «Ігри» (ERRATA E-25). Годинник іде лише під час розв'язання.
 */
export const WORD_WHEELS_ENDLESS = {
  firstLevelMs: 90_000,
  minLevelMs: 15_000,
  nextLevelDelayMs: 1_200,
} as const;

/** Час на рівень `n` (1…): 90 − 10·(n−1) до 30 с, далі −5 с до 15 с, далі 15 с. */
export function wordWheelsLevelTimeMs(n: number): number {
  const sec = n <= 7 ? 90 - 10 * (n - 1) : Math.max(15, 30 - 5 * (n - 7));
  return Math.max(WORD_WHEELS_ENDLESS.minLevelMs, sec * 1000);
}

/** 0:42 */
function clock(ms: number): string {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

export function WordWheelsGame({
  makeAttempt,
  onEvents,
  onExit,
  onNextGame,
  onFinished,
  levels = WORD_WHEELS_LEVELS,
  endless,
}: {
  /** D-49: безкінечні рівні з годинником на рекорд (розділ «Ігри»). */
  endless?: EndlessRun | undefined;
  /** Shared §5: після завершення гри — перехід до наступної LEARN-гри. */
  onNextGame?: (() => void) | undefined;
  makeAttempt: (index: number) => WordWheelsAttempt;
  onEvents?: (events: WordWheelsEvent[], attemptId: string) => void;
  onExit?: (() => void) | undefined;
  /** D-36: розв'язано всі `levels` рівнів. */
  onFinished?: (() => void) | undefined;
  levels?: number;
}) {
  const [attempt, setAttempt] = useState(() => makeAttempt(1));
  const [solvedLevels, setSolvedLevels] = useState(0);
  // D-49: годинник безкінечної гри.
  const endlessRef = useRef(endless);
  useEffect(() => {
    endlessRef.current = endless;
  }, [endless]);
  const [runState, setRunState] = useState<'intro' | 'play' | 'over'>(endless ? 'intro' : 'play');
  const [runRecord, setRunRecord] = useState<number | null>(() => endless?.record ?? null);
  const timeLeft = useRef<number>(WORD_WHEELS_ENDLESS.firstLevelMs);
  const [timeShown, setTimeShown] = useState<number>(WORD_WHEELS_ENDLESS.firstLevelMs);
  const lastTs = useRef<number | null>(null);
  const shownRef = useRef<number>(WORD_WHEELS_ENDLESS.firstLevelMs);
  const runStateRef = useRef(runState);
  useEffect(() => {
    runStateRef.current = runState;
  }, [runState]);
  const onFinishedRef = useRef(onFinished);
  useEffect(() => {
    onFinishedRef.current = onFinished;
  }, [onFinished]);
  const attemptRef = useRef(attempt);
  useEffect(() => {
    attemptRef.current = attempt;
  }, [attempt]);
  const onEventsRef = useRef(onEvents);
  useEffect(() => {
    onEventsRef.current = onEvents;
  }, [onEvents]);
  const solvedRef = useRef(0);
  /** Усі події спроби: зовнішній обробник + лічильник розв'язаних рівнів (D-36). */
  const emit = useCallback(
    (ev: WordWheelsEvent[], attemptId: string) => {
      onEventsRef.current?.(ev, attemptId);
      if (ev.some((e) => e.type === 'game05_level_solved')) {
        solvedRef.current += 1;
        setSolvedLevels(solvedRef.current);
        const run = endlessRef.current;
        if (run) run.onScore(solvedRef.current);
        else if (solvedRef.current === levels) onFinishedRef.current?.();
      }
    },
    [levels],
  );
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const drag = useRef<{ wheel: number; pointer: number; start: number; startAngle: number } | null>(
    null,
  );
  const svgRef = useRef<SVGSVGElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const clipId = `ww-clip-${useId().replace(/:/g, '')}`;

  const newLevel = useCallback(() => {
    lastTs.current = null;
    setAttempt((prev) => {
      prev.abandon('new_level');
      emit(prev.drainEvents(), prev.input.attempt_id);
      return nextWordWheelsAttempt(prev, makeAttempt);
    });
  }, [makeAttempt, emit]);
  /** D-36: усі рівні пройдено — почати гру знову з рівня 1. */
  const restart = useCallback(() => {
    solvedRef.current = 0;
    setSolvedLevels(0);
    const run = endlessRef.current;
    if (run) {
      run.onRestart?.();
      setRunRecord(run.record);
      timeLeft.current = WORD_WHEELS_ENDLESS.firstLevelMs;
      shownRef.current = timeLeft.current;
      setTimeShown(timeLeft.current);
      setRunState('play');
    }
    newLevel();
  }, [newLevel]);
  /** D-50: «Інший рівень» — інша розкладка, час рівня не скидається. */
  const skipLevel = newLevel;

  const flush = useCallback(() => {
    const ev = attemptRef.current.drainEvents();
    if (ev.length) emit(ev, attemptRef.current.input.attempt_id);
    rerender();
  }, [emit]);

  useEffect(() => {
    let raf = 0;
    let solvedAt: number | null = null;
    const loop = (ts: number) => {
      const ev = attempt.frame(ts);
      if (ev.length) emit(ev, attempt.input.attempt_id);
      const run = endlessRef.current;
      if (run && runStateRef.current === 'play') {
        // D-49: годинник — лише під час розв'язання (не на паузі, не між рівнями); кадр ≤ 50 мс (Shared).
        const prev = lastTs.current;
        lastTs.current = ts;
        const solvedNow = attempt.phase === 'SOLVED';
        if (
          prev !== null &&
          !solvedNow &&
          !attempt.isSuspended &&
          document.visibilityState !== 'hidden'
        ) {
          timeLeft.current -= Math.min(50, Math.max(0, ts - prev));
          if (Math.floor(timeLeft.current / 250) !== Math.floor(shownRef.current / 250)) {
            shownRef.current = timeLeft.current;
            setTimeShown(timeLeft.current);
          }
          if (timeLeft.current <= 0) {
            timeLeft.current = 0;
            setTimeShown(0);
            setRunState('over');
            run.onScore(solvedRef.current, true);
          }
        }
        // Розв'язаний рівень → наступний сам, без кнопки.
        if (solvedNow) {
          solvedAt ??= ts;
          if (ts - solvedAt >= WORD_WHEELS_ENDLESS.nextLevelDelayMs) {
            solvedAt = null;
            // D-50: новий рівень — свій, коротший час.
            timeLeft.current = wordWheelsLevelTimeMs(solvedRef.current + 1);
            shownRef.current = timeLeft.current;
            setTimeShown(timeLeft.current);
            newLevel();
          }
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [attempt, emit, newLevel]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        attemptRef.current.onHidden();
        flush();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [flush]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      // §15: якщо 11 LU слово стає нечитабельним — VIEWPORT_BLOCKED; поріг як у Shared (0.8).
      if (!viewportEligibility({ width: r.width, height: r.height }, SCENE, 0.8).ok) {
        attemptRef.current.pause();
        flush();
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [attempt, flush]);

  const toLogical = (e: React.PointerEvent) => {
    const svg = svgRef.current!;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    return pt.matrixTransform(svg.getScreenCTM()?.inverse());
  };
  const angleAt = (e: React.PointerEvent, wi: number) => {
    const p = toLogical(e);
    const w = attempt.wheels[wi]!;
    return (Math.atan2(p.y - w.y, p.x - w.x) * 180) / Math.PI;
  };

  const solved = attempt.phase === 'SOLVED';
  const allDone = solvedLevels >= levels;
  // Поточний рівень: розв'язаний показуємо його номером, наступний — +1.
  const levelNo = Math.min(levels, solved ? solvedLevels : solvedLevels + 1);

  return (
    <main className="lr lr--scene ww">
      <div className="lr__bar">
        {onExit && <ExitButton onClick={onExit} />}
        <Text variant="label" className="ww__level" aria-live="polite">
          {endless
            ? `Рівень ${solvedLevels + (solved ? 0 : 1)} · час ${clock(timeShown)}`
            : `Рівень ${levelNo} з ${levels}`}
        </Text>
        {!solved && (
          <Button variant="secondary" onClick={endless ? skipLevel : newLevel}>
            Інший рівень
          </Button>
        )}
      </div>
      <div ref={stageRef} className="lr__stage">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${SCENE.width} ${SCENE.height}`}
          preserveAspectRatio="xMidYMid meet"
          role="group"
          aria-label="Словесні кола: поверни кола так, щоб кожне українське слово торкалося свого англійського перекладу"
        >
          <defs>
            <clipPath id={clipId}>
              <rect x={0} y={0} width={SCENE.width} height={SCENE.height} />
            </clipPath>
          </defs>
          <g clipPath={`url(#${clipId})`}>
            {attempt.statics.map((s, si) => {
              const { cx: wx, cy: wy } = attempt.staticLabelPosition(si);
              return (
                <g key={s.static_id} aria-hidden="true">
                  {/* DS-08: замість сірої заливки — мазки маркера в межах кола; розв'язаний рівень — зелений */}
                  <clipPath id={`${clipId}-s${si}`}>
                    <circle cx={s.x} cy={s.y} r={s.r - 1} />
                  </clipPath>
                  <g clipPath={`url(#${clipId}-s${si})`}>
                    <PenMarker
                      key={solved ? 'g' : 'b'}
                      x={s.x - s.r}
                      y={s.y - s.r}
                      width={s.r * 2}
                      height={s.r * 2}
                      seed={s.static_id.length * 97 + s.owner + 5}
                      kind={solved ? 'green' : 'blue'}
                      swipe={solved}
                    />
                  </g>
                  <PenCircle
                    cx={s.x}
                    cy={s.y}
                    r={s.r}
                    seed={s.static_id.length * 97 + s.owner}
                    weight={1.4}
                    color={color.inkMuted}
                    precise
                  />
                  <circle
                    cx={s.contact.x}
                    cy={s.contact.y}
                    r={V.holeDiameter / 2}
                    fill="transparent"
                    stroke={color.ink}
                    strokeWidth={1.4}
                  />
                  <text
                    x={wx}
                    y={wy}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={V.wordFontSize}
                    fontWeight={V.wordWeight}
                    fill={color.ink}
                    className="ww__word"
                    style={{ fontFamily: FONT }}
                  >
                    {s.text}
                  </text>
                </g>
              );
            })}
            {attempt.wheels.map((w, wi) => {
              const rot = attempt.rotation(wi);
              const angles = w.slots.map((s) => s.baseAngle + rot);
              const pos = attempt.wordPositions(wi);
              return (
                <g
                  key={w.wheel_id}
                  role="button"
                  tabIndex={0}
                  // План 1.10 (axe label-content-name-mismatch): назва починається з видимого тексту кола.
                  aria-label={`${w.slots.map((s) => s.text).join(', ')} — коло ${wi + 1}. Стрілки ліворуч і праворуч повертають коло.`}
                  className="ww__wheel"
                  style={{ cursor: solved ? 'default' : 'grab', touchAction: 'none' }}
                  onPointerDown={(e) => {
                    if (solved) return;
                    e.preventDefault();
                    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
                    drag.current = {
                      wheel: wi,
                      pointer: e.pointerId,
                      start: angleAt(e, wi),
                      startAngle: rot,
                    };
                  }}
                  onPointerMove={(e) => {
                    const d = drag.current;
                    if (!d || d.pointer !== e.pointerId || d.wheel !== wi) return;
                    attempt.setDragRotation(wi, d.startAngle + (angleAt(e, wi) - d.start));
                    rerender();
                  }}
                  onPointerUp={(e) => {
                    const d = drag.current;
                    if (!d || d.pointer !== e.pointerId) return;
                    drag.current = null;
                    attempt.snap(wi, d.startAngle);
                    flush();
                  }}
                  onPointerCancel={() => {
                    const d = drag.current;
                    if (!d) return;
                    drag.current = null;
                    attempt.snap(wi, d.startAngle);
                    flush();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                      e.preventDefault();
                      attempt.stepRotation(wi, e.key === 'ArrowRight' ? 1 : -1);
                      flush();
                    }
                  }}
                >
                  {/* прозора заливка — зона дотику для обертання, без білої плашки (DS-08) */}
                  <circle cx={w.x} cy={w.y} r={w.r} fill="transparent" />
                  {solved && (
                    <FxBurst
                      cx={w.x}
                      cy={w.y}
                      rx={w.r + 6}
                      ry={w.r + 6}
                      seed={wi * 17 + 3}
                      tone={color.success}
                      count={12}
                    />
                  )}
                  <PenCircle cx={w.x} cy={w.y} r={w.r} seed={wi * 53 + 7} weight={1.5} precise />
                  <circle cx={w.x} cy={w.y} r={5} fill={color.ink} opacity={0.25} />
                  {w.slots.map((s, i) => {
                    const a = (angles[i]! * Math.PI) / 180;
                    return (
                      <g key={s.edge_id}>
                        <circle
                          cx={w.x + Math.cos(a) * (w.r - V.holeInset)}
                          cy={w.y + Math.sin(a) * (w.r - V.holeInset)}
                          r={V.holeDiameter / 2}
                          fill="transparent"
                          stroke={color.ink}
                          strokeWidth={1.4}
                        />
                        <text
                          x={w.x + pos[i]!.cx}
                          y={w.y + pos[i]!.cy}
                          textAnchor="middle"
                          dominantBaseline="central"
                          fontSize={V.wordFontSize}
                          fontWeight={V.wordWeight}
                          fill={color.ink}
                          className="ww__word"
                          style={{ fontFamily: FONT, pointerEvents: 'none', userSelect: 'none' }}
                        >
                          {s.text}
                        </text>
                      </g>
                    );
                  })}
                </g>
              );
            })}
          </g>
        </svg>
        {endless && runState !== 'play' && (
          <div
            className="lr__overlay"
            role="dialog"
            aria-modal="true"
            aria-label={runState === 'intro' ? 'Словесні кола' : 'Час вийшов'}
          >
            {runState === 'intro' ? (
              <>
                <Text variant="h2">Словесні кола</Text>
                <Text>
                  Обертай кола, щоб кожне слово торкалося свого перекладу. Рівні без кінця: на
                  перший — 90 с, на кожен наступний — менше (до 15 с). Не встиг — кінець гри.
                </Text>
                <Text variant="h2">
                  {recordIntro(endless.record, (n) => `${n} ${levelsLabel(n)}`)}
                </Text>
                <Button
                  onClick={() => {
                    lastTs.current = null;
                    setRunState('play');
                  }}
                >
                  Почати
                </Button>
              </>
            ) : (
              <>
                <Text variant="h2">Час вийшов</Text>
                <Text variant="h2">
                  {solvedLevels} {levelsLabel(solvedLevels)}
                </Text>
                <EndlessVerdict score={solvedLevels} record={runRecord} unit="рівнів" />
                <Button onClick={restart}>Ще раз</Button>
                {onNextGame && (
                  <Button variant="secondary" onClick={onNextGame}>
                    Інша гра
                  </Button>
                )}
              </>
            )}
          </div>
        )}
        {!endless && (solved || attempt.isSuspended) && (
          <div
            className="lr__overlay"
            role="dialog"
            aria-modal="true"
            aria-label={solved ? 'Рівень завершено' : 'Гру призупинено'}
          >
            {solved && allDone ? (
              <>
                <Text variant="h2" tone="success">
                  Гру пройдено! ✓
                </Text>
                <Text>
                  Розв'язано {levels} з {levels} рівнів.
                </Text>
                {onNextGame && <Button onClick={onNextGame}>Далі</Button>}
                <Button variant={onNextGame ? 'secondary' : 'primary'} onClick={restart}>
                  Грати ще раз
                </Button>
              </>
            ) : solved ? (
              <>
                <Text variant="h2" tone="success">
                  Рівень {solvedLevels} з {levels} пройдено ✓
                </Text>
                <Text>
                  Усі {attempt.edges.length} пар з'єднано. Поворотів: {attempt.snapTotal}.
                </Text>
                <Button onClick={newLevel}>Наступний рівень</Button>
              </>
            ) : (
              <>
                <Text variant="h2">Пауза</Text>
                <Button
                  onClick={() => {
                    attempt.resume();
                    flush();
                  }}
                >
                  Продовжити
                </Button>
              </>
            )}
          </div>
        )}
      </div>
    </main>
  );
}

/** Гра на заданих словах (LEARN на словах учня, `src/student/live-games.tsx`). */
export function WordWheelsWithItems({
  items,
  blockCount,
  introducedCount,
  onExit,
  onCompleted,
  onNextGame,
  onAttemptEvents,
  endless,
}: {
  items: readonly GameContentItem[];
  /** Скільки перших слів — активний блок: вони завжди в рівні; задовге слово з решти гра замінює іншим (GAME-05 §6). */
  blockCount: number;
  /** Скільки перших слів учень уже бачив (решта — добір); без значення — усі. Замінюють задовге слово лише побачені. */
  introducedCount?: number;
  /** D-49: безкінечні рівні з годинником на рекорд (розділ «Ігри»). */
  endless?: EndlessRun;
  onExit?: () => void;
  /** D-36: гра пройдена після 5 розв'язаних рівнів (GAME-05 §9: SOLVED — успіх рівня). */
  onCompleted?: () => void;
  onNextGame?: () => void;
  /** Усі події спроби — для фактів показу (ADR-0009 §1–§2). */
  onAttemptEvents?: (attemptId: string, events: readonly WordWheelsEvent[]) => void;
}) {
  const isEndless = endless !== undefined;
  // D-49: у безкінечній грі кожен рівень бере наступні слова пулу (GAME-05 §2: пріоритетний префікс пулу).
  const make = useCallback(
    (i: number) =>
      newWordWheelsAttempt(
        i,
        isEndless ? rotate(items, (i - 1) * 11) : items,
        isEndless ? 0 : blockCount,
        introducedCount,
      ),
    [items, isEndless, blockCount, introducedCount],
  );
  // Власник 18.11: правильні слова озвучуються англійською. GAME-05 §10 забороняє проміжний фідбек (інакше
  // звук підказував би окремі пари), тож слова звучать по черзі лише після SOLVED, коли правильні всі.
  const { sayAll } = useCorrectWordAudio(items);
  const onEvents = useCallback(
    (events: WordWheelsEvent[], attemptId: string) => {
      onAttemptEvents?.(attemptId, events);
      for (const e of events)
        if (e.type === 'game05_level_solved') sayAll(e.pairs.map((p) => p.learning_item_id));
    },
    [onAttemptEvents, sayAll],
  );
  return (
    <WordWheelsGame
      makeAttempt={make}
      onEvents={onEvents}
      onExit={onExit}
      onNextGame={onNextGame}
      onFinished={onCompleted}
      endless={endless}
    />
  );
}

/** Зсув пулу по колу на `by` позицій. */
function rotate<T>(xs: readonly T[], by: number): readonly T[] {
  if (xs.length === 0) return xs;
  const k = ((by % xs.length) + xs.length) % xs.length;
  return [...xs.slice(k), ...xs.slice(0, k)];
}

/** «рівень / рівні / рівнів». */
function levelsLabel(n: number): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return 'рівень';
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return 'рівні';
  return 'рівнів';
}

export default function WordWheelsDemo() {
  const make = useCallback((i: number) => newWordWheelsAttempt(i), []);
  return (
    <GraphPaper className="ew-root">
      <WordWheelsGame makeAttempt={make} />
    </GraphPaper>
  );
}
