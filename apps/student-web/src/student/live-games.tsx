/**
 * LEARN-ігри на словах учня (Self Mode): пакет із `GET /api/v1/contexts/{id}/game-input` (чернетка game-input-v1, N-26)
 * → обрана гра GAME-01…05. Ігри — компоненти з `src/games`, ті самі, що на демо-сторінках `/__games/*`.
 *
 * Факти показів (ADR-0009 §1–§2) гра надсилає на `POST /learning-blocks/{id}/exposures` (`use-game-facts.ts`);
 * qualified і готовність до TEST вирішує сервер (ТЗ §8.5, §9.3). Черга ігор — D-27 (прогрес у браузері).
 * D-41 (власник 26.11): у блоці одна гра (`blockGame`); після неї — перевірка («До перевірки»). У тестовому режимі
 * прототипу (/demo) — усі ігри, як і раніше.
 * D-52 (власник 02.12): після гри обов'язково вибрати всі слова блоку; вибір іде на сервер
 * (`POST /learning-blocks/{id}/recall`), сервер вирішує, чи зараховано гру. Не всі — «Гру не зараховано» й інша гра;
 * блок лишається відкритим, тож на іншому пристрої ці слова вчаться з карток (`recall-gate.ts` пам'ятає лише ігри).
 * Звук: правильне слово озвучується англійською (`games/game-audio.ts`, власник 18.11) — лише підтвердження вибору,
 * не AUDIO-показ; перемикач — на панелі.
 */
import type { BlockRecallResult, GameInputPackage } from '@ew/contracts/learning';
import { Button, Card, IconButton, PenLine, StatusMarker, Text } from '@ew/design-system';
import { Component, lazy, type ReactNode, Suspense, useCallback, useEffect, useState } from 'react';
import { type ApiClient, newIdempotencyKey } from '../api/client';
import { apiMessage } from '../api/messages';
import { useGameFacts } from './use-game-facts';
import { WordRecall } from './word-recall';
import { failedGames, recallFailed, recallPassed } from './recall-gate';
import { ExitButton } from '../games/exit-button';
import { ARCADE_EXIT, ExitLabel, LEARN_EXIT, NextGameLabel } from '../games/next-game-label';
import {
  blockMarks,
  chooseBlockGame,
  firstOpenGame,
  type GameOrderId,
  gameStatuses,
  gamesOpen,
  nextLaunchSeed,
  isInputNotReady,
  markGame,
  nextGame,
  readGameProgress,
} from './games-progress';
import {
  LIVE_POOL_MIN,
  catchContent,
  laneRunnerContent,
  liveProblem,
  platformJumpDistractors,
  seenWordCount,
  platformJumpItems,
  platformJumpMisspellings,
  popRushContent,
  wordWheelsItems,
  rotatePools,
  withTestTopUp,
  wrongOptions,
  WORD_WHEELS_POOL_TARGET,
} from '../games/live-content';
import { playFeedback, useGameSound } from '../games/game-audio';
import { useArcadePicks } from './arcade-picks';
import { useGameRecord } from './game-records';

export const LIVE_GAME_IDS = ['GAME-01', 'GAME-02', 'GAME-03', 'GAME-04', 'GAME-05'] as const;
export type LiveGameId = (typeof LIVE_GAME_IDS)[number];

export const CatchGame = lazy(() =>
  import('../games/catch/CatchDemo').then((m) => ({ default: m.CatchGame })),
);
export const PopRushGame = lazy(() =>
  import('../games/pop-rush/PopRushDemo').then((m) => ({ default: m.PopRushGame })),
);
export const LaneRunnerGame = lazy(() =>
  import('../games/lane-runner/LaneRunnerDemo').then((m) => ({ default: m.LaneRunnerGame })),
);
export const PlatformJump = lazy(() =>
  import('../games/platform-jump/PlatformJumpDemo').then((m) => ({
    default: m.PlatformJumpWithItems,
  })),
);
export const WordWheels = lazy(() =>
  import('../games/word-wheels/WordWheelsDemo').then((m) => ({ default: m.WordWheelsWithItems })),
);

/** Runtime гри кидає LEARN_GAME_INPUT_NOT_READY / *_INPUT_NOT_READY, коли слова не проходять preflight (Shared §3). */
export class GameBoundary extends Component<
  { children: ReactNode; onExit: () => void; notOffered: (reason: string) => ReactNode },
  { error: string | null }
> {
  override state = { error: null as string | null };
  static getDerivedStateFromError(e: unknown) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
  override render() {
    if (this.state.error === null) return this.props.children;
    // Слова не пройшли preflight гри (Shared §3) → у цьому блоці гру не пропонують (ADR-0009 §5).
    if (isInputNotReady(this.state.error)) return this.props.notOffered(this.state.error);
    return (
      <Card className="st-learn__empty" seed={391}>
        <Text as="h1" variant="h2">
          Гра не запустилася
        </Text>
        <StatusMarker status="error">{this.state.error}</StatusMarker>
        <ExitButton onClick={this.props.onExit} long />
      </Card>
    );
  }
}

/** D-52: після гри вибрали не всі слова блоку — гру не зараховано, далі інша гра з тими самими словами. */
function NotCounted({
  right,
  need,
  missed,
  extra,
  onOther,
  onExit,
}: {
  right: number;
  need: number;
  /** План 1.6: назвати, які слова пропущено / вибрано зайвими — інакше незрозуміло, що не так. */
  missed: readonly string[];
  extra: readonly string[];
  onOther: () => void;
  onExit: () => void;
}) {
  return (
    <Card className="st-learn__empty" seed={392}>
      <Text as="h1" variant="h2">
        Гру не зараховано
      </Text>
      <Text variant="bodyLarge">{`Ти вибрав(ла) ${right} з ${need} слів, які вчив(ла).`}</Text>
      {missed.length > 0 && <Text>{`Не вибрано: ${missed.join(', ')}.`}</Text>}
      {extra.length > 0 && <Text>{`Цих слів у грі не було: ${extra.join(', ')}.`}</Text>}
      <Text tone="muted">
        Зіграй в іншу гру з цими словами — і знову вибери всі слова. Тоді можна йти далі.
      </Text>
      <Button onClick={onOther}>До іншої гри</Button>
      <ExitButton onClick={onExit} long />
    </Card>
  );
}

/** Гра не підходить до слів цього блоку: позначаємо «пропущено» й пропонуємо наступну (ADR-0009 §5). */
function NotOffered({
  reason,
  onMark,
  onNext,
  onExit,
}: {
  reason: string;
  onMark: () => void;
  onNext: (() => void) | null;
  onExit: () => void;
}) {
  useEffect(() => {
    onMark();
  }, [onMark]);
  return (
    <Card className="st-learn__empty" seed={389}>
      <Text as="h1" variant="h2">
        Ця гра сьогодні не підходить до твоїх слів
      </Text>
      <Text variant="bodyLarge">{reason}</Text>
      {onNext && <Button onClick={onNext}>Наступна гра</Button>}
      <ExitButton onClick={onExit} long />
    </Card>
  );
}

/** Звук ігор (озвучка правильного слова англійською); стан — не лише кольором: текст і aria-pressed. */
export function SoundToggle() {
  const [on, setOn] = useGameSound();
  return (
    // Компактна кругла кнопка: смужка над грою не з'їдає висоту сцени на телефоні. Стан — не лише кольором:
    // вимкнений звук перекреслено ручкою, і назва кнопки каже стан.
    <span className="st-livegame__sound">
      <IconButton
        icon="speaker"
        label={on ? 'Звук увімкнено' : 'Звук вимкнено'}
        aria-pressed={on}
        onClick={() => setOn(!on)}
      />
      {!on && (
        <svg className="st-livegame__strike" viewBox="0 0 44 44" aria-hidden="true">
          <PenLine x1={12} y1={32} x2={32} y2={12} seed={4404} weight={1.8} />
        </svg>
      )}
    </span>
  );
}

type Load =
  | { status: 'loading' }
  | { status: 'ok'; pkg: GameInputPackage }
  | { status: 'error'; message: string };

/** Ігри, що самі питають «Які слова ти щойно вчив?» після спроби (Catch §10.1; Pop Rush). */
const OWN_RECALL = new Set<GameOrderId>(['GAME-01', 'GAME-02']);

/** Підписи виходу за місцем гри: у навчальному циклі — «Назад до навчання» (план 1.4). */
export function LiveGame(props: Parameters<typeof LiveGameInner>[0]) {
  return (
    <ExitLabel.Provider value={props.learnFlow ? LEARN_EXIT : ARCADE_EXIT}>
      <LiveGameInner {...props} />
    </ExitLabel.Provider>
  );
}

function LiveGameInner({
  api,
  contextId,
  gameId,
  onExit: onArcadeExit,
  onLearn,
  onPlay,
  onCheck,
  playedGameIds = [],
  learnFlow = false,
}: {
  api: ApiClient;
  contextId: string;
  gameId: LiveGameId;
  onExit: () => void;
  onLearn: () => void;
  /** Перейти до іншої гри черги (Shared §5: «Наступна гра»). */
  onPlay: (gameId: LiveGameId) => void;
  /** D-41: гру блоку пройдено — далі (перевірка або наступні слова). */
  onCheck: () => void;
  /** D-41: ігри, у які з цими словами вже грали — блок повторення бере іншу. */
  playedGameIds?: readonly string[];
  /** D-41: гра навчального циклу з «Вчити» (одна гра блоку → «відміть слова» → «Далі»); інакше — вільна гра. */
  learnFlow?: boolean;
}) {
  // План 1.4 (оцінка 02.12): з гри навчального циклу вихід — назад до «Вчити», а не в розділ «Ігри»; посеред гри —
  // через підтвердження (гру не буде зараховано, D-52).
  const onExit = learnFlow ? onLearn : onArcadeExit;
  const [askExit, setAskExit] = useState(false);
  const requestExit = learnFlow ? () => setAskExit(true) : onExit;
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  /** D-41: після гри навчального циклу — «Які слова ти щойно вчив?» (для ігор без власного кроку). */
  const [recall, setRecall] = useState(false);
  /** D-52: вибір у «Які слова ти вчив?» усередині Catch / Pop Rush (подія `recall_submitted`). */
  const [ownRecall, setOwnRecall] = useState<readonly string[] | null>(null);
  /** D-52: вибрали не всі слова — гру не зараховано (рішення сервера). */
  const [notCounted, setNotCounted] = useState<{
    right: number;
    need: number;
    picked: readonly string[];
  } | null>(null);
  /** D-52: вибір надсилається на сервер; помилка мережі — можна повторити тим самим ключем. */
  const [sending, setSending] = useState<{ ids: readonly string[]; key: string } | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const sendFacts = useGameFacts(
    api,
    load.status === 'ok' ? load.pkg : null,
    gameId as GameOrderId,
  );
  // D-34: рекорд гри рахується з тих самих подій і показується на панелі до старту й під час гри.
  const record = useGameRecord(contextId, gameId as GameOrderId);
  const observeRecord = record.observe;
  // D-43: правильні вибори слова в навчальній грі теж рахуються для правила «нове слово без помилок до 3 виборів».
  const observePicks = useArcadePicks(contextId, gameId as GameOrderId);
  const onAttemptEvents = useCallback(
    (attemptId: string, events: readonly unknown[]) => {
      sendFacts(attemptId, events);
      observeRecord(attemptId, events);
      observePicks(attemptId, events);
      for (const e of events as { type?: string; selected_learning_item_ids?: string[] }[])
        if (e?.type === 'recall_submitted') setOwnRecall(e.selected_learning_item_ids ?? []);
    },
    [sendFacts, observeRecord, observePicks],
  );
  useEffect(() => {
    let live = true;
    void api.get<GameInputPackage>(`/api/v1/contexts/${contextId}/game-input`).then((r) => {
      if (!live) return;
      if (!r.ok) return setLoad({ status: 'error', message: apiMessage(r.code) });
      // Рішення власника 24.11: кожен запуск гри — інші дистрактори й відомі слова (seed запуску, ТЗ §20.9).
      const pkg = r.data.block_id
        ? rotatePools(r.data, nextLaunchSeed(contextId, r.data.block_id, gameId as GameOrderId))
        : r.data;
      setLoad({ status: 'ok', pkg });
    });
    return () => {
      live = false;
    };
  }, [api, contextId, gameId]);

  if (load.status === 'loading')
    return (
      <Text tone="muted" className="st-loading">
        Завантажую слова…
      </Text>
    );
  if (load.status === 'error')
    return (
      <Card className="st-learn__empty" seed={381}>
        <StatusMarker status="error">{load.message}</StatusMarker>
        <ExitButton onClick={onExit} long />
      </Card>
    );
  let pkg = load.pkg;
  const problem = liveProblem(pkg, OWN_RECALL.has(gameId as GameOrderId));
  if (problem)
    return (
      <Card className="st-learn__empty" seed={383}>
        <Text as="h1" variant="h2">
          Спершу познайомся з новими словами
        </Text>
        <Text variant="bodyLarge">
          Ігри будуються навколо 5 слів, які ти зараз вчиш. Відкрий «Вчити», а потім повертайся
          грати.
        </Text>
        <Button onClick={onLearn}>Вчити</Button>
        <ExitButton onClick={onExit} long />
      </Card>
    );

  // D-37 → рішення власника 24.11: усі ігри відкриті одразу (ALL_GAMES_OPEN); закриту гру не запускаємо за посиланням.
  const blockId = pkg.block_id!;
  const progress = readGameProgress(contextId, blockId);
  if (!gamesOpen(contextId, blockId))
    return (
      <Card className="st-learn__empty" seed={385}>
        <Text as="h1" variant="h2">
          Спершу переглянь картки
        </Text>
        <Text variant="bodyLarge">
          Ігри відкриються, коли ти прогорнеш усі картки з новими словами цього блоку.
        </Text>
        <Button onClick={onLearn}>До карток</Button>
        <ExitButton onClick={onExit} long />
      </Card>
    );
  // D-41: у навчальному циклі — одна гра блоку; зі сторінки «Ігри» — будь-яка (власник 26.11 22:07).
  const single = learnFlow;
  const failed = failedGames(contextId, blockId);
  const ownGame = single
    ? chooseBlockGame(
        contextId,
        blockId,
        blockMarks(progress, pkg.block_items.length),
        playedGameIds,
        failed,
      )
    : gameId;
  // D-52: після незарахованої гри `ownGame` уже інша — спершу показати «Гру не зараховано», а не цей екран.
  if (single && gameId !== ownGame && !notCounted && !sending && !recall)
    return (
      <Card className="st-learn__empty" seed={386}>
        <Text as="h1" variant="h2">
          Для цих слів випала інша гра
        </Text>
        <Text variant="bodyLarge">Зіграй у неї — і переходь далі.</Text>
        <Button onClick={() => onPlay(ownGame)}>До гри</Button>
        <ExitButton onClick={onExit} long />
      </Card>
    );
  const statuses = gameStatuses(progress, blockId);
  if (!single && statuses[gameId] === 'locked') {
    const open = firstOpenGame(progress, blockId);
    return (
      <Card className="st-learn__empty" seed={387}>
        <Text as="h1" variant="h2">
          Ця гра ще закрита
        </Text>
        <Text variant="bodyLarge">Спершу пройди гру, яка зараз відкрита.</Text>
        {open && <Button onClick={() => onPlay(open)}>До відкритої гри</Button>}
        <ExitButton onClick={onExit} long />
      </Card>
    );
  }
  const id = gameId as GameOrderId;
  const completed = () => markGame(contextId, blockId, id, 'done');
  const skipped = () => markGame(contextId, blockId, id, 'skipped');
  const next = nextGame(id, blockId, progress);
  const goNext = next ? () => onPlay(next) : null;
  // D-52: вибір слів — факт для сервера; він вирішує, чи зараховано гру (лише коли вибрано всі слова блоку).
  const sendRecall = (ids: readonly string[], key: string) => {
    setSending({ ids, key });
    setSendError(null);
    void api
      .command<BlockRecallResult>(
        `/api/v1/learning-blocks/${blockId}/recall`,
        { game_id: id, selected_learning_item_ids: [...new Set(ids)] },
        key,
      )
      .then((r) => {
        if (!r.ok) {
          setSendError(apiMessage(r.code));
          return;
        }
        setSending(null);
        setRecall(false);
        if (r.data.passed) {
          recallPassed(contextId, blockId);
          onCheck();
        } else {
          recallFailed(contextId, blockId, id);
          playFeedback('wrong');
          setNotCounted({ right: r.data.correct_count, need: r.data.need, picked: ids });
        }
      });
  };
  const finishRecall = (ids: readonly string[]) => sendRecall(ids, newIdempotencyKey());
  const toNext = () => {
    completed();
    // D-41: Catch і Pop Rush мають «Які слова ти вчив?» усередині; іншим іграм цей крок показує обгортка.
    if (single && !OWN_RECALL.has(id)) setRecall(true);
    // Гра скінчилась до вибору слів (напр. GAME OVER) — вибір порожній, сервер гру не зарахує.
    else if (single) finishRecall(ownRecall ?? []);
    else if (next) onPlay(next);
    else onExit();
  };
  /** Інша гра з тими самими словами (D-52) — після незарахованої чи програної. */
  const playOther = () =>
    onPlay(
      chooseBlockGame(
        contextId,
        blockId,
        blockMarks(readGameProgress(contextId, blockId), pkg.block_items.length),
        playedGameIds,
        failedGames(contextId, blockId),
      ),
    );
  // Програш у грі з фінішем (Lane Runner, Platform Jump) — не глухий кут: гру не зараховано, можна взяти іншу.
  const onOtherGame = single
    ? () => {
        recallFailed(contextId, blockId, id);
        playOther();
      }
    : undefined;
  const notOffered = (reason: string) => (
    <NotOffered reason={reason} onMark={skipped} onNext={goNext} onExit={onExit} />
  );

  // Ігри, яким потрібно більше слів, ніж учень уже бачив (ADR-0009 §5; GAME-05 §2): не-введені слова не стають
  // навчальними цілями, тож у цьому блоці гру не пропонують — черга йде далі.
  const need =
    gameId === 'GAME-03'
      ? LIVE_POOL_MIN.laneRunner
      : gameId === 'GAME-04'
        ? LIVE_POOL_MIN.platformJump
        : gameId === 'GAME-05'
          ? LIVE_POOL_MIN.wordWheels
          : 0;
  // Власник 24.11 («на даний момент відкрий всі ігри»): гру можна відкрити завжди — бракуючі слова добираються
  // з іще не введених (раніше лише в тестовому режимі; відступ від ADR-0009 §5 — у DELTA_design_home_tree.md).
  const introduced = seenWordCount(pkg);
  // E-35: Platform Jump питає лише про слова учня — бракує тільки неправильних відповідей.
  if (gameId !== 'GAME-04')
    pkg = withTestTopUp(pkg, gameId === 'GAME-05' ? WORD_WHEELS_POOL_TARGET : need);
  const jumpDistractors = gameId === 'GAME-04' ? platformJumpDistractors(pkg) : [];
  const have = seenWordCount(pkg) + jumpDistractors.length;
  if (have < need)
    return notOffered(
      `Для неї потрібно щонайменше ${need} слів, які ти вже вчив. Зараз їх ${have} — переходь до наступної гри.`,
    );

  if (sending)
    return (
      <Card className="st-learn__empty" seed={393}>
        {sendError ? (
          <>
            <StatusMarker status="error">{sendError}</StatusMarker>
            <Button onClick={() => sendRecall(sending.ids, sending.key)}>Спробувати ще раз</Button>
          </>
        ) : (
          <Text tone="muted" className="st-loading">
            Перевіряю вибір…
          </Text>
        )}
      </Card>
    );

  if (notCounted)
    return (
      <div className="st-livegame st-livegame--recall">
        <NotCounted
          right={notCounted.right}
          need={notCounted.need}
          missed={pkg.block_items
            .filter((i) => !notCounted.picked.includes(i.learning_item_id))
            .map((i) => i.english_form)}
          extra={wrongOptions(pkg)
            .filter((i) => notCounted.picked.includes(i.learning_item_id))
            .map((i) => i.english_form)}
          onOther={playOther}
          onExit={onExit}
        />
      </div>
    );

  if (recall)
    return (
      <div className="st-livegame st-livegame--recall">
        <WordRecall
          targets={pkg.block_items.map((i) => i.english_form)}
          distractors={wrongOptions(pkg).map((i) => i.english_form)}
          seed={`${blockId}:${gameId}:${failed.length}`}
          onDone={(_right, _need, picked) => {
            // Англійська форма → id слова (блоку чи дистрактора); рішення — на сервері.
            const byForm = new Map(
              [...wrongOptions(pkg), ...pkg.block_items].map((i) => [
                i.english_form,
                i.learning_item_id,
              ]),
            );
            finishRecall(picked.map((w) => byForm.get(w)).filter((x): x is string => !!x));
          }}
        />
      </div>
    );

  let game: ReactNode;
  switch (gameId) {
    case 'GAME-01':
      game = (
        <CatchGame
          content={catchContent(pkg)}
          onCompleted={completed}
          onAttemptEvents={onAttemptEvents}
          onNextGame={toNext}
        />
      );
      break;
    case 'GAME-02':
      game = (
        <PopRushGame
          content={popRushContent(pkg)}
          onCompleted={completed}
          onAttemptEvents={onAttemptEvents}
          onNextGame={toNext}
        />
      );
      break;
    case 'GAME-03':
      game = (
        <LaneRunnerGame
          content={laneRunnerContent(pkg)}
          onOtherGame={onOtherGame}
          onCompleted={completed}
          onAttemptEvents={onAttemptEvents}
          onNextGame={toNext}
        />
      );
      break;
    case 'GAME-04':
      game = (
        <PlatformJump
          items={platformJumpItems(pkg)}
          distractorItems={jumpDistractors}
          misspellings={platformJumpMisspellings(pkg)}
          onOtherGame={onOtherGame}
          onExit={requestExit}
          onCompleted={completed}
          onAttemptEvents={onAttemptEvents}
          onNextGame={toNext}
        />
      );
      break;
    case 'GAME-05':
      game = (
        <WordWheels
          items={wordWheelsItems(pkg)}
          blockCount={pkg.block_items.length}
          introducedCount={introduced}
          onExit={requestExit}
          onCompleted={completed}
          onAttemptEvents={onAttemptEvents}
          onNextGame={toNext}
        />
      );
      break;
  }
  const ownExit = gameId === 'GAME-04' || gameId === 'GAME-05';
  return (
    <div className="st-livegame" data-game={gameId}>
      <div className="st-livegame__bar">
        {!ownExit && (
          <IconButton
            icon="back"
            label={learnFlow ? LEARN_EXIT.long : ARCADE_EXIT.long}
            onClick={requestExit}
          />
        )}
        <Text
          className="st-livegame__record"
          variant="label"
          tone={record.newRecord ? undefined : 'muted'}
          aria-live="polite"
        >
          {record.label === null
            ? 'Рекорду ще немає — встанови перший!'
            : record.newRecord
              ? `Новий рекорд: ${record.label}!`
              : `Рекорд: ${record.label}`}
        </Text>
        <SoundToggle />
      </div>
      {askExit && (
        <div className="st-livegame__confirm" role="alertdialog" aria-label="Вийти з гри?">
          <Card seed={394}>
            <Text as="h2" variant="h3">
              Вийти з гри?
            </Text>
            <Text>Гру не буде зараховано — ці слова доведеться пограти ще раз.</Text>
            <Button variant="destructive" onClick={onExit}>
              Вийти до навчання
            </Button>
            <Button variant="secondary" onClick={() => setAskExit(false)}>
              Грати далі
            </Button>
          </Card>
        </div>
      )}
      <GameBoundary
        onExit={onExit}
        notOffered={() =>
          notOffered(
            'Деякі слова цього блоку не підходять для цієї гри (наприклад, задовгі). Переходь до наступної гри.',
          )
        }
      >
        <Suspense
          fallback={
            <Text tone="muted" className="st-loading">
              Завантажую гру…
            </Text>
          }
        >
          <NextGameLabel.Provider value={single ? 'Далі' : 'Наступна гра'}>
            {game}
          </NextGameLabel.Provider>
        </Suspense>
      </GameBoundary>
    </div>
  );
}
