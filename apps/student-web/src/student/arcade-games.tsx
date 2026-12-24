/**
 * Гра з розділу «Ігри» (D-43, власник 27.11.2026: «кнопка ігри це окрема історія, вона для того щоб діти розвивалися
 * там ми працюємо на рекорди і використовуємо всі слова з бази… перед початком кожної гри потрібно показувати рекорд
 * гравця!… сторінка з доступом до всіх ігор незалежно від того скільки гравець вивчив слів»).
 *
 * - Слова — `GET /api/v1/contexts/{id}/arcade-input` (уся база; спершу відомі, потім нові; щозапуску інші — seed).
 * - Ті самі п'ять ігор, що й у навчанні (`live-games.tsx`), але без навчального блоку: факти показів НЕ надсилаються,
 *   стани слів не змінюються (N-44 п. 2). Навчальний цикл — лише через «Вивчити нові слова» (D-41).
 * - Рекорд — окремий для розділу «Ігри» (`scope: 'arcade'`), видно на панелі до старту й під час гри.
 * - Нове слово без помилок, доки не обрано правильно 3 рази (`arcade-content.ts`, `arcade-picks.ts`).
 */
import type { ArcadeInputPackage, GameInputPackage } from '@ew/contracts/learning';
import { Button, Card, IconButton, StatusMarker, Text } from '@ew/design-system';
import { type ReactNode, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import type { ApiClient } from '../api/client';
import { apiMessage } from '../api/messages';
import { ArcadeWordFeed, arcadePackage } from '../games/arcade-content';
import { type EndlessRun, recordIntro } from '../games/endless';
import {
  catchContent,
  toContentItem,
  laneRunnerContent,
  platformJumpItems,
  platformJumpMisspellings,
  popRushContent,
  wordWheelsItems,
} from '../games/live-content';
import { NextGameLabel } from '../games/next-game-label';
import { readPicks, useArcadePicks } from './arcade-picks';
import { ARCADE_RECORD_LABELS, useArcadeRecord } from './game-records';
import type { GameOrderId } from './games-progress';
import {
  CatchGame,
  GameBoundary,
  LaneRunnerGame,
  LIVE_GAME_IDS,
  type LiveGameId,
  PlatformJump,
  PopRushGame,
  SoundToggle,
  WordWheels,
} from './live-games';

type Load =
  | { status: 'loading' }
  | { status: 'ok'; pkg: GameInputPackage; seed: string }
  | { status: 'error'; message: string };

/** Seed запуску: щоразу інші слова з бази (seed лише впорядковує вибірку на сервері, ТЗ §20.9 тут не діє). */
function launchSeed(): string {
  const id =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${performance.now().toString(36).replace('.', '')}`;
  return `arcade-${id}`;
}

export function nextArcadeGame(gameId: LiveGameId): LiveGameId {
  const i = LIVE_GAME_IDS.indexOf(gameId);
  return LIVE_GAME_IDS[(i + 1) % LIVE_GAME_IDS.length]!;
}

export function ArcadeGame({
  api,
  contextId,
  gameId,
  onExit,
  onPlay,
}: {
  api: ApiClient;
  contextId: string;
  gameId: LiveGameId;
  onExit: () => void;
  /** «Наступна гра» — наступна в списку розділу. */
  onPlay: (gameId: LiveGameId) => void;
}) {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const id = gameId as GameOrderId;
  // D-49: рекорд безкінечної гри — у природній одиниці гри; рахує сама гра (`EndlessRun.onScore`).
  const record = useArcadeRecord(contextId, id);
  const { best, report, reset } = record;
  const endless: EndlessRun = useMemo(
    () => ({ record: best, onScore: report, onRestart: reset }),
    [best, report, reset],
  );
  const observePicks = useArcadePicks(contextId, id);
  const onAttemptEvents = useCallback(
    (attemptId: string, events: readonly unknown[]) => observePicks(attemptId, events),
    [observePicks],
  );
  // Catch і Pop Rush не мають власного стартового екрана — рекорд перед стартом показує цей (D-43, D-49).
  const [started, setStarted] = useState(gameId !== 'GAME-01' && gameId !== 'GAME-02');

  useEffect(() => {
    let live = true;
    const seed = launchSeed();
    void api
      .get<ArcadeInputPackage>(`/api/v1/contexts/${contextId}/arcade-input?seed=${seed}`)
      .then((r) => {
        if (!live) return;
        if (!r.ok) return setLoad({ status: 'error', message: apiMessage(r.code) });
        const picks = readPicks(contextId);
        setLoad({ status: 'ok', pkg: arcadePackage(r.data, (w) => picks[w] ?? 0), seed });
      });
    return () => {
      live = false;
    };
  }, [api, contextId, gameId]);

  // D-56: безкінечні Catch / Pop Rush довантажують слова сторінками з усієї бази (той самий seed; новий прохід — новий).
  const feed = useMemo(() => {
    if (load.status !== 'ok') return null;
    const picks = readPicks(contextId);
    const seedOf = (round: number) => (round === 0 ? load.seed : `${load.seed}-r${round}`);
    return new ArcadeWordFeed(
      load.pkg,
      async (page, round) => {
        const r = await api.get<ArcadeInputPackage>(
          `/api/v1/contexts/${contextId}/arcade-input?seed=${seedOf(round)}&page=${page}`,
        );
        return r.ok ? r.data : null;
      },
      (w) => picks[w] ?? 0,
    );
  }, [api, contextId, load]);

  const next = nextArcadeGame(gameId);
  const toNext = () => onPlay(next);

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
        <Button variant="secondary" onClick={onExit}>
          До списку ігор
        </Button>
      </Card>
    );
  const pkg = load.pkg;
  if (pkg.block_items.length < 5)
    return (
      <Card className="st-learn__empty" seed={383}>
        <Text as="h1" variant="h2">
          Слів для гри поки немає
        </Text>
        <Text variant="bodyLarge">Спробуй трохи пізніше.</Text>
        <Button variant="secondary" onClick={onExit}>
          До списку ігор
        </Button>
      </Card>
    );

  const notOffered = (
    <Card className="st-learn__empty" seed={389}>
      <Text as="h1" variant="h2">
        Ця гра поки не підходить до твоїх слів
      </Text>
      <Text variant="bodyLarge">
        Деякі слова не підходять для цієї гри (наприклад, задовгі). Спробуй іншу гру.
      </Text>
      <Button onClick={toNext}>Наступна гра</Button>
      <Button variant="secondary" onClick={onExit}>
        До списку ігор
      </Button>
    </Card>
  );

  // D-49: безкінечні Catch і Pop Rush — ширший пул дистракторів і нові п'ятірки слів кожні 10 раундів.
  const flow = {
    ...catchContent(pkg),
    gameplayDistractors: pkg.extra_items.slice(0, 30).map(toContentItem),
  };
  const nextTargets = feed!.nextTargets;

  let game: ReactNode;
  switch (gameId) {
    case 'GAME-01':
      game = started ? (
        <CatchGame
          content={{ ...flow, nextTargets }}
          onAttemptEvents={onAttemptEvents}
          onNextGame={toNext}
          endless={endless}
        />
      ) : null;
      break;
    case 'GAME-02':
      game = started ? (
        <PopRushGame
          content={{ ...popRushContent(pkg), ...flow, nextTargets }}
          onAttemptEvents={onAttemptEvents}
          onNextGame={toNext}
          endless={endless}
        />
      ) : null;
      break;
    case 'GAME-03':
      game = (
        <LaneRunnerGame
          content={laneRunnerContent(pkg)}
          onAttemptEvents={onAttemptEvents}
          onNextGame={toNext}
          endless={endless}
        />
      );
      break;
    case 'GAME-04':
      game = (
        <PlatformJump
          items={platformJumpItems(pkg)}
          misspellings={platformJumpMisspellings(pkg)}
          onExit={onExit}
          onAttemptEvents={onAttemptEvents}
          onNextGame={toNext}
          endless={endless}
        />
      );
      break;
    case 'GAME-05':
      game = (
        <WordWheels
          items={wordWheelsItems(pkg)}
          blockCount={0}
          onExit={onExit}
          onAttemptEvents={onAttemptEvents}
          onNextGame={toNext}
          endless={endless}
        />
      );
      break;
  }
  if (!started)
    return (
      <Card className="st-learn__empty" seed={397} data-mode="arcade-start">
        <Text as="h1" variant="h2">
          {gameId === 'GAME-01' ? 'Лови слова' : 'Швидкий вибір'}
        </Text>
        <Text variant="bodyLarge">
          {gameId === 'GAME-01'
            ? 'Лови правильні слова. Раундів без кінця, предмети падають дедалі швидше. 3 життя: неправильне слово чи бомба забирає життя. Рекорд — скільки часу протримався.'
            : 'Угорі — слово. Лопай бульбашки з його перекладом: 3 правильні — наступне слово. 5 життів: неправильний вибір забирає життя. Бульбашки дедалі швидші.'}
        </Text>
        <Text variant="h2">{recordIntro(best, ARCADE_RECORD_LABELS[id])}</Text>
        <Button onClick={() => setStarted(true)}>Почати</Button>
        <Button variant="secondary" onClick={onExit}>
          До списку ігор
        </Button>
      </Card>
    );
  const ownExit = gameId === 'GAME-04' || gameId === 'GAME-05';
  return (
    <div className="st-livegame" data-game={gameId} data-mode="arcade">
      <div className="st-livegame__bar">
        {!ownExit && <IconButton icon="back" label="До списку ігор" onClick={onExit} />}
        <Text
          className="st-livegame__record"
          variant="label"
          tone={record.newRecord ? undefined : 'muted'}
          aria-live="polite"
        >
          {/* QA 01.12.2026, п. 1: «було» — рекорд на початок забігу, а не щойно записаний. */}
          {record.newRecord
            ? record.runBestLabel === null
              ? 'Перший рекорд!'
              : `Новий рекорд! (було ${record.runBestLabel})`
            : record.label === null
              ? 'Рекорду ще немає — встанови перший!'
              : `Твій рекорд: ${record.label}`}
        </Text>
        <SoundToggle />
      </div>
      <GameBoundary onExit={onExit} notOffered={() => notOffered}>
        <Suspense
          fallback={
            <Text tone="muted" className="st-loading">
              Завантажую гру…
            </Text>
          }
        >
          <NextGameLabel.Provider value="Наступна гра">{game}</NextGameLabel.Provider>
        </Suspense>
      </GameBoundary>
    </div>
  );
}
