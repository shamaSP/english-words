/**
 * Внутрішня демо-сторінка GAME-01 Catch — /__games/catch. Не продуктовий екран і не входить у навігацію (як /__ui-kit).
 * Грає на синтетичних словах без входу й без сервера: дає побачити й перевірити гру до інтеграції з LEARN-оркестратором.
 *
 * Логіка — `@ew/learn-runtime` (Catch §3–§12); тут лише рендер, керування й життєвий цикл сторінки:
 * - сцена 390×620 LU, contain-scale, minPlayScale 0.80 → VIEWPORT_BLOCKED (Catch §5.1, Shared §10);
 * - керування: миша (слідування без кнопки), ←/→ і A/D; на сенсорному екрані — лише повзунок під полем (власник
 *   19.11.2026: «на моб версії… з низу додати бігунок яким ми будемо рухати, всі інші варіанти керування і реагування
 *   на дотик забираємо»), дотики до поля ігноруються; хто керує — InputOwnership (Catch §5, Shared §9);
 * - visibilitychange=hidden → AUTO_PAUSE, відновлення лише кнопкою (Catch §5.2);
 * - фідбек — контур платформи «ручкою», без glow (D-06), і текст +10 / −10 / −90% (Catch §8, §8.1);
 * - seed і порядок recall-тегів — з crypto.getRandomValues (Catch §3.1, §10.1).
 * Візуального еталона поля Catch немає (CONFLICTS N-25): вигляд — за DS v1.3/v1.4; макет, коли з'явиться, змінить лише рендер.
 */
import { type EndlessRun, formatClock, wordsLabel } from '../endless';
import { EndlessVerdict, Lives } from '../endless-ui';
import { useInLearnFlow, useNextGameLabel } from '../next-game-label';
import {
  Button,
  ChoiceOption,
  Dynamite,
  FxBurst,
  FxCorrect,
  FxFly,
  FX_TIMING,
  fxFade,
  FxWrong,
  GraphPaper,
  Icon,
  PenMarker,
  PenLine,
  PenRect,
  PenRoundRect,
  useFxShake,
  ProgressMarker,
  Text,
  color,
  seedFrom,
  tint,
} from '@ew/design-system';
import {
  CATCH_ENDLESS,
  CATCH_GEOMETRY,
  CATCH_PLATFORM,
  CatchAttempt,
  InputOwnership,
  createRngSeedHex,
  formatCatchProgress,
  preflightContentPackage,
  recallTagAccessibleName,
  viewportEligibility,
  type CatchAttemptEvent,
  type CatchControl,
  type CatchFallingObject,
  type GameContentItem,
} from '@ew/learn-runtime';
import { memo, useCallback, useEffect, useId, useMemo, useReducer, useRef, useState } from 'react';
import { playFeedback, useCorrectWordAudio } from '../game-audio';
import { DEMO_GAMEPLAY_DISTRACTORS, DEMO_RECALL_DISTRACTORS, DEMO_TARGETS } from './demo-content';
import { SvgPictogram } from '../svg-pictogram';
import { CatchSceneMotion, fadeIn, fadeOut, type GhostFrame } from './scene-motion';
import './catch-demo.css';

const SCENE = { width: CATCH_GEOMETRY.sceneWidth, height: CATCH_GEOMETRY.sceneHeight };
/** Catch §5.1. */
const MIN_PLAY_SCALE = 0.8;
/** Catch §8.1: тривалість фідбеку платформи й плаваючого тексту, мс активного часу. */
// Ефект тримається, доки анімація дограє й плавно згасне (власник 19.11: «підтвердження не повна анімація»).
const FLASH_MS = {
  correct: FX_TIMING.correct,
  wrong: FX_TIMING.wrong,
  bomb: FX_TIMING.wrong,
} as const;
const FLOAT_MS = FX_TIMING.fly;
/** Text Layout Profile v1: падаючий текст 20 LU, weight 600 (Catch §4.2). */
const FALLING_FONT = "600 20px 'Inter Variable', Inter, system-ui, sans-serif";
/** Catch §4.2, §13: target-label під платформою — 24 LU, weight 600, line box 28 LU. */
const TARGET_FONT_SIZE = 24;
const TARGET_FONT = "600 24px 'Inter Variable', Inter, system-ui, sans-serif";
/** Catch §13: safe margin 16 LU з кожного боку сцени. */
const TARGET_SIDE_MARGIN = 16;
/**
 * Вертикаль підпису специфікація не задає (N-35): line box 28 LU починається на 8 LU нижче платформи,
 * тобто центр рядка = 536 + 28 + 8 + 14 = 586 LU — вміщується в сцену 620 LU.
 */
const TARGET_LABEL_CENTER_Y = CATCH_PLATFORM.topY + CATCH_PLATFORM.height + 8 + 14;

/** Незміщене ціле в [0, bound) із CSPRNG (rejection). */
function cryptoRandomInt(bound: number): number {
  const limit = Math.floor(0x1_0000_0000 / bound) * bound;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0]! < limit) return buf[0]! % bound;
  }
}

function makeMeasure(font = FALLING_FONT, fallbackPerChar = 11): (text: string) => number {
  const ctx =
    typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
  if (!ctx) return (t) => t.length * fallbackPerChar; // jsdom / без canvas
  ctx.font = font;
  return (t) => Math.ceil(ctx.measureText(t).width);
}

const measureTarget = makeMeasure(TARGET_FONT, 13);

/**
 * Центр підпису: прагне до platformCenterX, але visual box clamp-иться до 16 LU від країв сцени,
 * незалежно від ширини платформи (Catch §6, §13 «Target label safe area»).
 */
function targetLabelCenterX(platformLeft: number, textWidth: number): number {
  const half = textWidth / 2;
  const desired = platformLeft + CATCH_PLATFORM.width / 2;
  const min = TARGET_SIDE_MARGIN + half;
  const max = SCENE.width - TARGET_SIDE_MARGIN - half;
  return min > max ? SCENE.width / 2 : Math.min(max, Math.max(min, desired));
}

/** Вхід гри: 5 слів сесії + дистрактори (Catch §2.2, §10.1). Демо — синтетичні, LEARN — зі слів учня. */
export interface CatchContent {
  readonly targets: readonly GameContentItem[];
  readonly gameplayDistractors: readonly GameContentItem[];
  readonly recallDistractors: readonly GameContentItem[];
  /** D-49: п'ятірки слів для наступних циклів безкінечної гри (розділ «Ігри»). */
  readonly nextTargets?: (cycle: number) => readonly GameContentItem[];
}

export const CATCH_DEMO_CONTENT: CatchContent = {
  targets: DEMO_TARGETS,
  gameplayDistractors: DEMO_GAMEPLAY_DISTRACTORS,
  recallDistractors: DEMO_RECALL_DISTRACTORS,
};

function newAttempt(index: number, content: CatchContent, endless = false): CatchAttempt {
  return new CatchAttempt({
    attempt_id: crypto.randomUUID(),
    attempt_index: index,
    rng_seed: createRngSeedHex((b) => {
      crypto.getRandomValues(b as Uint8Array<ArrayBuffer>);
    }),
    items: content.targets,
    distractorPool: content.gameplayDistractors,
    measureFallingText: makeMeasure(),
    recallDistractorCandidates: content.recallDistractors,
    recallRandomInt: cryptoRandomInt,
    ...(endless ? { endless: { nextItems: content.nextTargets ?? (() => content.targets) } } : {}),
  });
}

interface Flash {
  readonly kind: 'correct' | 'wrong' | 'bomb';
  readonly at: number;
}

const FLOAT_TEXT = { correct: '+10', wrong: '−10', bomb: '−90%' } as const;
const SPOKEN = {
  correct: 'Правильно, плюс 10',
  wrong: 'Неправильно, мінус 10',
  bomb: 'Бомба, мінус 90 відсотків',
} as const;

export function CatchGame({
  content = CATCH_DEMO_CONTENT,
  onCompleted,
  onAttemptEvents,
  onNextGame,
  endless,
}: {
  content?: CatchContent;
  /** D-49: безкінечна гра на рекорд — спіймані слова (розділ «Ігри»). */
  endless?: EndlessRun;
  /** Catch §11: RESULT_SUCCESS (recall ≥ 4/5) відкриває наступну гру. */
  onCompleted?: () => void;
  /** Усі події спроби — для фактів показу (ADR-0009 §1–§2; `src/student/use-game-facts.ts`). */
  onAttemptEvents?: (attemptId: string, events: readonly CatchAttemptEvent[]) => void;
  onNextGame?: () => void;
}) {
  const endlessRef = useRef(endless);
  useEffect(() => {
    endlessRef.current = endless;
  }, [endless]);
  /** D-49: рекорд на старті забігу — для підсумку. */
  const [runRecord, setRunRecord] = useState<number | null>(() => endless?.record ?? null);
  const onCompletedRef = useRef(onCompleted);
  const onAttemptEventsRef = useRef(onAttemptEvents);
  useEffect(() => {
    onAttemptEventsRef.current = onAttemptEvents;
  }, [onAttemptEvents]);
  useEffect(() => {
    onCompletedRef.current = onCompleted;
  }, [onCompleted]);
  const preflight = useMemo(
    () =>
      preflightContentPackage(content.targets, {
        count: { exact: 5 },
        errorCode: 'CATCH_INPUT_NOT_READY',
      }),
    [content],
  );
  // Спроба — у state (рендер читає лише його); ref-дзеркало — для циклу кадрів і обробників подій.
  const [attempt, setAttempt] = useState(() => newAttempt(1, content, endless !== undefined));
  const attemptRef = useRef(attempt);
  useEffect(() => {
    attemptRef.current = attempt;
  }, [attempt]);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const [flash, setFlash] = useState<Flash | null>(null);
  // DS-08: поле здригається на помилку й бомбу.
  const shakeRef = useFxShake<SVGGElement>(flash && flash.kind !== 'correct' ? flash.at : 0);
  const [announce, setAnnounce] = useState('');
  // Власник 18.11: правильне слово озвучується англійською.
  const { say } = useCorrectWordAudio(content.targets);

  const stageRef = useRef<HTMLDivElement>(null);
  const clipId = `catch-scene-clip-${useId().replace(/:/g, '')}`;
  const ownership = useRef(new InputOwnership());
  const keys = useRef({ left: false, right: false });
  const pointerX = useRef<number | null>(null);
  // Візуальні переходи (зникнення об'єктів, поява/згасання підписів) — нова спроба, новий стан.
  const motion = useMemo(() => new CatchSceneMotion(attempt.input.attempt_id), [attempt]);
  const reducedMotion = useMemo(
    () =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    [],
  );

  const restart = useCallback(() => {
    ownership.current.reset();
    pointerX.current = null;
    setFlash(null);
    const e = endlessRef.current;
    if (e) {
      e.onRestart?.();
      setRunRecord(e.record);
    }
    setAttempt((prev) => newAttempt(prev.input.attempt_index + 1, content, e !== undefined));
  }, [content]);

  // Цикл кадрів: render-годинник → активний годинник усередині CatchAttempt (Catch §4.1).
  useEffect(() => {
    let raf = 0;
    const control = (): CatchControl => {
      const owner = ownership.current.owner;
      if (owner === 'keyboard') {
        const d = (keys.current.right ? 1 : 0) - (keys.current.left ? 1 : 0);
        return { kind: 'keyboard', direction: d as -1 | 0 | 1 };
      }
      if (owner === 'pointer' || (owner === 'touch' && ownership.current.touchActive)) {
        return pointerX.current === null
          ? { kind: 'none' }
          : { kind: 'pointer', x: pointerX.current };
      }
      return { kind: 'none' };
    };
    const onEvents = (events: CatchAttemptEvent[]) => {
      if (events.length) onAttemptEventsRef.current?.(attempt.input.attempt_id, events);
      for (const e of events) {
        motion.onEvent(e);
        if (e.type === 'object_caught') {
          setFlash({ kind: e.outcome, at: e.at });
          if (e.outcome !== 'correct') playFeedback('wrong');
          setAnnounce(
            endlessRef.current && e.outcome !== 'correct'
              ? `${e.outcome === 'bomb' ? 'Бомба' : 'Неправильно'}, мінус життя`
              : SPOKEN[e.outcome],
          );
          if (e.outcome === 'correct' && roundItem) say(roundItem, attempt.item(roundItem));
        } else if (e.type === 'catch_attempt_completed') onCompletedRef.current?.();
      }
      // D-50 (власник 27.11.2026: «фіксувати час»): рекорд — час гри, с; GAME OVER — кінець забігу.
      const run = endlessRef.current;
      const over = events.some((x) => x.type === 'catch_attempt_failed');
      if (run && (attempt.phase !== 'GAME_OVER' || over))
        run.onScore(Math.floor(attempt.activeTimeMs / 1000), over);
    };
    let roundItem: string | undefined;
    const loop = (ts: number) => {
      // Ціль раунду до кадру: правильний об'єкт — це слово цілі (Catch §6), навіть якщо кадр завершив раунд.
      roundItem = attempt.round?.learning_item_id;
      onEvents(attempt.frame(ts, control()));
      rerender();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [attempt, say, motion]);

  // AUTO_PAUSE на прихованій вкладці; повернення видимості гру не відновлює (Catch §5.2).
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') attemptRef.current?.onHidden();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onVisibility);
    };
  }, []);

  // minPlayScale (Catch §5.1).
  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      attempt.setViewportEligible(
        viewportEligibility({ width: r.width, height: r.height }, SCENE, MIN_PLAY_SCALE).ok,
      );
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [attempt]);

  // Клавіатура: ←/→, A/D (Catch §5).
  useEffect(() => {
    const dir = (k: string): 'left' | 'right' | null =>
      k === 'ArrowLeft' || k === 'a' || k === 'A' || k === 'ф' || k === 'Ф'
        ? 'left'
        : k === 'ArrowRight' || k === 'd' || k === 'D' || k === 'в' || k === 'В'
          ? 'right'
          : null;
    const down = (e: KeyboardEvent) => {
      const d = dir(e.key);
      if (!d || attemptRef.current?.phase !== 'ACTIVE_PLAY') return;
      e.preventDefault();
      keys.current[d] = true;
      ownership.current.observe({ modality: 'keyboard', target: 'gameplay' });
    };
    const up = (e: KeyboardEvent) => {
      const d = dir(e.key);
      if (d) keys.current[d] = false;
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  /** Клієнтська X → LU сцени з урахуванням contain-scale. */
  const toSceneX = (clientX: number): number | null => {
    const el = stageRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const scale = Math.min(r.width / SCENE.width, r.height / SCENE.height);
    if (!(scale > 0)) return null;
    const offsetX = (r.width - SCENE.width * scale) / 2;
    return (clientX - r.left - offsetX) / scale;
  };
  const handlePointer = (phase: 'start' | 'move' | 'end', e: React.PointerEvent) => {
    // Власник 19.11: поле на дотик не реагує — на сенсорному екрані керує лише повзунок; поле слухає тільки мишу.
    if (e.pointerType !== 'mouse' || phase !== 'move') return;
    const d = ownership.current.observe({ modality: 'pointer', target: 'gameplay', phase });
    if (d.accepted) pointerX.current = toSceneX(e.clientX);
  };
  /** Повзунок: значення — центр платформи в LU сцени (56…334). */
  const onSlider = (x: number) => {
    const d = ownership.current.observe({ modality: 'pointer', target: 'gameplay', phase: 'move' });
    if (d.accepted) pointerX.current = x;
  };

  if (!preflight.ok) {
    return (
      <GraphPaper className="ew-root">
        <main className="catch">
          <Text as="h1" variant="h1">
            Catch не запускається
          </Text>
          <Text tone="error">{preflight.code}</Text>
        </main>
      </GraphPaper>
    );
  }

  const phase = attempt.phase;
  const round = attempt.round;
  const engine = attempt.roundEngine;
  const now = attempt.activeTimeMs;
  const isScene =
    phase === 'ROUND_INTRO' ||
    phase === 'ACTIVE_PLAY' ||
    phase === 'ROUND_SUCCESS' ||
    phase === 'ROUND_TRANSITION';
  // D-56: ціль — з усіх п'ятірок спроби (безкінечна гра міняє п'ятірку кожні 10 раундів), не лише з першої.
  const target = round ? attempt.item(round.learning_item_id) : undefined;
  const prompt =
    target && round
      ? round.direction === 'UA_TO_EN'
        ? target.ukrainian_display_form
        : target.english_display_form
      : '';
  const progress = engine?.progress ?? (phase === 'ROUND_SUCCESS' ? 100 : 40);
  const scene = motion.update(
    now,
    phase,
    engine ? engine.activeObjects.map((o) => ({ o, y: engine.objectY(o) })) : [],
    engine?.platformLeft ?? 139,
    CATCH_PLATFORM.width,
    CATCH_PLATFORM.topY,
    reducedMotion,
  );
  const platformLeft = scene.platformLeft;
  const sincePhase = now - motion.phaseAt;
  const successTitle = target
    ? `${target.ukrainian_display_form} — ${target.english_display_form}`
    : '';
  if (phase === 'ROUND_SUCCESS' && successTitle) motion.rememberSuccess(successTitle);

  return (
    <GraphPaper className="ew-root">
      <main className={isScene ? 'catch catch--scene' : 'catch'}>
        <p className="sr-only" aria-live="polite">
          {announce}
        </p>

        {isScene && (
          <>
            <div className="catch__bar">
              <Text variant="label">
                {endless
                  ? `Раунд ${attempt.roundNumber} · час ${formatClock(Math.floor(now / 1000))}`
                  : `Раунд ${round?.round_index ?? '—'}/10`}
              </Text>
              {endless && <Lives left={attempt.lives} max={CATCH_ENDLESS.lives} />}
              <ProgressMarker
                value={progress / 100}
                label={`Прогрес раунду ${formatCatchProgress(progress)}`}
              />
              <Text variant="label">{formatCatchProgress(progress)}</Text>
              <Button variant="secondary" onClick={() => attempt.pause()} aria-label="Пауза">
                ❚❚
              </Button>
            </div>
            {/* Саме слово-ціль — під платформою (Catch §6); тут лише напрям, як підказка «ЗНАЙДИ» у v6_7. */}
            <Text variant="label" tone="muted">
              {round?.direction === 'UA_TO_EN'
                ? 'Лови англійський відповідник'
                : 'Лови український відповідник'}
              <span className="sr-only">: {prompt}</span>
            </Text>
            <div
              ref={stageRef}
              className="catch__stage"
              onPointerMove={(e) => handlePointer('move', e)}
              onPointerDown={(e) => handlePointer('start', e)}
              onPointerUp={(e) => handlePointer('end', e)}
              onPointerCancel={(e) => handlePointer('end', e)}
            >
              <svg
                viewBox={`0 0 ${SCENE.width} ${SCENE.height}`}
                preserveAspectRatio="xMidYMid meet"
                aria-hidden="true"
              >
                <defs>
                  {/* Letterbox-смуги не показують об'єкти поза сценою 390×620 LU (contain, без crop сцени). */}
                  <clipPath id={clipId}>
                    <rect x={0} y={0} width={SCENE.width} height={SCENE.height} />
                  </clipPath>
                </defs>
                <g clipPath={`url(#${clipId})`} ref={shakeRef}>
                  <SceneFrame />
                  {scene.ghosts.map((g) => (
                    <GhostObject key={`ghost-${g.o.object_id}`} g={g} />
                  ))}
                  {engine?.activeObjects.map((o) => (
                    <FallingObject key={o.object_id} o={o} y={engine.objectY(o)} />
                  ))}
                  <Platform left={platformLeft} flash={flash} now={now} lives={!!endless} />
                  {prompt && phase === 'ACTIVE_PLAY' && (
                    <TargetLabel
                      text={prompt}
                      platformLeft={platformLeft}
                      opacity={reducedMotion ? 1 : fadeIn(sincePhase)}
                    />
                  )}
                  {phase === 'ROUND_INTRO' && (
                    <SceneMessage
                      title={prompt}
                      subtitle="Приготуйся…"
                      opacity={reducedMotion ? 1 : fadeIn(sincePhase)}
                    />
                  )}
                  {phase === 'ROUND_SUCCESS' && successTitle && (
                    <SceneMessage
                      title={successTitle}
                      subtitle="Раунд пройдено"
                      opacity={reducedMotion ? 1 : fadeIn(sincePhase)}
                    />
                  )}
                  {phase === 'ROUND_TRANSITION' && !reducedMotion && motion.lastSuccess && (
                    <SceneMessage
                      title={motion.lastSuccess}
                      subtitle="Раунд пройдено"
                      opacity={fadeOut(sincePhase)}
                    />
                  )}
                </g>
              </svg>
              {attempt.suspension && (
                <div
                  className="catch__overlay"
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
                      <Button variant="secondary" onClick={() => attempt.abandon('user_exit')}>
                        Вийти з гри
                      </Button>
                    </>
                  )}
                </div>
              )}
            </div>
            {/* Власник 19.11: на сенсорному екрані платформою керує лише цей повзунок (на миші/клавіатурі прихований). */}
            <PlatformSlider
              left={platformLeft}
              disabled={phase !== 'ACTIVE_PLAY' || !!attempt.suspension}
              onMove={onSlider}
            />
          </>
        )}

        {(phase === 'RECALL_SELECTION' || phase === 'RECALL_FEEDBACK') && (
          <section className="catch__screen" aria-labelledby="recall-title">
            <Text as="h1" variant="h1" id="recall-title">
              Які слова ти щойно вчив?
            </Text>
            <Text tone="muted">
              Вибери рівно 5 слів. Вибрано: {attempt.selectedRecallIds.size}/5
            </Text>
            <div className="catch__tags">
              {attempt.recallTags.map((t) => {
                const result = attempt.recallResult(t.learning_item_id);
                const selected = attempt.selectedRecallIds.has(t.learning_item_id);
                const state =
                  result === 'correct'
                    ? 'correct'
                    : result === 'wrong'
                      ? 'wrong'
                      : !result && selected
                        ? 'selected'
                        : 'default';
                return (
                  <ChoiceOption
                    key={t.learning_item_id}
                    state={state}
                    seed={seedFrom(`recall:${t.learning_item_id}`)}
                    aria-label={result ? recallTagAccessibleName(t, result) : t.label}
                    // Після «Готово» теги заблоковані логікою спроби; native disabled знебарвив би результат (§10: feedback має лишатись читабельним).
                    aria-disabled={phase !== 'RECALL_SELECTION' || undefined}
                    onClick={() => {
                      attempt.toggleRecallTag(t.learning_item_id);
                      rerender();
                    }}
                  >
                    {t.label}
                    {result === 'missed' && (
                      <Icon name="warning" tone={color.warning} label="пропущено" />
                    )}
                  </ChoiceOption>
                );
              })}
            </div>
            {phase === 'RECALL_SELECTION' ? (
              <Button disabled={!attempt.canSubmitRecall} onClick={() => attempt.submitRecall()}>
                Готово
              </Button>
            ) : (
              <Button onClick={() => attempt.continueAfterRecall()}>Продовжити</Button>
            )}
          </section>
        )}

        {attempt.result && endless && (
          <section className="catch__screen" aria-labelledby="result-title">
            <Text as="h1" variant="h1" id="result-title">
              Гру завершено
            </Text>
            <Text variant="h2">Час: {formatClock(Math.floor(attempt.activeTimeMs / 1000))}</Text>
            <Text>
              Спіймано {attempt.stats.correct_caught} {wordsLabel(attempt.stats.correct_caught)} ·
              раунд {attempt.roundNumber}
            </Text>
            <EndlessVerdict
              score={Math.floor(attempt.activeTimeMs / 1000)}
              record={runRecord}
              unit=""
              format={formatClock}
            />
            <Button onClick={restart}>Ще раз</Button>
            {onNextGame && (
              <Button variant="secondary" onClick={onNextGame}>
                Інша гра
              </Button>
            )}
          </section>
        )}
        {attempt.result && !endless && (
          <ResultScreen attempt={attempt} onRetry={restart} onNextGame={onNextGame} />
        )}

        {phase === 'ABANDONED' && (
          <section className="catch__screen">
            <Text as="h1" variant="h1">
              Гру перервано
            </Text>
            <Button onClick={restart}>Почати Catch заново</Button>
          </section>
        )}
      </main>
    </GraphPaper>
  );
}

function FallingObject({ o, y }: { o: CatchFallingObject; y: number }) {
  const seed = o.spawn_sequence * 31;
  if (o.modality === 'bomb') {
    // Власник 19.11 10:53: бомба — шашка динаміту, а не кружечок.
    return <Dynamite cx={o.centerX} cy={y} size={o.visualWidth - 8} seed={seed} />;
  }
  if (o.modality === 'pictogram' && o.pictogram_id) {
    const size = Math.min(o.visualWidth, o.visualHeight);
    return (
      <SvgPictogram
        href={o.pictogram_id}
        x={o.centerX - size / 2}
        y={y - size / 2}
        size={size}
        fill={color.ink}
      />
    );
  }
  return (
    <text
      x={o.centerX}
      y={y + 7}
      textAnchor="middle"
      fontSize={20}
      fontWeight={600}
      fill={color.ink}
      style={{ fontFamily: "'Inter Variable', Inter, system-ui, sans-serif" }}
    >
      {o.text}
    </text>
  );
}

/** Exit-анімація об'єкта, що вже не бере участі в логіці (Catch §4.4, §8). */
function GhostObject({ g }: { g: GhostFrame }) {
  const cx = g.o.centerX;
  return (
    <g
      opacity={g.opacity}
      transform={`translate(${g.x} ${g.y}) scale(${g.scale}) translate(${-cx} ${-g.y})`}
      aria-hidden="true"
    >
      <FallingObject o={g.o} y={g.y} />
    </g>
  );
}

function TargetLabel({
  text,
  platformLeft,
  opacity = 1,
}: {
  text: string;
  platformLeft: number;
  opacity?: number;
}) {
  const tw = measureTarget(text);
  const cx = targetLabelCenterX(platformLeft, tw);
  return (
    <g opacity={opacity}>
      {/* DS-08: слово-ціль під жовтим маркером */}
      <PenMarker
        x={cx - tw / 2 - 8}
        y={TARGET_LABEL_CENTER_Y - 13}
        width={tw + 16}
        height={26}
        seed={text.length * 31 + 5}
        kind="yellow"
        rowHeight={26}
        swipe={false}
      />
      <text
        x={cx}
        y={TARGET_LABEL_CENTER_Y}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={TARGET_FONT_SIZE}
        fontWeight={600}
        fill={color.ink}
        style={{ fontFamily: "'Inter Variable', Inter, system-ui, sans-serif" }}
      >
        {text}
      </text>
    </g>
  );
}

function Platform({
  left,
  flash,
  now,
  lives = false,
}: {
  left: number;
  flash: Flash | null;
  now: number;
  /** D-50: безкінечна гра — помилка забирає життя, а не відсотки шкали. */
  lives?: boolean;
}) {
  const active = flash && now - flash.at < FLASH_MS[flash.kind] ? flash : null;
  const floating = flash && now - flash.at < FLOAT_MS ? flash : null;
  // D-06: зелений/червоний контур «ручкою» замість glow; DS-08 — обведення/закреслення й промені.
  const stroke = active ? (active.kind === 'correct' ? color.success : color.error) : color.ink;
  const P = CATCH_PLATFORM;
  return (
    <g>
      {/* Рухається лише translate; штрихи платформи рахуються раз на стан (продуктивність на телефоні). */}
      <g transform={`translate(${left} 0)`}>
        {active?.kind === 'correct' && (
          <g key={active.at} opacity={fxFade(now - active.at, FLASH_MS.correct)}>
            <FxCorrect
              key={active.at}
              x={0}
              y={P.topY}
              width={P.width}
              height={P.height}
              seed={Math.round(active.at) % 997}
            />
          </g>
        )}
        {active && active.kind !== 'correct' && (
          <g key={active.at} opacity={fxFade(now - active.at, FLASH_MS[active.kind])}>
            <FxWrong
              x={0}
              y={P.topY}
              width={P.width}
              height={P.height}
              seed={Math.round(active.at) % 997}
            />
            {active.kind === 'bomb' && (
              <FxBurst
                cx={P.width / 2}
                cy={P.topY + P.height / 2}
                rx={P.width / 2 + 8}
                ry={P.height / 2 + 14}
                seed={53}
                tone={color.error}
                count={12}
              />
            )}
          </g>
        )}
        <PlatformBody weight={active ? (active.kind === 'bomb' ? 3 : 2.4) : 1.6} stroke={stroke} />
      </g>
      {floating && (
        <FxFly
          key={floating.at}
          x={left + P.width / 2}
          y={P.topY - 10}
          text={lives && floating.kind !== 'correct' ? '−1 ❤' : FLOAT_TEXT[floating.kind]}
          tone={floating.kind === 'correct' ? color.success : color.error}
          size={20}
          age={now - floating.at}
        />
      )}
    </g>
  );
}

/** Рамка сцени — статична, малюється раз. */
const SceneFrame = memo(function SceneFrame() {
  return (
    <PenRect
      x={1}
      y={1}
      width={SCENE.width - 2}
      height={SCENE.height - 2}
      seed={11}
      weight={1}
      color={color.inkMuted}
    />
  );
});

const PlatformBody = memo(function PlatformBody({
  weight,
  stroke,
}: {
  weight: number;
  stroke: string;
}) {
  return (
    <PenRect
      x={0}
      y={CATCH_PLATFORM.topY}
      width={CATCH_PLATFORM.width}
      height={CATCH_PLATFORM.height}
      seed={7}
      weight={weight}
      color={stroke}
    />
  );
});

function SceneMessage({
  title,
  subtitle,
  opacity = 1,
}: {
  title: string;
  subtitle: string;
  opacity?: number;
}) {
  // Поява/згасання — opacity + легке масштабування від центру картки (195, 290).
  const s = 0.96 + 0.04 * opacity;
  return (
    <g opacity={opacity} transform={`translate(195 290) scale(${s}) translate(-195 -290)`}>
      {/* DS-08: без білої плашки — тон маркером */}
      <PenMarker x={40} y={230} width={310} height={120} seed={23} kind="blue" swipe={false} />
      <PenRect x={40} y={230} width={310} height={120} seed={23} />
      <text x={195} y={285} textAnchor="middle" fontSize={26} fontWeight={800} fill={color.ink}>
        {title}
      </text>
      <text x={195} y={320} textAnchor="middle" fontSize={16} fill={color.inkMuted}>
        {subtitle}
      </text>
    </g>
  );
}

function ResultScreen({
  attempt,
  onRetry,
  onNextGame,
}: {
  attempt: CatchAttempt;
  onRetry: () => void;
  onNextGame?: (() => void) | undefined;
}) {
  const nextLabel = useNextGameLabel();
  const inLearn = useInLearnFlow();
  const r = attempt.result!;
  const success = r.status === 'success';
  return (
    <section className="catch__screen" aria-labelledby="result-title">
      <Text as="h1" variant="h1" id="result-title" tone={success && !inLearn ? 'success' : 'ink'}>
        {success
          ? inLearn
            ? 'Гру зіграно'
            : '«Лови слова» завершено'
          : r.status === 'game_over'
            ? 'Прогрес упав до 0%'
            : '«Лови слова» не завершено'}
      </Text>
      <dl className="catch__stats">
        <dt>Правильних ловлень</dt>
        <dd>{r.stats.correct_caught}</dd>
        <dt>Неправильних ловлень</dt>
        <dd>{r.stats.wrong_caught}</dd>
        <dt>Зловлено бомб</dt>
        <dd>{r.stats.bombs_caught}</dd>
        <dt>Точність</dt>
        <dd>{r.catch_accuracy === null ? '—' : `${r.catch_accuracy}%`}</dd>
        <dt>Перевірка пам'яті</dt>
        <dd>{r.recall_correct === null ? '—' : `${r.recall_correct}/5`}</dd>
      </dl>
      {success ? (
        <>
          <Button disabled={!onNextGame} onClick={onNextGame}>
            {nextLabel}
          </Button>
          {!onNextGame && <Text tone="muted">У демо наступної гри немає.</Text>}
          <Button variant="secondary" onClick={onRetry}>
            Зіграти ще раз
          </Button>
        </>
      ) : (
        <Button onClick={onRetry}>Ще раз</Button>
      )}
    </section>
  );
}

export default function CatchDemo() {
  return <CatchGame />;
}

/**
 * Повзунок керування платформою (власник 19.11.2026), у ручному стилі DS: доріжка — лінія ручкою, ручка — мала
 * копія платформи тієї самої ширини (112 із 390 LU) і на тому самому місці, тож видно, де платформа.
 * Тягнеш ручку — платформа їде; тап по доріжці ставить платформу туди. Для зчитувача екрана й клавіатури —
 * прихований `input type="range"` з тим самим значенням.
 */
function PlatformSlider({
  left,
  disabled,
  onMove,
}: {
  left: number;
  disabled: boolean;
  onMove: (centerX: number) => void;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const grab = useRef<number | null>(null);
  const P = CATCH_PLATFORM;
  const W = SCENE.width;
  const H = 64;
  const center = left + P.width / 2;
  /** Клієнтська X → LU повзунка (viewBox 390 × 64, contain). */
  const toLu = (clientX: number): number | null => {
    const el = ref.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const scale = Math.min(r.width / W, r.height / H);
    if (!(scale > 0)) return null;
    return (clientX - r.left - (r.width - W * scale) / 2) / scale;
  };
  const down = (e: React.PointerEvent<SVGSVGElement>) => {
    if (disabled) return;
    const x = toLu(e.clientX);
    if (x === null) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    // Схопив ручку — тримаємо відступ (без стрибка); тап по доріжці — центр туди.
    grab.current = x >= left && x <= left + P.width ? x - center : 0;
    onMove(x - grab.current);
  };
  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    if (grab.current === null || disabled) return;
    const x = toLu(e.clientX);
    if (x !== null) onMove(x - grab.current);
  };
  const up = () => {
    grab.current = null;
  };
  const yMid = H / 2;
  return (
    <div className={`catch__slider${disabled ? ' catch__slider--off' : ''}`}>
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="xMidYMid meet"
        aria-hidden="true"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        {/* Доріжка ручкою від крайнього лівого до крайнього правого центру платформи. */}
        <PenLine
          x1={P.width / 2 - 20}
          y1={yMid}
          x2={P.maxLeft + P.width / 2 + 20}
          y2={yMid}
          seed={4101}
          weight={1.4}
          color={color.inkMuted}
        />
        <g transform={`translate(${left} 0)`}>
          <PenRoundRect
            x={0}
            y={8}
            width={P.width}
            height={H - 16}
            radius={12}
            fill={tint.mint}
            seed={4102}
            weight={1.6}
          />
          <text
            x={P.width / 2}
            y={yMid + 7}
            textAnchor="middle"
            fontSize={20}
            fontWeight={800}
            fill={color.ink}
          >
            ‹ ›
          </text>
        </g>
      </svg>
      <input
        className="sr-only"
        type="range"
        aria-label="Платформа: вліво або вправо"
        min={P.width / 2}
        max={P.maxLeft + P.width / 2}
        step={1}
        value={Math.round(center)}
        disabled={disabled}
        onChange={(e) => onMove(Number(e.currentTarget.value))}
      />
    </div>
  );
}
