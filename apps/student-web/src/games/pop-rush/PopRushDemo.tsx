/**
 * Внутрішня демо-сторінка GAME-02 Pop Rush — /__games/pop-rush. Не продуктовий екран і не входить у навігацію.
 * Грає на синтетичних словах без входу й сервера.
 *
 * Логіка — `@ew/learn-runtime` (Pop Rush §3–§13); тут лише рендер, input і життєвий цикл сторінки:
 * - сцена 390×620 LU, contain-scale, minPlayScale 0.80 → VIEWPORT_BLOCKED (Shared §10);
 * - HUD і target-card займають y 0…160 LU, gameplay zone — нижче (рішення агента, див. wave-scheduler);
 * - plaques: білий фон (§6), контур «ручкою» (DS v1.3), Inter 400 (D-16 п. 6); фідбек — «+4 с» / «−3 с» сили (D-32) і ✓ / ✕, не лише колір (§8);
 * - tap / click / Enter / Space на об'єкті (§8); visibilitychange=hidden → пауза, відновлення лише кнопкою.
 * Поле — папір у клітинку DS замість суцільного #F1F2F4 з §6 (як у демо Catch); еталона поля Pop Rush немає (N-25).
 */
import { type EndlessRun } from '../endless';
import { EndlessVerdict, Lives } from '../endless-ui';
import { useInLearnFlow, useNextGameLabel } from '../next-game-label';
import {
  Button,
  ChoiceOption,
  FxCorrect,
  FxFly,
  FX_TIMING,
  fxFade,
  FxWrong,
  GraphPaper,
  Icon,
  PenLine,
  PenMarker,
  PenRect,
  PenTally,
  Text,
  color,
  seedFrom,
  useFxShake,
} from '@ew/design-system';
import {
  POP_RUSH_GEOMETRY,
  POP_RUSH_ENDLESS,
  POP_RUSH_TIMER,
  PopRushAttempt,
  createRngSeedHex,
  formatPopRushRemaining,
  preflightContentPackage,
  recallTagAccessibleName,
  viewportEligibility,
  type GameContentItem,
  type PopRushAttemptEvent,
  type PopRushObject,
} from '@ew/learn-runtime';
import { useCallback, useEffect, useId, useMemo, useReducer, useRef, useState } from 'react';
import { playFeedback, useCorrectWordAudio } from '../game-audio';
import {
  DEMO_GAMEPLAY_DISTRACTORS,
  DEMO_RECALL_DISTRACTORS,
  DEMO_TARGETS,
} from '../catch/demo-content';
import { SvgPictogram } from '../svg-pictogram';
import './pop-rush-demo.css';

const SCENE = { width: POP_RUSH_GEOMETRY.sceneWidth, height: POP_RUSH_GEOMETRY.sceneHeight };
const MIN_PLAY_SCALE = 0.8;
const FONT = "'Inter Variable', Inter, system-ui, sans-serif";
/** §6.2: 28 LU; вага плашок ігор — Inter 400 (D-16 п. 6). Той самий токен для виміру й рендеру (§2.1). */
const PLAQUE_WEIGHT = 400;
const PLAQUE_FONT = `${PLAQUE_WEIGHT} 28px ${FONT}`;
// Плашка-фідбек тримається, доки «+4 с» дограє (власник 19.11: «підтвердження не повна анімація»).
const FEEDBACK_MS = FX_TIMING.fly;

function cryptoRandomInt(bound: number): number {
  const limit = Math.floor(0x1_0000_0000 / bound) * bound;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0]! < limit) return buf[0]! % bound;
  }
}

function makeMeasure(): (text: string) => number {
  const ctx =
    typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
  if (!ctx) return (t) => t.length * 16;
  ctx.font = PLAQUE_FONT;
  return (t) => Math.ceil(ctx.measureText(t).width);
}

/** Вхід гри (GAME-02 §2, §10): 5 цілей; BASE — перші 4 зовнішні дистрактори, EXPANDED — решта. */
export interface PopRushContent {
  readonly targets: readonly GameContentItem[];
  readonly gameplayDistractors: readonly GameContentItem[];
  readonly recallDistractors: readonly GameContentItem[];
  /** D-49: п'ятірки слів для наступних циклів безкінечної гри (розділ «Ігри»). */
  readonly nextTargets?: (cycle: number) => readonly GameContentItem[];
}

export const POP_RUSH_DEMO_CONTENT: PopRushContent = {
  targets: DEMO_TARGETS,
  gameplayDistractors: DEMO_GAMEPLAY_DISTRACTORS,
  recallDistractors: DEMO_RECALL_DISTRACTORS,
};

function newAttempt(index: number, content: PopRushContent, endless = false): PopRushAttempt {
  return new PopRushAttempt({
    attempt_id: crypto.randomUUID(),
    attempt_index: index,
    rng_seed: createRngSeedHex((b) => {
      crypto.getRandomValues(b as Uint8Array<ArrayBuffer>);
    }),
    items: content.targets,
    baseDistractors: content.gameplayDistractors.slice(0, 4),
    expandedDistractors: content.gameplayDistractors.slice(4),
    measurePlaqueText: makeMeasure(),
    recallDistractorCandidates: content.recallDistractors,
    recallRandomInt: cryptoRandomInt,
    ...(endless ? { endless: { nextItems: content.nextTargets ?? (() => content.targets) } } : {}),
  });
}

interface Feedback {
  readonly object: PopRushObject;
  readonly correct: boolean;
  readonly at: number;
}

/** D-32: «+4 с» / «−3 с» — номінальна зміна сили (шкала показує фактичну, з cap). */
const BONUS_LABEL = `+${POP_RUSH_TIMER.correctBonusMs / 1000} с`;
const PENALTY_LABEL = `−${POP_RUSH_TIMER.wrongPenaltyMs / 1000} с`;
/** Нижче цієї частки шкала сили показує попередження (не лише колір: «!» і товстіший контур). */
const LOW_ENERGY_RATIO = 0.3;

export function PopRushGame({
  content = POP_RUSH_DEMO_CONTENT,
  onCompleted,
  onAttemptEvents,
  onNextGame,
  endless,
}: {
  content?: PopRushContent;
  /** D-49: безкінечна гра на рекорд — слова, на яких протримався (розділ «Ігри»). */
  endless?: EndlessRun;
  /** GAME-02 §12.1: COMPLETED (10/10 + recall ≥ 4/5) відкриває наступну гру. */
  onCompleted?: () => void;
  /** Усі події спроби — для фактів показу (ADR-0009 §1–§2; `src/student/use-game-facts.ts`). */
  onAttemptEvents?: (attemptId: string, events: readonly PopRushAttemptEvent[]) => void;
  onNextGame?: () => void;
}) {
  const nextLabel = useNextGameLabel();
  const inLearn = useInLearnFlow();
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
    () => preflightContentPackage(content.targets, { count: { exact: 5 } }),
    [content],
  );
  const [attempt, setAttempt] = useState(() => newAttempt(1, content, endless !== undefined));
  const attemptRef = useRef(attempt);
  useEffect(() => {
    attemptRef.current = attempt;
  }, [attempt]);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const [feedback, setFeedback] = useState<Feedback[]>([]);
  // DS-08 джус: серія правильних (палички) і лічильник помилок (здригання поля).
  const [streak, setStreak] = useState(0);
  const [wrongs, setWrongs] = useState(0);
  const shakeRef = useFxShake<SVGGElement>(wrongs);
  const [announce, setAnnounce] = useState('');
  // Власник 18.11: правильне слово озвучується англійською.
  const { say } = useCorrectWordAudio(content.targets);
  const stageRef = useRef<HTMLDivElement>(null);
  const clipId = `pop-scene-clip-${useId().replace(/:/g, '')}`;

  const restart = useCallback(() => {
    setFeedback([]);
    const e = endlessRef.current;
    if (e) {
      e.onRestart?.();
      setRunRecord(e.record);
    }
    setAttempt((prev) => newAttempt(prev.input.attempt_index + 1, content, e !== undefined));
  }, [content]);

  useEffect(() => {
    let raf = 0;
    const onEvents = (events: PopRushAttemptEvent[]) => {
      if (events.length) onAttemptEventsRef.current?.(attempt.input.attempt_id, events);
      for (const e of events) {
        if (e.type === 'object_tapped') {
          if (e.correct) say(e.object.learning_item_id, attempt.item(e.object.learning_item_id));
          setFeedback((f) => [...f, { object: e.object, correct: e.correct, at: e.at }]);
          if (e.correct) setStreak((n) => n + 1);
          else {
            setStreak(0);
            setWrongs((n) => n + 1);
            playFeedback('wrong');
          }
          setAnnounce(
            endlessRef.current
              ? e.correct
                ? 'Правильно'
                : 'Неправильно, мінус життя'
              : e.correct
                ? `Правильно, сила плюс ${POP_RUSH_TIMER.correctBonusMs / 1000} секунди`
                : `Неправильно, сила мінус ${POP_RUSH_TIMER.wrongPenaltyMs / 1000} секунди`,
          );
        } else if (e.type === 'pop_target_preview_started') {
          setFeedback([]);
        } else if (e.type === 'pop_attempt_completed') onCompletedRef.current?.();
      }
      // D-50: рекорд — правильні вибори; закінчились життя — кінець забігу.
      const run = endlessRef.current;
      const over = events.some((x) => x.type === 'pop_attempt_failed');
      if (run && (over || events.some((x) => x.type === 'object_tapped')))
        run.onScore(attempt.correctChoices, over);
    };
    const loop = (ts: number) => {
      onEvents(attempt.frame(ts));
      rerender();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [attempt, say]);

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

  if (!preflight.ok) {
    return (
      <GraphPaper className="ew-root">
        <main className="pop">
          <Text as="h1" variant="h1">
            Pop Rush не запускається
          </Text>
          <Text tone="error">{preflight.code}</Text>
        </main>
      </GraphPaper>
    );
  }

  const phase = attempt.phase;
  const session = attempt.session;
  const engine = attempt.engine;
  const now = attempt.activeTimeMs;
  const isScene = phase === 'TARGET_PREVIEW' || phase === 'ACTIVE_TARGET';
  const target = session ? attempt.item(session.learning_item_id) : undefined;
  const targetText =
    target && session
      ? session.direction === 'UA_TO_EN'
        ? target.ukrainian_display_form
        : target.english_display_form
      : '';
  const directionLabel =
    session?.direction === 'UA_TO_EN' ? 'Українська → англійська' : 'Англійська → українська';
  // D-32: таймер слова (скільки ще протриматися) і сила (шкала, спільна для всієї гри).
  const surviveMs =
    phase === 'ACTIVE_TARGET' && engine ? engine.surviveRemainingMs : POP_RUSH_TIMER.surviveMs;
  const energyMs = attempt.energyMs;
  const activeFeedback = feedback.filter((f) => now - f.at < FEEDBACK_MS);

  return (
    <GraphPaper className="ew-root">
      <main className={isScene ? 'pop pop--scene' : 'pop'}>
        <p className="sr-only" aria-live="polite">
          {announce}
        </p>

        {isScene && (
          <>
            <div className="pop__bar">
              <Text variant="label">
                {endless
                  ? `Слово ${attempt.wordNumber} · ✓ ${attempt.correctChoices}`
                  : `Ціль ${session?.target_session_index ?? '—'}/10`}
                <span className="sr-only" hidden={!!endless}>
                  , завершено {attempt.completedSessions} з 10, протриматися ще{' '}
                  {formatPopRushRemaining(surviveMs)} секунди, сила{' '}
                  {formatPopRushRemaining(energyMs)} секунди
                </span>
              </Text>
              {endless && <Lives left={attempt.lives} max={POP_RUSH_ENDLESS.lives} />}
              <Button variant="secondary" onClick={() => attempt.pause()} aria-label="Пауза">
                ❚❚
              </Button>
            </div>
            <div ref={stageRef} className="pop__stage">
              <svg
                viewBox={`0 0 ${SCENE.width} ${SCENE.height}`}
                preserveAspectRatio="xMidYMid meet"
                role="group"
                aria-label="Ігрове поле Pop Rush"
              >
                <defs>
                  <clipPath id={clipId}>
                    <rect x={0} y={0} width={SCENE.width} height={SCENE.height} />
                  </clipPath>
                </defs>
                <g clipPath={`url(#${clipId})`} ref={shakeRef}>
                  {endless ? (
                    <HitsHud hits={attempt.hitsOnWord} need={POP_RUSH_ENDLESS.hitsPerWord} />
                  ) : (
                    <Hud
                      completed={attempt.completedSessions}
                      current={session?.target_session_index ?? 0}
                      surviveMs={surviveMs}
                      energyMs={energyMs}
                    />
                  )}
                  <TargetCard direction={directionLabel} text={targetText} streak={streak} />
                  {engine?.activeObjects.map((o) => (
                    <Plaque key={o.object_id} o={o} onActivate={() => attempt.tap(o.object_id)} />
                  ))}
                  {activeFeedback.map((f) => (
                    <TapFeedback
                      key={f.object.object_id}
                      f={f}
                      age={now - f.at}
                      labels={endless ? ['+1', '−1 ❤'] : undefined}
                    />
                  ))}
                  {phase === 'TARGET_PREVIEW' && (
                    <Preview direction={directionLabel} text={targetText} />
                  )}
                </g>
              </svg>
              {attempt.suspension && (
                <div
                  className="pop__overlay"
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
                      <Button variant="secondary" onClick={() => attempt.exitEarly()}>
                        Вийти з гри
                      </Button>
                    </>
                  )}
                </div>
              )}
            </div>
          </>
        )}

        {(phase === 'RECALL_SELECT' || phase === 'RECALL_CHECKED') && (
          <section className="pop__screen" aria-labelledby="pop-recall-title">
            <Text as="h1" variant="h1" id="pop-recall-title">
              Які слова ти щойно вчив?
            </Text>
            <Text tone="muted">
              Вибери рівно 5 слів. Вибрано: {attempt.selectedRecallIds.size}/5
            </Text>
            <div className="pop__tags">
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
                    seed={seedFrom(`pop-recall:${t.learning_item_id}`)}
                    aria-label={result ? recallTagAccessibleName(t, result) : t.label}
                    aria-disabled={phase !== 'RECALL_SELECT' || undefined}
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
            {phase === 'RECALL_SELECT' ? (
              <Button disabled={!attempt.canSubmitRecall} onClick={() => attempt.submitRecall()}>
                Готово
              </Button>
            ) : (
              <Button onClick={() => attempt.continueAfterRecall()}>Продовжити</Button>
            )}
          </section>
        )}

        {attempt.result && endless && (
          <section className="pop__screen" aria-labelledby="pop-result-title">
            <Text as="h1" variant="h1" id="pop-result-title">
              Життя закінчились
            </Text>
            <Text variant="h2">Правильних виборів: {attempt.correctChoices}</Text>
            <EndlessVerdict score={attempt.correctChoices} record={runRecord} unit="" />
            <Text tone="muted">Слів пройдено: {attempt.completedSessions}</Text>
            <Button onClick={restart}>Ще раз</Button>
            {onNextGame && (
              <Button variant="secondary" onClick={onNextGame}>
                Інша гра
              </Button>
            )}
          </section>
        )}
        {attempt.result && !endless && (
          <section className="pop__screen" aria-labelledby="pop-result-title">
            <Text
              as="h1"
              variant="h1"
              id="pop-result-title"
              tone={attempt.result.status === 'success' && !inLearn ? 'success' : 'ink'}
            >
              {attempt.result.status === 'success'
                ? inLearn
                  ? 'Гру зіграно'
                  : '«Швидкий вибір» завершено'
                : attempt.result.failure_reason === 'circle_incomplete'
                  ? 'Коло не завершено'
                  : attempt.result.failure_reason === 'energy_depleted'
                    ? 'Сила закінчилась'
                    : '«Швидкий вибір» не завершено'}
            </Text>
            {attempt.result.failure_reason === 'energy_depleted' && (
              <Text tone="muted">
                Натискай правильні слова швидше й обережніше — кожне правильне додає силу, кожне
                неправильне забирає.
              </Text>
            )}
            <dl className="pop__stats">
              <dt>Завершено цілей</dt>
              <dd>{attempt.result.completed_sessions}/10</dd>
              <dt>Правильних натискань</dt>
              <dd>{attempt.result.correct_taps}</dd>
              <dt>Неправильних натискань</dt>
              <dd>{attempt.result.wrong_taps}</dd>
              <dt>Точність</dt>
              <dd>
                {attempt.result.pop_accuracy === null ? '—' : `${attempt.result.pop_accuracy}%`}
              </dd>
              <dt>Перевірка пам'яті</dt>
              <dd>
                {attempt.result.recall_correct === null
                  ? '—'
                  : `${attempt.result.recall_correct}/5`}
              </dd>
            </dl>
            {attempt.result.status === 'success' ? (
              <>
                <Button disabled={!onNextGame} onClick={onNextGame}>
                  {nextLabel}
                </Button>
                {!onNextGame && <Text tone="muted">У демо наступної гри немає.</Text>}
                <Button variant="secondary" onClick={restart}>
                  Зіграти ще раз
                </Button>
              </>
            ) : (
              <Button onClick={restart}>Ще раз</Button>
            )}
          </section>
        )}
      </main>
    </GraphPaper>
  );
}

/**
 * §11 + D-32: segmented progress 0/10…10/10 (поточний сегмент заповнюється, поки триває слово), числовий таймер
 * слова і шкала сили. Попередження про малу силу — не лише колір: позначка «!» і товстіший контур.
 */
/** DS-08 F10: шкала заповнюється штрихуванням 45°, а не суцільною заливкою. */
function HatchFill({
  x,
  y,
  width,
  height,
  color: tone = color.ink,
  opacity = 0.6,
}: {
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
  opacity?: number;
}) {
  const step = 5;
  const n = Math.floor(width / step);
  let d = '';
  for (let i = 0; i <= n; i++) {
    const x0 = x + i * step;
    const j = ((i * 37) % 7) / 7 - 0.5;
    d += `M${x0.toFixed(1)} ${(y + height + j * 0.6).toFixed(1)}L${Math.min(x + width, x0 + height * 0.7).toFixed(1)} ${(y + j).toFixed(1)}`;
  }
  return (
    <path
      d={d}
      stroke={tone}
      strokeWidth={1.1}
      strokeLinecap="round"
      opacity={opacity}
      fill="none"
    />
  );
}

function Hud({
  completed,
  current,
  surviveMs,
  energyMs,
}: {
  completed: number;
  current: number;
  surviveMs: number;
  energyMs: number;
}) {
  const segW = 30;
  const gap = (366 - segW * 10) / 9;
  const barX = 140;
  const barW = 238;
  const ratio = Math.max(0, Math.min(1, energyMs / POP_RUSH_TIMER.energyCapMs));
  const low = ratio < LOW_ENERGY_RATIO;
  const tone = low ? color.error : color.ink;
  const wordProgress = Math.max(0, Math.min(1, 1 - surviveMs / POP_RUSH_TIMER.surviveMs));
  return (
    <g aria-hidden="true">
      {Array.from({ length: 10 }, (_, i) => {
        const x = 12 + i * (segW + gap);
        const done = i < completed;
        const isCurrent = i + 1 === current && !done;
        const fill = done ? 1 : isCurrent ? wordProgress : 0;
        return (
          <g key={i}>
            {fill > 0 && (
              <HatchFill
                x={x + 2}
                y={14}
                width={(segW - 4) * fill}
                height={10}
                opacity={done ? 0.8 : 0.55}
              />
            )}
            <PenRect
              x={x}
              y={12}
              width={segW}
              height={14}
              seed={300 + i}
              weight={isCurrent ? 2 : 1}
              color={done || isCurrent ? color.ink : color.inkMuted}
            />
          </g>
        );
      })}
      <PenMarker
        x={6}
        y={40}
        width={64}
        height={22}
        seed={61}
        kind="yellow"
        rowHeight={22}
        swipe={false}
      />
      <text
        x={12}
        y={56}
        fontSize={18}
        fontWeight={800}
        fill={color.ink}
        style={{ fontFamily: FONT }}
      >
        {formatPopRushRemaining(surviveMs)} с
      </text>
      <text
        x={barX - 8}
        y={55}
        textAnchor="end"
        fontSize={15}
        fontWeight={700}
        fill={tone}
        style={{ fontFamily: FONT }}
      >
        {low ? '! сила' : 'сила'}
      </text>
      <HatchFill
        x={barX + 2}
        y={44}
        width={Math.max(0, (barW - 4) * ratio)}
        height={12}
        color={tone}
        opacity={low ? 0.8 : 0.6}
      />
      <PenRect
        x={barX}
        y={42}
        width={barW}
        height={16}
        seed={77}
        color={tone}
        weight={low ? 2 : 1}
      />
    </g>
  );
}

/** Власник 17.11.2026: картка з цільовим словом — знизу поля (y 524…608), плашки з'являються над нею. */
/** D-50: влучання в поточне слово — ●●○ (і текстом для читача екрана). */
function HitsHud({ hits, need }: { hits: number; need: number }) {
  return (
    <g role="img" aria-label={`Влучань у слово: ${hits} з ${need}`}>
      <text
        x={195}
        y={30}
        textAnchor="middle"
        fontSize={18}
        fontWeight={700}
        fill={color.ink}
        style={{ fontFamily: 'Inter, system-ui, sans-serif' }}
      >
        {'●'.repeat(Math.min(hits, need))}
        {'○'.repeat(Math.max(0, need - hits))}
      </text>
    </g>
  );
}

function TargetCard({
  direction,
  text,
  streak,
}: {
  direction: string;
  text: string;
  streak: number;
}) {
  // DS-08: без білої плашки; слово-ціль — під жовтим маркером, серія правильних — палички.
  const mw = Math.min(260, text.length * 17 + 24);
  return (
    <g aria-hidden="true">
      <PenMarker
        key={text}
        x={195 - mw / 2}
        y={562}
        width={mw}
        height={30}
        seed={text.length * 31 + 7}
        kind="yellow"
        rowHeight={30}
      />
      <PenRect x={40} y={524} width={310} height={84} seed={91} weight={1.6} />
      {streak > 0 && (
        <PenTally x={54} y={570} count={((streak - 1) % 10) + 1} seed={400} height={22} />
      )}
      <text
        x={195}
        y={546}
        textAnchor="middle"
        fontSize={12}
        fontWeight={600}
        fill={color.inkMuted}
        style={{ fontFamily: FONT }}
      >
        {direction}
      </text>
      <text
        x={195}
        y={584}
        textAnchor="middle"
        fontSize={28}
        fontWeight={800}
        fill={color.ink}
        style={{ fontFamily: FONT }}
      >
        {text}
      </text>
    </g>
  );
}

function Preview({ direction, text }: { direction: string; text: string }) {
  return (
    <g>
      <rect
        x={0}
        y={0}
        width={SCENE.width}
        height={SCENE.height}
        fill={color.paper}
        opacity={0.97}
      />
      <text
        x={195}
        y={270}
        textAnchor="middle"
        fontSize={16}
        fontWeight={600}
        fill={color.inkMuted}
        style={{ fontFamily: FONT }}
      >
        {direction}
      </text>
      {/* §4.1: target preview ≈ 50 LU. */}
      <text
        x={195}
        y={330}
        textAnchor="middle"
        fontSize={50}
        fontWeight={800}
        fill={color.ink}
        style={{ fontFamily: FONT }}
      >
        {text}
      </text>
      <PenLine x1={120} y1={356} x2={270} y2={356} seed={5} color={color.inkMuted} />
    </g>
  );
}

function Plaque({ o, onActivate }: { o: PopRushObject; onActivate: () => void }) {
  return (
    <g
      role="button"
      tabIndex={0}
      aria-label={o.text ?? 'піктограма'}
      className="pop__plaque"
      onPointerDown={(e) => {
        e.preventDefault();
        onActivate();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onActivate();
        }
      }}
    >
      {/* DS-08: без білої плашки; прозора заливка лишає зону дотику */}
      <rect x={o.x} y={o.y} width={o.width} height={o.height} fill="transparent" />
      <PenRect
        x={o.x}
        y={o.y}
        width={o.width}
        height={o.height}
        seed={o.spawn_sequence * 13}
        weight={1.4}
      />
      {o.modality === 'pictogram' && o.pictogram_id ? (
        <SvgPictogram
          href={o.pictogram_id}
          x={o.x + o.width * 0.1}
          y={o.y + (o.height - o.width * 0.8) / 2}
          size={Math.min(o.width, o.height) * 0.8}
          fill={color.ink}
        />
      ) : (
        <text
          x={o.x + o.width / 2}
          y={o.y + o.height / 2}
          textAnchor="middle"
          dominantBaseline="central"
          fontSize={POP_RUSH_GEOMETRY.textSize}
          fontWeight={PLAQUE_WEIGHT}
          fill={color.ink}
          style={{ fontFamily: FONT, pointerEvents: 'none' }}
        >
          {o.text}
        </text>
      )}
    </g>
  );
}

/** §8 + D-32: popup «+4 с» / «−3 с» сили і ✓ / ✕ — не лише колір (Shared accessibility). */
function TapFeedback({
  f,
  age,
  labels,
}: {
  f: Feedback;
  age: number;
  /** D-50: підписи безкінечної гри (правильне, неправильне). */
  labels?: readonly [string, string] | undefined;
}) {
  const o = f.object;
  const tone = f.correct ? color.success : color.error;
  const seed = o.spawn_sequence * 13;
  return (
    <g aria-hidden="true">
      <g opacity={fxFade(age, f.correct ? FX_TIMING.correct : FX_TIMING.wrong)}>
        {f.correct ? (
          <FxCorrect x={o.x} y={o.y} width={o.width} height={o.height} seed={seed} />
        ) : (
          <FxWrong x={o.x} y={o.y} width={o.width} height={o.height} seed={seed} />
        )}
        <PenRect
          x={o.x}
          y={o.y}
          width={o.width}
          height={o.height}
          seed={seed}
          weight={2.4}
          color={tone}
        />
        <text
          x={o.x + o.width / 2}
          y={o.y + o.height / 2}
          textAnchor="middle"
          dominantBaseline="central"
          fontSize={POP_RUSH_GEOMETRY.textSize}
          fontWeight={PLAQUE_WEIGHT}
          fill={tone}
          style={{ fontFamily: FONT }}
        >
          {f.correct ? '✓' : '✕'} {o.text}
        </text>
      </g>
      <FxFly
        x={o.x + o.width / 2}
        y={o.y - 8}
        text={labels ? labels[f.correct ? 0 : 1] : f.correct ? BONUS_LABEL : PENALTY_LABEL}
        tone={tone}
        size={18}
        age={age}
      />
    </g>
  );
}

export default function PopRushDemo() {
  return <PopRushGame />;
}
