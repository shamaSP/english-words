/**
 * Внутрішня демо-сторінка GAME-03 Lane Runner — /__games/lane-runner. Не продуктовий екран; синтетичні слова.
 *
 * Логіка — `@ew/learn-runtime` (Lane Runner Spec v1.0); тут лише рендер, input і життєвий цикл сторінки.
 * Візуальна мова — затверджений еталон `GAME-03_Lane_Runner_Mobile_v6_7` (SOURCE_OF_TRUTH рівень 6): папір у клітинку,
 * чорнило «ручкою», білі плашки з контуром, дрібний HUD угорі (метри, швидкість, 3 кружечки помилок), «ЗНАЙДИ» + UA
 * target унизу, стрілки ← → по кутах, тост «Правильно» / «Помилка», струс сцени при помилці, Game Over зі списком помилок.
 * Геометрія — специфікація, а не прототип (`docs/design/LEARN_PROTOTYPES_REVIEW_2026-11-11.md` §4): прямі lanes 130/260 і
 * 66/195/324, плашки 116×64 (Inter Regular 16 LU, D-16 п. 6), runner 52×52, decision line Y 454.
 * Runner центрується на decision line + 32 LU: у момент crossing верхній край gate торкається лінії, а плашка накриває runner.
 */
import { type EndlessRun, recordIntro } from '../endless';
import { useNextGameLabel } from '../next-game-label';
import {
  Button,
  FxCorrect,
  FxFly,
  FX_TIMING,
  FxWrong,
  GraphPaper,
  PenCircle,
  PenLine,
  PenMarker,
  PenRect,
  Text,
  color,
} from '@ew/design-system';
import {
  LANE_CENTERS,
  LANE_RUNNER_V1 as V,
  LaneRunnerAttempt,
  createRngSeedHex,
  viewportEligibility,
  type LaneRunnerEvent,
  type LaneRunnerGate,
  type LaneRunnerItem,
} from '@ew/learn-runtime';
import { memo, useCallback, useEffect, useId, useReducer, useRef, useState } from 'react';
import { EndlessVerdict, RecordLine } from '../endless-ui';
import { playFeedback, useCorrectWordAudio } from '../game-audio';
import { RunnerGuy } from './RunnerGuy';

/** Стопи персонажа — нижче центру кола runner (52 LU), щоб тіло було в колі. */
const RUNNER_FEET_DY = 22;
import './lane-runner-demo.css';
import { useMedia } from '../../student/use-media';

const SCENE = { width: V.sceneWidth, height: V.sceneHeight };
const MIN_PLAY_SCALE = 0.8;
const FONT = "'Inter Variable', Inter, system-ui, sans-serif";
const PLAQUE_FONT = `400 16px ${FONT}`;
const CARD_FONT = `800 24px ${FONT}`;
const RUNNER_Y = V.decisionY + 32;
const CARD = { x: 16, y: 544, width: 358, height: 62 };
/** Поріг свайпу, CSS px. */
const SWIPE_PX = 24;

/** Синтетичні слова демо (known + new_today). Справжній пул дає оркестратор (§2.1). */
const DEMO_WORDS: readonly (readonly [string, string, 'known' | 'new_today'])[] = [
  ['cat', 'кіт', 'known'],
  ['dog', 'собака', 'known'],
  ['sun', 'сонце', 'known'],
  ['milk', 'молоко', 'new_today'],
  ['tree', 'дерево', 'new_today'],
  ['book', 'книга', 'new_today'],
  ['fish', 'риба', 'new_today'],
  ['apple', 'яблуко', 'new_today'],
  ['house', 'будинок', 'new_today'],
  ['water', 'вода', 'new_today'],
  ['window', 'вікно', 'new_today'],
  ['garden', 'сад', 'new_today'],
  ['school', 'школа', 'new_today'],
  ['teacher', 'вчитель', 'known'],
  ['kitchen', 'кухня', 'known'],
  ['morning', 'ранок', 'known'],
  ['elephant', 'слон', 'known'],
  ['mountain', 'гора', 'known'],
];
/** Мінімальний лексикон для semantic safety в демо (§3). У продукті — словник оркестратора. */
const DEMO_LEXICON = new Set(
  'cot cut cab can cap bog log dig dug fog hog jog sin son sum tee toe tie mile mild silk bock look took hook dish wish fist mouse horse hose waiter winter wander garten'.split(
    ' ',
  ),
);

const ITEMS: readonly LaneRunnerItem[] = DEMO_WORDS.map(([en, ua, bucket], i) => ({
  learning_item_id: `demo-lr-${String(i).padStart(2, '0')}`,
  sense_id: `demo-lr-sense-${i}`,
  english_display_form: en,
  ukrainian_display_form: ua,
  accepted_forms: [],
  pictogram_id: null,
  audio_asset_id: null,
  source_bucket: bucket,
}));

function measurer(font: string, perChar: number): (t: string) => number {
  const ctx =
    typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
  if (!ctx) return (t) => t.length * perChar;
  ctx.font = font;
  return (t) => Math.ceil(ctx.measureText(t).width);
}

/** Вхід гри (GAME-03 §2.1, ADR-0009 §5): пул known + new_today і словник для semantic safety (§3). */
export interface LaneRunnerContent {
  readonly items: readonly LaneRunnerItem[];
  readonly isRealWord: (word: string) => boolean;
}

export const LANE_RUNNER_DEMO_CONTENT: LaneRunnerContent = {
  items: ITEMS,
  isRealWord: (w) => DEMO_LEXICON.has(w.toLowerCase()),
};

function newAttempt(index: number, content: LaneRunnerContent, endless = false): LaneRunnerAttempt {
  const card = measurer(CARD_FONT, 15);
  return new LaneRunnerAttempt({
    attempt_id: crypto.randomUUID(),
    attempt_index: index,
    rng_seed: createRngSeedHex((b) => {
      crypto.getRandomValues(b as Uint8Array<ArrayBuffer>);
    }),
    items: content.items,
    measurePlaqueText: measurer(PLAQUE_FONT, 9),
    fitsTargetCard: (t) => card(t) <= CARD.width - 32,
    isRealWord: content.isRealWord,
    endless,
  });
}

interface Toast {
  readonly ok: boolean;
  readonly at: number;
}

export function LaneRunnerGame({
  content = LANE_RUNNER_DEMO_CONTENT,
  onCompleted,
  onAttemptEvents,
  onNextGame,
  onOtherGame,
  endless,
}: {
  content?: LaneRunnerContent;
  /** D-49: безкінечний біг на рекорд (розділ «Ігри»); без нього — навчальна гра з фінішем (D-36). */
  endless?: EndlessRun;
  /** D-36: дійшов до фінішу → гру пройдено, наступна гра (Shared §5). */
  onCompleted?: () => void;
  /** Усі події спроби — для фактів показу (ADR-0009 §1–§2; `src/student/use-game-facts.ts`). */
  onAttemptEvents?: (attemptId: string, events: readonly LaneRunnerEvent[]) => void;
  onNextGame?: () => void;
  /** Навчальна гра: після програшу — інша гра з тими самими словами (D-52). */
  onOtherGame?: (() => void) | undefined;
}) {
  // План 2.6: на телефоні не підказуємо клавіші, яких там немає.
  const touch = useMedia('(pointer: coarse)');
  const nextLabel = useNextGameLabel();
  const endlessRef = useRef(endless);
  useEffect(() => {
    endlessRef.current = endless;
  }, [endless]);
  /** D-49: рекорд на старті забігу — з ним порівнюється результат на екрані кінця гри. */
  const [runRecord, setRunRecord] = useState<number | null>(null);
  const onCompletedRef = useRef(onCompleted);
  const onAttemptEventsRef = useRef(onAttemptEvents);
  useEffect(() => {
    onAttemptEventsRef.current = onAttemptEvents;
  }, [onAttemptEvents]);
  useEffect(() => {
    onCompletedRef.current = onCompleted;
  }, [onCompleted]);
  const [screen, setScreen] = useState<'intro' | 'game'>('intro');
  const [attempt, setAttempt] = useState<LaneRunnerAttempt | null>(null);
  const attemptRef = useRef<LaneRunnerAttempt | null>(null);
  useEffect(() => {
    attemptRef.current = attempt;
  }, [attempt]);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const [toast, setToast] = useState<Toast | null>(null);
  const [shakeAt, setShakeAt] = useState<number | null>(null);
  const [announce, setAnnounce] = useState('');
  // Персонаж (власник 19.11): мітки часу для анімації — лише малювання, не логіка гри.
  const [guy] = useState(() => ({
    attemptId: '',
    laneChangeAt: 0,
    cheerAt: -1e9,
    fromX: 0,
    toX: 0,
    moving: false,
    landAt: -1e9,
  }));
  const [reducedMotion] = useState(
    () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
  );
  // Власник 18.11: правильне слово озвучується англійською.
  const { say } = useCorrectWordAudio(content.items);
  const stageRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<{
    id: number;
    x0: number;
    y0: number;
    lastX: number;
    swiped: boolean;
  } | null>(null);
  const clipId = `lr-scene-clip-${useId().replace(/:/g, '')}`;

  /** §9.1: «Грати ще раз» — новий attempt одразу в ACTIVE, без intro. */
  const start = useCallback(() => {
    setToast(null);
    setShakeAt(null);
    const e = endlessRef.current;
    if (e) {
      e.onRestart?.();
      setRunRecord(e.record);
    }
    setAttempt((prev) =>
      newAttempt((prev?.input.attempt_index ?? 0) + 1, content, e !== undefined),
    );
    setScreen('game');
  }, [content]);

  useEffect(() => {
    if (!attempt) return;
    let raf = 0;
    const onEvents = (events: LaneRunnerEvent[]) => {
      if (events.length) onAttemptEventsRef.current?.(attempt.input.attempt_id, events);
      for (const e of events) {
        if (e.type === 'lane_runner_gate_resolved') {
          setToast({ ok: e.correct, at: e.at });
          if (e.correct) guy.cheerAt = e.at;
          if (!e.correct) {
            setShakeAt(e.at);
            playFeedback('wrong');
          }
          setAnnounce(e.correct ? 'Правильно' : 'Помилка');
          if (e.correct) say(e.learning_item_id);
        } else if (e.type === 'lane_runner_lane_changed') {
          guy.laneChangeAt = e.at;
        } else if (e.type === 'lane_runner_gate_spawned') {
          setAnnounce(`Знайди: ${e.gate.target_ua}`);
        } else if (e.type === 'lane_runner_game_over' && endlessRef.current)
          // D-49: рекорд — дистанція забігу.
          endlessRef.current.onScore(Math.floor(e.final_distance_m), true);
        else if (e.type === 'lane_runner_game_over' && e.finished)
          // D-36: гру пройдено лише на фініші (outcome completed ADR-0009 §4 — для доказів, не для черги).
          onCompletedRef.current?.();
      }
    };
    const loop = (ts: number) => {
      if (guy.attemptId !== attempt.input.attempt_id) {
        // Нова спроба — персонаж «з нуля».
        Object.assign(guy, {
          attemptId: attempt.input.attempt_id,
          laneChangeAt: attempt.activeTimeMs,
          cheerAt: -1e9,
          fromX: attempt.runnerX,
          toX: attempt.runnerX,
          moving: false,
          landAt: -1e9,
        });
      }
      onEvents(attempt.frame(ts));
      if (endlessRef.current && attempt.phase === 'ACTIVE')
        endlessRef.current.onScore(Math.floor(attempt.distanceM));
      // Перебіжка: звідки й куди (для плавного малювання; фізику §6.3 не змінює).
      const toX = LANE_CENTERS[attempt.lanes][attempt.targetLane]!;
      if (toX !== guy.toX) {
        guy.fromX = attempt.runnerX;
        guy.toX = toX;
      }
      // Кінець перебіжки — момент приземлення (сплющення й пил).
      const moving = sideStep(guy.fromX, guy.toX, attempt.runnerX).dir !== 0;
      if (guy.moving && !moving) guy.landAt = attempt.activeTimeMs;
      guy.moving = moving;
      rerender();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [attempt, say, guy]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') attemptRef.current?.onHidden();
    };
    const onKey = (e: KeyboardEvent) => {
      const a = attemptRef.current;
      if (!a) return;
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
        e.preventDefault();
        a.moveLane(-1);
      } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
        e.preventDefault();
        a.moveLane(1);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onVisibility);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onVisibility);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || !attempt || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      attempt.setViewportEligible(
        viewportEligibility({ width: r.width, height: r.height }, SCENE, MIN_PLAY_SCALE).ok,
      );
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [attempt]);

  if (screen === 'intro' || !attempt) {
    return (
      <GraphPaper className="ew-root">
        <main className="lr lr--screen">
          {/* QA 01.12.2026, п. 5: назва українською, як на картці. */}
          <Text as="h1" variant="h1">
            Доріжки слів
          </Text>
          <Text>
            Обери правильне англійське слово: перейди на його доріжку, поки слово не доїхало до
            тебе.
          </Text>
          {endless ? (
            <>
              <Text tone="muted">
                {touch ? 'Натисни на доріжку.' : '← → або натисни на доріжку.'} Біжи якомога далі —
                фінішу немає, швидкість росте. Три помилки — кінець гри.
              </Text>
              <Text variant="h2">{recordIntro(endless.record, (n) => `${n} м`)}</Text>
            </>
          ) : (
            <Text tone="muted">
              {touch ? 'Натисни на доріжку.' : '← → або натисни на доріжку.'} Добіжи до фінішу (
              {V.finishDistanceM} м). Можна помилитися {V.errorLimit - 1} разів.
            </Text>
          )}
          <Button onClick={start}>Почати</Button>
        </main>
      </GraphPaper>
    );
  }

  const now = attempt.activeTimeMs;
  const phase = attempt.phase;
  const gate = attempt.activeGate;
  const showToast = toast && now - toast.at < FX_TIMING.fly;
  const shaking = shakeAt !== null && now - shakeAt < 380;
  const shake = shaking ? Math.sin(now / 18) * 4 * (1 - (now - shakeAt) / 380) : 0;

  if (phase === 'GAME_OVER') {
    return (
      <GraphPaper className="ew-root">
        <main className="lr lr--screen" aria-labelledby="lr-over-title">
          {attempt.finished ? (
            <Text as="h1" variant="h1" id="lr-over-title" tone="success">
              Фініш! ✓
            </Text>
          ) : (
            <Text as="h1" variant="h1" id="lr-over-title" tone="error">
              Гру завершено
            </Text>
          )}
          <Text variant="h2">{Math.floor(attempt.distanceM)} м</Text>
          {endless && (
            <EndlessVerdict score={Math.floor(attempt.distanceM)} record={runRecord} unit="м" />
          )}
          {attempt.mistakes.length > 0 && (
            <section className="lr__mistakes" aria-label="Слова, де були помилки">
              <Text variant="label" tone="muted">
                Слова, де були помилки
              </Text>
              <ul>
                {attempt.mistakes.map((m) => (
                  <li key={m.sense_id}>
                    <span>{m.target_ua}</span>
                    <span aria-hidden="true">→</span>
                    <strong>{m.correct_en}</strong>
                    <span className="lr__check" aria-label="правильна відповідь">
                      ✓
                    </span>
                    {m.count > 1 && <span className="lr__count">×{m.count}</span>}
                    <span className="lr__bucket">
                      {m.source_bucket === 'known' ? 'відоме слово' : 'нове слово сьогодні'}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {!attempt.finished && !endless && (
            <Text tone="muted">Щоб пройти гру, добіжи до фінішу — {V.finishDistanceM} м.</Text>
          )}
          {onNextGame && attempt.finished && !endless && (
            <Button onClick={onNextGame}>{nextLabel}</Button>
          )}
          <Button onClick={start}>{endless ? 'Ще раз' : 'Грати ще раз'}</Button>
          {!attempt.finished && !endless && onOtherGame ? (
            <Button variant="secondary" onClick={onOtherGame}>
              Інша гра
            </Button>
          ) : endless && onNextGame ? (
            <Button variant="secondary" onClick={onNextGame}>
              Інша гра
            </Button>
          ) : (
            <Button variant="secondary" onClick={() => setScreen('intro')}>
              Заново
            </Button>
          )}
        </main>
      </GraphPaper>
    );
  }

  const centers = LANE_CENTERS[attempt.lanes];
  const move = sideStep(guy.fromX, guy.toX, attempt.runnerX, reducedMotion);
  /** Клієнтські координати → LU сцени (contain-scale, як у Catch §5.1). */
  const toScene = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const el = stageRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const scale = Math.min(r.width / SCENE.width, r.height / SCENE.height);
    if (!(scale > 0)) return null;
    return {
      x: (clientX - r.left - (r.width - SCENE.width * scale) / 2) / scale,
      y: (clientY - r.top - (r.height - SCENE.height * scale) / 2) / scale,
    };
  };
  /**
   * Дотик (§6.3): тап по доріжці — ця доріжка; тап по картці «ЗНАЙДИ» зі стрілками — сусідня доріжка в бік стрілки;
   * свайп ліворуч/праворуч — сусідня доріжка (тлумачення N-??: свайп — та сама дія «±1», що й ←/→).
   * Тап виконується на відпусканні пальця, щоб початок свайпу не перекидав бігуна на доріжку під пальцем.
   * Миша — одразу на натисканні, як раніше.
   */
  const tapAt = (clientX: number, clientY: number) => {
    const p = toScene(clientX, clientY);
    if (!p) return;
    if (p.y >= CARD.y) {
      attempt.selectLane(attempt.targetLane + (p.x < SCENE.width / 2 ? -1 : 1));
      return;
    }
    let lane = 0;
    for (let i = 1; i < centers.length; i++)
      if (Math.abs(centers[i]! - p.x) < Math.abs(centers[lane]! - p.x)) lane = i;
    attempt.selectLane(lane);
  };
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse') {
      if (e.button === 0) tapAt(e.clientX, e.clientY);
      return;
    }
    gesture.current = {
      id: e.pointerId,
      x0: e.clientX,
      y0: e.clientY,
      lastX: e.clientX,
      swiped: false,
    };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    const dx = e.clientX - g.lastX;
    if (Math.abs(dx) >= SWIPE_PX && Math.abs(e.clientX - g.x0) > Math.abs(e.clientY - g.y0)) {
      attempt.selectLane(attempt.targetLane + (dx < 0 ? -1 : 1));
      g.lastX = e.clientX;
      g.swiped = true;
    }
  };
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    gesture.current = null;
    const moved = Math.hypot(e.clientX - g.x0, e.clientY - g.y0);
    if (!g.swiped && moved < SWIPE_PX) tapAt(g.x0, g.y0);
  };

  return (
    <GraphPaper className="ew-root">
      <main className="lr lr--scene">
        <p className="sr-only" aria-live="polite">
          {announce}
        </p>
        <div className="lr__bar">
          {/* План 1.10: «Заново» поруч із паузою натискали випадково — тепер лише в меню паузи. */}
          <Button variant="secondary" onClick={() => attempt.pause()} aria-label="Пауза">
            ❚❚
          </Button>
        </div>
        <div
          ref={stageRef}
          className="lr__stage"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => {
            gesture.current = null;
          }}
        >
          <svg
            viewBox={`0 0 ${SCENE.width} ${SCENE.height}`}
            preserveAspectRatio="xMidYMid meet"
            role="group"
            aria-label={`Доріжки слів: знайди ${gate?.target_ua ?? ''}`}
          >
            <defs>
              <clipPath id={clipId}>
                <rect x={0} y={0} width={SCENE.width} height={SCENE.height} />
              </clipPath>
            </defs>
            <g clipPath={`url(#${clipId})`}>
              <g transform={`translate(${shake} ${shake * 0.6})`}>
                <Road lanes={attempt.lanes} />
                {[...attempt.gates]
                  .sort((x, y) => x.y - y.y)
                  .map((g) => (
                    // Рухається лише translate; самі штрихи ручкою рахуються раз на стан gate (продуктивність на телефоні).
                    <g key={g.gate_id} transform={`translate(0 ${g.y})`}>
                      <GateBody
                        options={g.options}
                        centers={g.lane_centers}
                        gateIndex={g.gate_index}
                        resolved={g.resolved}
                        correctLane={g.correct_lane}
                        resolvedLane={g.resolved_lane}
                        correct={g.correct}
                      />
                    </g>
                  ))}
                <g data-runner="" transform={`translate(${move.x} 0)`}>
                  <RunnerGuy
                    x={0}
                    y={RUNNER_Y + RUNNER_FEET_DY}
                    state={{
                      t: now,
                      running: phase === 'ACTIVE',
                      laneChangeAt: guy.laneChangeAt,
                      moveDir: move.dir,
                      moveP: move.p,
                      landAt: guy.landAt,
                      cheerAt: guy.cheerAt,
                      reducedMotion,
                    }}
                  />
                </g>
                {endless && runRecord !== null && runRecord > 0 && (
                  <RecordLine
                    // D-49: прапорець рекорду їде доріжкою; дистанція 8 м/с, ворота — 77 LU/с × швидкість (§5.1, §7).
                    y={
                      RUNNER_Y -
                      ((runRecord - attempt.distanceM) *
                        V.baseGateSpeed *
                        attempt.speedMultiplier) /
                        V.distanceRateMps
                    }
                    label={`Рекорд ${runRecord} м`}
                  />
                )}
                <Hud
                  distance={Math.floor(attempt.distanceM)}
                  speed={Math.round(attempt.speedMultiplier * 100) / 100}
                  errors={attempt.errorCount}
                  errorLimit={attempt.errorLimit}
                  finish={endless ? null : V.finishDistanceM}
                />
                {showToast && (
                  <FxFly
                    key={toast.at}
                    x={195}
                    y={60}
                    text={toast.ok ? '✓ Правильно' : '✕ Помилка'}
                    tone={toast.ok ? color.success : color.error}
                    size={15}
                    age={now - toast.at}
                  />
                )}
                <TargetCard text={gate?.target_ua ?? ''} />
              </g>
            </g>
          </svg>
          {attempt.suspension && (
            <div
              className="lr__overlay"
              role="dialog"
              aria-modal="true"
              aria-label="Гру призупинено"
            >
              {attempt.suspension === 'VIEWPORT_BLOCKED' ? (
                <Text>Поверни пристрій вертикально або збільш вікно, щоб грати.</Text>
              ) : (
                <>
                  <Text variant="h2">Пауза</Text>
                  <Button onClick={() => attempt.resume()}>Продовжити</Button>
                  <Button variant="secondary" onClick={() => setScreen('intro')}>
                    Почати заново
                  </Button>
                </>
              )}
            </div>
          )}
        </div>
      </main>
    </GraphPaper>
  );
}

/** Межі траси й роздільники lanes (v6_7: дві товсті лінії краю, тонкі пунктирні роздільники). */
const Road = memo(function Road({ lanes }: { lanes: 2 | 3 }) {
  const left = lanes === 2 ? 52 : 4;
  const right = lanes === 2 ? 338 : 386;
  const seps = lanes === 2 ? [195] : [130.5, 259.5];
  return (
    <g aria-hidden="true">
      <PenLine x1={left} y1={64} x2={left} y2={530} seed={101} weight={1.7} />
      <PenLine x1={right} y1={64} x2={right} y2={530} seed={127} weight={1.7} />
      {seps.map((x, i) => (
        <PenLine
          key={x}
          x1={x}
          y1={64}
          x2={x}
          y2={530}
          seed={181 + i * 18}
          weight={1}
          color={color.inkMuted}
        />
      ))}
      <PenLine
        x1={left}
        y1={V.decisionY}
        x2={right}
        y2={V.decisionY}
        seed={240}
        weight={0.8}
        color={color.inkMuted}
      />
    </g>
  );
});

/** Плашки gate у власних координатах (y = 0); позицію задає translate. */
const GateBody = memo(function GateBody({
  options,
  centers,
  gateIndex,
  resolved,
  correctLane,
  resolvedLane,
  correct,
}: {
  options: Readonly<LaneRunnerGate>['options'];
  centers: Readonly<LaneRunnerGate>['lane_centers'];
  gateIndex: number;
  resolved: boolean;
  correctLane: number;
  resolvedLane: number | null;
  correct: boolean | null;
}) {
  return (
    <g aria-hidden="true">
      {options.map((word, i) => {
        const x = centers[i]! - V.plaqueWidth / 2;
        // §8: correct — зелений, обрана неправильна — червона; інші — чорнило.
        const isCorrect = resolved && i === correctLane;
        const isWrong = resolved && i === resolvedLane && !correct;
        const tone = isCorrect ? color.success : isWrong ? color.error : color.ink;
        const mark = isCorrect ? '✓ ' : isWrong ? '✕ ' : '';
        return (
          <g key={i}>
            {/* DS-08: без білої плашки; правильна — обведення й маркер, неправильна — закреслення */}
            {isCorrect && (
              <FxCorrect
                x={x}
                y={0}
                width={V.plaqueWidth}
                height={V.plaqueHeight}
                seed={gateIndex * 41 + i}
                burst={i === resolvedLane}
              />
            )}
            {isWrong && (
              <FxWrong
                x={x}
                y={0}
                width={V.plaqueWidth}
                height={V.plaqueHeight}
                seed={gateIndex * 41 + i}
              />
            )}
            <PenRect
              x={x}
              y={0}
              width={V.plaqueWidth}
              height={V.plaqueHeight}
              seed={gateIndex * 41 + i}
              weight={resolved && tone !== color.ink ? 2.2 : 1.45}
              color={tone}
            />
            <text
              x={centers[i]}
              y={V.plaqueHeight / 2}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={V.plaqueFontSize}
              fontWeight={400}
              fill={tone}
              style={{ fontFamily: FONT }}
            >
              {mark}
              {word}
            </text>
          </g>
        );
      })}
    </g>
  );
});

/** v6_7: «одна проста важка куля» зі штрихуванням ручкою; розмір — 52 LU за специфікацією. */
/** Куля в координатах x = 0; X задає translate (рух без перерахунку штрихів). */
const Hud = memo(function Hud({
  distance,
  speed,
  errors,
  errorLimit,
  finish,
}: {
  distance: number;
  speed: number;
  errors: number;
  errorLimit: number;
  /** D-49: у безкінечному забігу фінішу немає (null). */
  finish: number | null;
}) {
  return (
    <g aria-hidden="true">
      <text
        x={16}
        y={28}
        fontSize={14}
        fontWeight={700}
        fill={color.ink}
        style={{ fontFamily: FONT }}
      >
        {finish === null ? `${distance} м` : `${distance} / ${finish} м`}
      </text>
      <text
        x={195}
        y={28}
        textAnchor="middle"
        fontSize={11}
        fontWeight={600}
        fill={color.inkMuted}
        style={{ fontFamily: FONT }}
      >
        ×{speed.toFixed(2).replace('.', ',')}
      </text>
      {Array.from({ length: errorLimit }, (_, i) => (
        <PenCircle
          key={i}
          cx={369 - (errorLimit - 1 - i) * 18}
          cy={24}
          r={6}
          seed={801 + i * 13}
          color={i < errors ? color.error : color.ink}
          fill={i < errors ? color.error : undefined}
        />
      ))}
    </g>
  );
});

const TargetCard = memo(function TargetCard({ text }: { text: string }) {
  return (
    <g aria-hidden="true">
      {/* DS-08: без білої плашки; слово-ціль під жовтим маркером */}
      <PenMarker
        key={text}
        x={195 - Math.min(250, text.length * 15 + 24) / 2}
        y={CARD.y + 26}
        width={Math.min(250, text.length * 15 + 24)}
        height={24}
        seed={text.length * 31 + 3}
        kind="yellow"
        rowHeight={24}
      />
      <PenRect
        x={CARD.x}
        y={CARD.y}
        width={CARD.width}
        height={CARD.height}
        seed={991}
        weight={1.4}
      />
      <text
        x={195}
        y={CARD.y + 16}
        textAnchor="middle"
        fontSize={9}
        fontWeight={700}
        fill={color.inkMuted}
        style={{ fontFamily: FONT, letterSpacing: 1 }}
      >
        ЗНАЙДИ
      </text>
      <text
        x={195}
        y={CARD.y + 42}
        textAnchor="middle"
        fontSize={24}
        fontWeight={800}
        fill={color.ink}
        style={{ fontFamily: FONT }}
      >
        {text}
      </text>
      <text
        x={40}
        y={CARD.y + 40}
        textAnchor="middle"
        fontSize={26}
        fontWeight={700}
        fill={color.ink}
        style={{ fontFamily: FONT }}
      >
        ←
      </text>
      <text
        x={350}
        y={CARD.y + 40}
        textAnchor="middle"
        fontSize={26}
        fontWeight={700}
        fill={color.ink}
        style={{ fontFamily: FONT }}
      >
        →
      </text>
    </g>
  );
});

export default function LaneRunnerDemo() {
  return <LaneRunnerGame />;
}

/**
 * Власник 24.11: «анімація переходів вправо-вліво теж фігова». Фізика §6.3 — рівномірно 520 LU/с (без змін); малюємо
 * з плавним стартом і зупинкою (smoothstep за пройденою частиною шляху): ті самі початок, кінець і тривалість.
 */
export function sideStep(
  fromX: number,
  toX: number,
  x: number,
  reducedMotion = false,
): { x: number; dir: -1 | 0 | 1; p: number } {
  const span = toX - fromX;
  if (Math.abs(span) < 0.5 || x === toX) return { x, dir: 0, p: 1 };
  const p = Math.max(0, Math.min(1, (x - fromX) / span));
  const e = reducedMotion ? p : p * p * (3 - 2 * p);
  return { x: fromX + span * e, dir: span > 0 ? 1 : -1, p };
}
