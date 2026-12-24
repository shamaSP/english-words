/**
 * Внутрішня демо-сторінка GAME-04 Platform Jump — /__games/platform-jump. Синтетичні слова; логіка — `@ew/learn-runtime`.
 *
 * Розкладка за Spec v1.0 §4.1: світ 390×476 LU угорі; target-card (низ ≈ 80 LU, висота ≈ 58 LU); зона керування ≈ 60 LU:
 * зліва ← / →, справа СТРИБОК (§3). Desktop: A/D, ←/→, Space (§3). Візуально — DS (папір, «ручка»): support — контур,
 * safe — сіра без тексту, answer — біла з англійським словом Inter 400 16 LU (D-16 п. 6); фідбек — колір + ✓ / ✕ після
 * приземлення (§8), не підказка до вибору. Еталона вигляду Platform Jump немає; прототип v9 — лише поведінка.
 */
import { type EndlessRun, recordIntro } from '../endless';
import { EndlessVerdict, RecordLine } from '../endless-ui';
import { useNextGameLabel } from '../next-game-label';
import { ExitButton } from '../exit-button';
import {
  Button,
  FxCorrect,
  FxFly,
  FX_TIMING,
  FxWrong,
  GraphPaper,
  PenLine,
  PenMarker,
  PenRect,
  Text,
  color,
} from '@ew/design-system';
import {
  PLATFORM_JUMP_V1 as C,
  PlatformJumpAttempt,
  createRngSeedHex,
  viewportEligibility,
  type GameContentItem,
  type JumpPlatform,
  type PlatformJumpEvent,
} from '@ew/learn-runtime';
import { useCallback, useEffect, useId, useMemo, useReducer, useRef, useState } from 'react';
import { JumpGuy } from './JumpGuy';
import { playFeedback, useCorrectWordAudio } from '../game-audio';
import '../lane-runner/lane-runner-demo.css';
import { useMedia } from '../../student/use-media';

const SCENE = { width: C.sceneWidth, height: C.sceneHeight };
const FONT = "'Inter Variable', Inter, system-ui, sans-serif";
const ANSWER_FONT = `400 16px ${FONT}`;
const CARD = { x: 16, y: SCENE.height - 80 - 58, width: 358, height: 58 };
const CONTROLS_Y = SCENE.height - 66;

export const PJ_DEMO_WORDS: readonly (readonly [string, string])[] = [
  ['car', 'машина'],
  ['dog', 'собака'],
  ['book', 'книга'],
  ['water', 'вода'],
  ['school', 'школа'],
  ['apple', 'яблуко'],
  ['tree', 'дерево'],
  ['house', 'будинок'],
  ['milk', 'молоко'],
  ['sun', 'сонце'],
];

function measurer(font: string, perChar: number): (t: string) => number {
  const ctx =
    typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
  if (!ctx) return (t) => t.length * perChar;
  ctx.font = font;
  return (t) => Math.ceil(ctx.measureText(t).width);
}

const DEMO_ITEMS: readonly GameContentItem[] = PJ_DEMO_WORDS.map(([en, ua], i) => ({
  learning_item_id: `demo-pj-${i}`,
  sense_id: `demo-pj-sense-${i}`,
  english_display_form: en,
  ukrainian_display_form: ua,
  accepted_forms: [],
  pictogram_id: null,
  audio_asset_id: null,
}));

export function newPlatformJumpAttempt(
  index: number,
  items: readonly GameContentItem[] = DEMO_ITEMS,
  /** D-35: безпечні слова з помилкою (у live — `lane_runner_typos` із game-input). */
  misspellings?: (item: GameContentItem) => readonly string[],
  /** D-49: безкінечний підйом розділу «Ігри». */
  endless = false,
  /** E-35: слова лише для неправильних відповідей. */
  distractorItems: readonly GameContentItem[] = [],
): PlatformJumpAttempt {
  const card = measurer(`800 24px ${FONT}`, 15);
  return new PlatformJumpAttempt({
    attempt_id: crypto.randomUUID(),
    attempt_index: index,
    rng_seed: createRngSeedHex((b) => {
      crypto.getRandomValues(b as Uint8Array<ArrayBuffer>);
    }),
    items,
    distractorItems,
    measureAnswerText: measurer(ANSWER_FONT, 9),
    fitsTargetCard: (t) => card(t) <= CARD.width - 32,
    ...(misspellings ? { misspellings } : {}),
    ...(endless ? { endless: true } : {}),
  });
}

/** Висота в метрах для гравця: 10 LU = 1 м (як «↑ м» на екрані). */
const heightM = (lu: number) => Math.round(lu / 10);

export function PlatformJumpGame({
  makeAttempt,
  onEvents,
  onExit,
  onNextGame,
  onOtherGame,
  endless,
  hasTypos = true,
}: {
  /**
   * Чи можуть трапитися слова з помилкою (D-35). Без пасток (нове слово в «Іграх», D-43) не лякаємо ними на старті
   * (QA 01.12.2026, п. 4).
   */
  hasTypos?: boolean;
  /** Shared §5: після завершення гри — перехід до наступної LEARN-гри. */
  onNextGame?: (() => void) | undefined;
  /** Навчальна гра: після програшу — інша гра з тими самими словами (D-52). */
  onOtherGame?: (() => void) | undefined;
  /** D-49: безкінечний підйом на рекорд — висота (розділ «Ігри»). */
  endless?: EndlessRun | undefined;
  makeAttempt: (index: number) => PlatformJumpAttempt;
  onEvents?: (events: PlatformJumpEvent[], attemptId: string) => void;
  onExit?: (() => void) | undefined;
}) {
  // План 2.6: на телефоні не підказуємо клавіші, яких там немає.
  const touch = useMedia('(pointer: coarse)');
  const nextLabel = useNextGameLabel();
  const endlessRef = useRef(endless);
  useEffect(() => {
    endlessRef.current = endless;
  }, [endless]);
  /** D-49: рекорд на старті забігу і найбільша висота забігу, м. */
  const [runRecord, setRunRecord] = useState<number | null>(null);
  const maxHeight = useRef(0);
  const [runHeight, setRunHeight] = useState(0);
  const [screen, setScreen] = useState<'intro' | 'game'>('intro');
  const [attempt, setAttempt] = useState<PlatformJumpAttempt | null>(null);
  const attemptRef = useRef<PlatformJumpAttempt | null>(null);
  useEffect(() => {
    attemptRef.current = attempt;
  }, [attempt]);
  const onEventsRef = useRef(onEvents);
  useEffect(() => {
    onEventsRef.current = onEvents;
  }, [onEvents]);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const [toast, setToast] = useState<{ ok: boolean; at: number } | null>(null);
  // Анімація персонажа (власник 19.11): момент приземлення, правильної відповіді й напрямок погляду.
  const [guy] = useState(() => ({
    landAt: -1e9,
    cheerAt: -1e9,
    lifeLostAt: -1e9,
    facing: 1 as 1 | -1,
  }));
  const [reducedMotion] = useState(
    () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
  );
  const [announce, setAnnounce] = useState('');
  const stageRef = useRef<HTMLDivElement>(null);
  const clipId = `pj-clip-${useId().replace(/:/g, '')}`;

  /** §9: «Грати ще раз» — новий attempt без intro. */
  const start = useCallback(() => {
    setToast(null);
    maxHeight.current = 0;
    const e = endlessRef.current;
    if (e) {
      e.onRestart?.();
      setRunRecord(e.record);
    }
    setAttempt((prev) => makeAttempt((prev?.input.attempt_index ?? 0) + 1));
    setScreen('game');
  }, [makeAttempt]);

  useEffect(() => {
    if (!attempt) return;
    let raf = 0;
    const loop = (ts: number) => {
      const events = attempt.frame(ts);
      if (events.length) onEventsRef.current?.(events, attempt.input.attempt_id);
      const e = endlessRef.current;
      if (e) {
        // D-49: рекорд — найбільша висота забігу.
        maxHeight.current = Math.max(maxHeight.current, heightM(attempt.heightLu));
        const over = events.some((x) => x.type === 'platform_jump_game_over');
        if (attempt.phase === 'ACTIVE' || over) e.onScore(maxHeight.current, over);
        if (over) setRunHeight(maxHeight.current);
      }
      const v = attempt.player.vx;
      if (Math.abs(v) > 15) guy.facing = v > 0 ? 1 : -1;
      for (const e of events) {
        if (e.type === 'platform_jump_platform_landed') guy.landAt = e.at;
        if (e.type === 'platform_jump_answer_resolved' && e.correct) guy.cheerAt = e.at;
        if (e.type === 'platform_jump_answer_resolved') {
          setToast({ ok: e.correct, at: e.at });
          if (!e.correct) playFeedback('wrong');
          setAnnounce(e.correct ? 'Правильно' : 'Неправильно, платформа провалюється');
        } else if (e.type === 'platform_jump_life_lost') {
          guy.lifeLostAt = e.at;
          setAnnounce(
            e.lives_left === 1
              ? 'Мінус життя. Лишилось останнє життя'
              : `Мінус життя. Лишилось життів: ${e.lives_left}`,
          );
        } else if (e.type === 'platform_jump_stage_presented')
          setAnnounce(`Знайди: ${e.target_ua}`);
      }
      rerender();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [attempt, guy]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') attemptRef.current?.onHidden();
    };
    const key = (down: boolean) => (e: KeyboardEvent) => {
      const a = attemptRef.current;
      if (!a) return;
      if (['ArrowLeft', 'a', 'A'].includes(e.key)) {
        e.preventDefault();
        a.setHold('left', down);
      } else if (['ArrowRight', 'd', 'D'].includes(e.key)) {
        e.preventDefault();
        a.setHold('right', down);
      } else if (e.key === ' ' && down) {
        e.preventDefault();
        a.jump();
      }
    };
    const kd = key(true);
    const ku = key(false);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onVisibility);
    window.addEventListener('keydown', kd);
    window.addEventListener('keyup', ku);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onVisibility);
      window.removeEventListener('keydown', kd);
      window.removeEventListener('keyup', ku);
    };
  }, []);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || !attempt || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      attempt.setViewportEligible(
        viewportEligibility({ width: r.width, height: r.height }, SCENE, 0.8).ok,
      );
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [attempt]);

  if (screen === 'intro' || !attempt) {
    return (
      <main className="lr lr--screen">
        <Text as="h1" variant="h1">
          Стрибки по платформах
        </Text>
        <Text>
          {/* QA 01.12.2026, п. 4–5: назва українською, як на картці; попередження — лише коли пастки можливі. */}
          {[
            'Підіймайся вгору: спершу на сіру платформу, потім стрибни на платформу з правильним англійським словом.',
            hasTypos ? 'Обережно: деякі слова написані з помилкою!' : null,
            endless
              ? 'Підіймайся якомога вище — фінішу немає. Що вище — то складніше.'
              : `Дійди до фінішу — ${C.finishCorrect} правильних стрибків. Що вище — то складніше.`,
          ]
            .filter(Boolean)
            .join(' ')}
        </Text>
        {endless && <Text variant="h2">{recordIntro(endless.record, (n) => `${n} м`)}</Text>}
        <Text tone="muted">
          {touch
            ? 'Кнопки ← → — рух, СТРИБОК — стрибок.'
            : '← → — рух, СТРИБОК або пробіл — стрибок.'}{' '}
          Неправильна платформа провалюється.
        </Text>
        <Button onClick={start}>Почати</Button>
        {onExit && <ExitButton onClick={onExit} long />}
      </main>
    );
  }

  if (attempt.phase === 'GAME_OVER') {
    return (
      <main className="lr lr--screen" aria-labelledby="pj-over-title">
        {attempt.finished ? (
          <Text as="h1" variant="h1" id="pj-over-title" tone="success">
            Фініш! ✓
          </Text>
        ) : (
          <Text as="h1" variant="h1" id="pj-over-title" tone="error">
            Гру завершено
          </Text>
        )}
        <Text variant="h2">↑ {endless ? runHeight : heightM(attempt.heightLu)} м</Text>
        {endless ? (
          <>
            <EndlessVerdict score={runHeight} record={runRecord} unit="м" />
            <Text>Правильних стрибків: {attempt.score}</Text>
          </>
        ) : (
          <Text>
            Правильних відповідей: {attempt.score} з {attempt.finishCorrect}
            {attempt.finished ? ' — гру пройдено!' : ''}
          </Text>
        )}
        {!attempt.finished && !endless && (
          <Text tone="muted">
            Щоб пройти гру, дострибай до фінішу — {attempt.finishCorrect} правильних.
          </Text>
        )}
        {onNextGame && attempt.finished && !endless && (
          <Button onClick={onNextGame}>{nextLabel}</Button>
        )}
        <Button onClick={start}>{endless ? 'Ще раз' : 'Грати ще раз'}</Button>
        {!attempt.finished && !endless && onOtherGame && (
          <Button variant="secondary" onClick={onOtherGame}>
            Інша гра
          </Button>
        )}
        {endless && onNextGame && (
          <Button variant="secondary" onClick={onNextGame}>
            Інша гра
          </Button>
        )}
        {onExit && <ExitButton onClick={onExit} long />}
      </main>
    );
  }

  const now = attempt.activeTimeMs;
  const sy = (y: number) => attempt.screenY(y);
  const visible = attempt.platforms.filter(
    (p) => sy(p.y) > -40 && sy(p.y) < C.worldH + 40 && !p.collapsed && !p.hidden,
  );
  const target = attempt.targetItem;
  const targetWord = target?.ukrainian_display_form ?? '';
  const showToast = toast && now - toast.at < FX_TIMING.fly;
  const hold = (dir: 'left' | 'right') => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.preventDefault();
      (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
      attempt.setHold(dir, true);
    },
    onPointerUp: () => attempt.setHold(dir, false),
    onPointerCancel: () => attempt.setHold(dir, false),
    onPointerLeave: () => attempt.setHold(dir, false),
  });

  return (
    <main className="lr lr--scene">
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
      <div className="lr__bar">
        {onExit && <ExitButton onClick={onExit} />}
        <Button variant="secondary" onClick={() => attempt.pause()} aria-label="Пауза">
          ❚❚
        </Button>
      </div>
      <div ref={stageRef} className="lr__stage">
        <svg
          viewBox={`0 0 ${SCENE.width} ${SCENE.height}`}
          preserveAspectRatio="xMidYMid meet"
          role="group"
          aria-label={`Стрибки по платформах: знайди ${target?.ukrainian_display_form ?? ''}`}
        >
          <defs>
            <clipPath id={clipId}>
              <rect x={0} y={0} width={SCENE.width} height={C.worldH} />
            </clipPath>
          </defs>
          <g clipPath={`url(#${clipId})`}>
            {visible.map((p) => (
              <Platform
                key={p.platform_id}
                p={p}
                y={sy(p.y)}
                active={p.stage_index === attempt.stageIndex}
              />
            ))}
            {endless && runRecord !== null && runRecord > 0 && (
              // D-49: лінія рекорду на висоті рекорду (10 LU = 1 м).
              <RecordLine y={sy(runRecord * 10)} label={`Рекорд ${runRecord} м`} maxY={C.worldH} />
            )}
            <JumpGuy
              x={attempt.player.x}
              y={sy(attempt.player.y)}
              state={{
                t: attempt.activeTimeMs,
                vx: attempt.player.vx,
                vy: attempt.player.vy,
                grounded: attempt.player.grounded,
                landAt: guy.landAt,
                cheerAt: guy.cheerAt,
                facing: guy.facing,
                reducedMotion,
              }}
            />
            <text
              x={16}
              y={26}
              fontSize={14}
              fontWeight={700}
              fill={color.ink}
              style={{ fontFamily: FONT }}
            >
              {endless ? `✓ ${attempt.score}` : `✓ ${attempt.score} / ${attempt.finishCorrect}`}
            </text>
            <Lives
              left={attempt.lives}
              max={attempt.maxLives}
              shake={!reducedMotion && attempt.activeTimeMs - guy.lifeLostAt < 600}
              t={attempt.activeTimeMs}
            />
            <text
              x={374}
              y={26}
              textAnchor="end"
              fontSize={12}
              fontWeight={600}
              fill={color.inkMuted}
              style={{ fontFamily: FONT }}
            >
              ↑ {heightM(attempt.heightLu)} м
            </text>
            {showToast && (
              <FxFly
                key={toast.at}
                x={195}
                y={56}
                text={toast.ok ? '✓ Правильно' : '✕ Неправильно'}
                tone={toast.ok ? color.success : color.error}
                size={15}
                age={now - toast.at}
              />
            )}
          </g>
          <PenLine
            x1={0}
            y1={C.worldH}
            x2={SCENE.width}
            y2={C.worldH}
            seed={7}
            color={color.inkMuted}
            weight={0.8}
          />
          {/* DS-08: без білої плашки; слово-ціль під жовтим маркером */}
          <PenMarker
            key={targetWord}
            x={195 - Math.min(250, targetWord.length * 15 + 24) / 2}
            y={CARD.y + 24}
            width={Math.min(250, targetWord.length * 15 + 24)}
            height={24}
            seed={targetWord.length * 31 + 9}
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
            y={CARD.y + 15}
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
            {target?.ukrainian_display_form}
          </text>
          <ControlButton x={16} w={84} label="←" aria="Ліворуч" {...hold('left')} />
          <ControlButton x={108} w={84} label="→" aria="Праворуч" {...hold('right')} />
          <ControlButton
            x={214}
            w={160}
            label="СТРИБОК"
            aria="Стрибок"
            onPointerDown={(e) => {
              e.preventDefault();
              attempt.jump();
            }}
          />
        </svg>
        {attempt.suspension && (
          <div className="lr__overlay" role="dialog" aria-modal="true" aria-label="Гру призупинено">
            {attempt.suspension === 'VIEWPORT_BLOCKED' ? (
              <Text>Поверни пристрій вертикально або збільш вікно, щоб грати.</Text>
            ) : (
              <>
                <Text variant="h2">Пауза</Text>
                <Button onClick={() => attempt.resume()}>Продовжити</Button>
              </>
            )}
          </div>
        )}
      </div>
    </main>
  );
}

function ControlButton({
  x,
  w,
  label,
  aria,
  ...handlers
}: {
  x: number;
  w: number;
  label: string;
  aria: string;
  onPointerDown?: (e: React.PointerEvent) => void;
  onPointerUp?: () => void;
  onPointerCancel?: () => void;
  onPointerLeave?: () => void;
}) {
  return (
    <g
      role="button"
      aria-label={aria}
      style={{ cursor: 'pointer', touchAction: 'none' }}
      {...handlers}
    >
      <rect x={x} y={CONTROLS_Y} width={w} height={56} fill="transparent" />
      <PenRect x={x} y={CONTROLS_Y} width={w} height={56} seed={x * 3 + w} weight={1.6} />
      <text
        x={x + w / 2}
        y={CONTROLS_Y + 35}
        textAnchor="middle"
        fontSize={label.length > 1 ? 18 : 28}
        fontWeight={800}
        fill={color.ink}
        style={{ fontFamily: FONT, pointerEvents: 'none' }}
      >
        {label}
      </text>
    </g>
  );
}

function Platform({ p, y, active }: { p: Readonly<JumpPlatform>; y: number; active: boolean }) {
  const x = p.x - p.w / 2;
  const tone =
    p.feedback === 'correct' ? color.success : p.feedback === 'wrong' ? color.error : color.ink;
  const seed = p.platform_id.length * 31 + Math.round(p.x);
  const muted = !active && p.type !== 'support' && !p.feedback;
  const mark = p.feedback === 'correct' ? '✓ ' : p.feedback === 'wrong' ? '✕ ' : '';
  return (
    <g aria-hidden="true" opacity={muted ? 0.45 : 1}>
      {/* DS-08: без білих і сірих плашок; безпечна — блідий маркер, низ — штрихування; фідбек — обведення / закреслення */}
      {p.type === 'safe' && (
        <PenMarker
          x={x}
          y={y}
          width={p.w}
          height={C.platformH}
          seed={seed}
          kind="blue"
          rowHeight={C.platformH}
          swipe={false}
        />
      )}
      {p.feedback === 'correct' && (
        <FxCorrect x={x} y={y} width={p.w} height={C.platformH} seed={seed} burst={false} />
      )}
      {p.feedback === 'wrong' && (
        <FxWrong x={x} y={y} width={p.w} height={C.platformH} seed={seed} />
      )}
      <path
        d={Array.from(
          { length: Math.floor(p.w / 9) },
          (_, i) => `M${x + 4 + i * 9} ${y + C.platformH}l6 -6`,
        ).join('')}
        stroke={color.inkMuted}
        strokeWidth={0.9}
        strokeLinecap="round"
        fill="none"
      />
      <PenRect
        x={x}
        y={y}
        width={p.w}
        height={C.platformH}
        seed={seed}
        weight={p.feedback ? 2.2 : 1.4}
        color={p.type === 'safe' ? color.inkMuted : tone}
        precise
      />
      {p.type === 'answer' && p.label && active && (
        <text
          x={p.x}
          y={y + C.platformH / 2}
          textAnchor="middle"
          dominantBaseline="central"
          fontSize={C.answerFontSize}
          fontWeight={400}
          fill={tone}
          style={{ fontFamily: FONT }}
        >
          {mark}
          {p.label}
        </text>
      )}
    </g>
  );
}

/** Гра на заданих словах (LEARN на словах учня, `src/student/live-games.tsx`). */
export function PlatformJumpWithItems({
  items,
  distractorItems,
  misspellings,
  onExit,
  onCompleted,
  onNextGame,
  onOtherGame,
  onAttemptEvents,
  endless,
}: {
  items: readonly GameContentItem[];
  /** E-35: слова лише для неправильних відповідей (короткий список класу). */
  distractorItems?: readonly GameContentItem[] | undefined;
  /** D-49: безкінечний підйом на рекорд (розділ «Ігри»). */
  endless?: EndlessRun;
  /** D-35: безпечні слова з помилкою для item. */
  misspellings?: (item: GameContentItem) => readonly string[];
  onExit?: () => void;
  /** D-36: дійшов до фінішу (10 правильних) → гру пройдено. */
  onCompleted?: () => void;
  onNextGame?: () => void;
  onOtherGame?: (() => void) | undefined;
  /** Усі події спроби — для фактів показу (ADR-0009 §1–§2). */
  onAttemptEvents?: (attemptId: string, events: readonly PlatformJumpEvent[]) => void;
}) {
  const isEndless = endless !== undefined;
  const hasTypos = useMemo(
    () => (misspellings ? items.some((i) => misspellings(i).length > 0) : false),
    [items, misspellings],
  );
  const make = useCallback(
    (i: number) => newPlatformJumpAttempt(i, items, misspellings, isEndless, distractorItems),
    [items, misspellings, isEndless, distractorItems],
  );
  // Власник 18.11: правильне слово озвучується англійською.
  const { say } = useCorrectWordAudio(items);
  const onEvents = useCallback(
    (events: PlatformJumpEvent[], attemptId: string) => {
      onAttemptEvents?.(attemptId, events);
      for (const e of events)
        if (e.type === 'platform_jump_answer_resolved' && e.correct) say(e.learning_item_id);
      // D-36: гру пройдено лише на фініші.
      if (events.some((e) => e.type === 'platform_jump_game_over' && e.finished)) onCompleted?.();
    },
    [onCompleted, onAttemptEvents, say],
  );
  return (
    <PlatformJumpGame
      makeAttempt={make}
      onEvents={onEvents}
      onExit={onExit}
      onNextGame={onNextGame}
      onOtherGame={onOtherGame}
      endless={endless}
      hasTypos={hasTypos}
    />
  );
}

/** Демо без сервера: кілька вручну перевірених не-слів (у live пастки дає сервер зі словником, D-26). */
const DEMO_MISSPELLINGS: Readonly<Record<string, readonly string[]>> = {
  book: ['bouk'],
  water: ['woter'],
  school: ['schuol'],
  house: ['hause'],
  apple: ['aqple'],
};
const demoMisspellings = (i: GameContentItem) => DEMO_MISSPELLINGS[i.english_display_form] ?? [];

export default function PlatformJumpDemo() {
  const make = useCallback(
    (i: number) => newPlatformJumpAttempt(i, DEMO_ITEMS, demoMisspellings),
    [],
  );
  return (
    <GraphPaper className="ew-root">
      <PlatformJumpGame makeAttempt={make} />
    </GraphPaper>
  );
}

/** Власник 19.11: 3 життя. Повне серце — є життя, контур — втрачено (не лише колір). */
const HEART = 'M0 3 C-1 -1 -7 -1 -7 3.5 C-7 7 -2 9.5 0 12 C2 9.5 7 7 7 3.5 C7 -1 1 -1 0 3 Z';

function Lives({ left, max, shake, t }: { left: number; max: number; shake: boolean; t: number }) {
  return (
    <g aria-label={`Життя: ${left} з ${max}`} role="img">
      {Array.from({ length: max }, (_, i) => {
        const full = i < left;
        // щойно втрачене серце трохи тремтить
        const dx = shake && i === left ? Math.sin(t / 30) * 2 : 0;
        return (
          <path
            key={i}
            d={HEART}
            transform={`translate(${24 + i * 20 + dx} 36)`}
            fill={full ? color.error : 'none'}
            stroke={color.ink}
            strokeWidth={1.6}
            strokeLinejoin="round"
            strokeDasharray={full ? undefined : '2.5 2'}
          />
        );
      })}
    </g>
  );
}
