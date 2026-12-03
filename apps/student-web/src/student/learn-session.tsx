/**
 * LEARN-сесія для перегляду інтерфейсу (`/__ui-kit/app`, тестові дані без API): ігри GAME-01…03 на словах
 * блоку-фікстури з піктограмами й озвучкою. Продуктовий LEARN запускає ігри через `LiveGame` (`live-games.tsx`):
 * пакет слів `game-input` із сервера, усі п'ять ігор і черга блоку (Shared §5). Тут сервера немає, тож вхід ігор
 * складається прямо з блоку: 5 цільових слів і пул дистракторів `game_distractors`. Логіка ігор та сама.
 */
import type { LearningBlock, LearningBlockItem } from '@ew/contracts/learning';
import type { GameContentItem, LaneRunnerItem } from '@ew/learn-runtime';
import { Button, Text } from '@ew/design-system';
import { lazy, type ReactNode, Suspense, useMemo } from 'react';
import type { CatchContent } from '../games/catch/CatchDemo';
import type { LaneRunnerContent } from '../games/lane-runner/LaneRunnerDemo';

const CatchGame = lazy(() =>
  import('../games/catch/CatchDemo').then((m) => ({ default: m.CatchGame })),
);
const PopRushGame = lazy(() =>
  import('../games/pop-rush/PopRushDemo').then((m) => ({ default: m.PopRushGame })),
);
const LaneRunnerGame = lazy(() =>
  import('../games/lane-runner/LaneRunnerDemo').then((m) => ({ default: m.LaneRunnerGame })),
);

/** Ігри перегляду, у порядку сесії. */
export const SESSION_GAMES = ['GAME-01', 'GAME-02', 'GAME-03'] as const;
export type SessionGame = (typeof SESSION_GAMES)[number];
export const isPlayable = (id: string): id is SessionGame =>
  (SESSION_GAMES as readonly string[]).includes(id);

type Media = LearningBlockItem['media'];
function toGameItem(i: {
  learning_item_id: string;
  english_form: string;
  ukrainian_meaning: string;
  media?: Media;
  content_version_id?: string;
}): GameContentItem {
  return {
    learning_item_id: i.learning_item_id,
    // sense — конкретна опублікована версія item (Shared §2); для дистракторів — сам item
    sense_id: i.content_version_id ?? i.learning_item_id,
    english_display_form: i.english_form,
    ukrainian_display_form: i.ukrainian_meaning,
    accepted_forms: [
      { lang: 'en', value: i.english_form },
      { lang: 'uk', value: i.ukrainian_meaning },
    ],
    pictogram_id: i.media?.image_url ?? null,
    audio_asset_id: i.media?.audio_en_url ?? null,
  };
}

/** Слова блоку → вхід Catch і Pop Rush (Catch §2.2, §10.1; GAME-02 §2). */
export function gameContent(block: LearningBlock): CatchContent {
  const distractors = block.game_distractors.map(toGameItem);
  return {
    targets: block.items.map(toGameItem),
    gameplayDistractors: distractors,
    recallDistractors: distractors,
  };
}

/** Слова блоку → пул Lane Runner (GAME-03 §2.1): блок — `new_today`, дистрактори — `known`; лексикон — форми пулу. */
export function laneRunnerPool(block: LearningBlock): LaneRunnerContent {
  const seen = new Set<string>();
  const items: LaneRunnerItem[] = [];
  const add = (list: readonly GameContentItem[], bucket: 'known' | 'new_today') => {
    for (const it of list) {
      if (seen.has(it.learning_item_id)) continue;
      seen.add(it.learning_item_id);
      items.push({ ...it, source_bucket: bucket });
    }
  };
  add(block.items.map(toGameItem), 'new_today');
  add(block.game_distractors.map(toGameItem), 'known');
  const lexicon = new Set(items.map((i) => i.english_display_form.toLowerCase()));
  return { items, isRealWord: (w) => lexicon.has(w.toLowerCase()) };
}

export function LearnSession({
  block,
  game,
  onGame,
  onExit,
  onDone,
}: {
  block: LearningBlock;
  game: SessionGame;
  /** Перейти до іншої гри сесії. */
  onGame: (id: SessionGame) => void;
  /** Повернутися до списку ігор. */
  onExit: () => void;
  /** Сесію завершено (остання гра). */
  onDone: () => void;
}) {
  const content = useMemo(() => gameContent(block), [block]);
  const pool = useMemo(() => laneRunnerPool(block), [block]);
  const next = SESSION_GAMES[SESSION_GAMES.indexOf(game) + 1];
  const toNext = next ? () => onGame(next) : onDone;
  let view: ReactNode;
  if (game === 'GAME-01') view = <CatchGame key={game} content={content} onNextGame={toNext} />;
  else if (game === 'GAME-02')
    view = <PopRushGame key={game} content={content} onNextGame={toNext} />;
  else view = <LaneRunnerGame key={game} content={pool} onNextGame={toNext} />;
  return (
    <div className="st-livegame" data-game={game}>
      <div className="st-livegame__bar">
        <Button variant="secondary" onClick={onExit}>
          До списку ігор
        </Button>
      </div>
      <Suspense
        fallback={
          <Text tone="muted" className="st-loading">
            Завантажую гру…
          </Text>
        }
      >
        {view}
      </Suspense>
    </div>
  );
}
