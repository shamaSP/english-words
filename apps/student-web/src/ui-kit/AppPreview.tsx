/**
 * Внутрішній перегляд оболонки та екранів учня на синтетичних даних (DS v1.3 §0A.3, Changeset 9).
 * Адреса: /__ui-kit/app?p=home|learn|tests|games[&ctx=self][&more=open]. Без Clerk і API; у продуктовий
 * маршрут екрани підключаються разом зі scheduler'ом (ROADMAP, фаза 4).
 */
import { AppShell, GraphPaper, PageTransition } from '@ew/design-system';
import { useEffect, useState } from 'react';
import * as fx from '../student/fixtures';
import { GamesScreen, HomeScreen, LearnScreen, TestsScreen } from '../student/screens';
import type { StudentPage } from '../student/types';
import { playWordAudio } from '../student/word-media';
import { isPlayable, LearnSession, type SessionGame } from '../student/learn-session';

const PAGES: StudentPage[] = ['home', 'learn', 'tests', 'games'];

/** Ігри, для яких уже є демо (GAME-04 і GAME-05 ще не реалізовано, ROADMAP). */
export const DEMO_GAMES: Record<string, string> = {
  'GAME-01': '/__games/catch',
  'GAME-02': '/__games/pop-rush',
  'GAME-03': '/__games/lane-runner',
  'GAME-04': '/__games/platform-jump',
  'GAME-05': '/__games/word-wheels',
};

function read(): { page: StudentPage; self: boolean; moreOpen: boolean } {
  const q = new URLSearchParams(window.location.search);
  const p = q.get('p') as StudentPage | null;
  return {
    page: p && PAGES.includes(p) ? p : 'home',
    self: q.get('ctx') === 'self',
    moreOpen: q.get('more') === 'open',
  };
}

/**
 * QA довгих слів на картці (D-42): `&w=uncomfortable&uk=незручний&ipa=/ʌnˈkʌmftəbl/` підміняє текст поточної картки
 * (піктограма лишається). Лише внутрішній перегляд.
 */
function qaCard<T extends { en: string; uk: string; transcription?: string } | null>(card: T): T {
  const q = new URLSearchParams(window.location.search);
  const w = q.get('w');
  if (!card || !w) return card;
  return { ...card, en: w, uk: q.get('uk') ?? card.uk, transcription: q.get('ipa') ?? undefined };
}

export default function AppPreview() {
  const [state, setState] = useState(read);
  useEffect(() => {
    const onPop = () => setState(read());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const go = (page: StudentPage) => {
    const q = new URLSearchParams(window.location.search);
    q.set('p', page);
    window.history.pushState(null, '', `?${q}`);
    setState(read());
    window.scrollTo(0, 0);
  };
  const [cardIdx, setCardIdx] = useState(0);
  const [playing, setPlaying] = useState<SessionGame | null>(null);
  const n = fx.learnCards.length;
  const { page, self, moreOpen } = state;
  const body = {
    home: <HomeScreen data={self ? { ...fx.home, classInfo: null } : fx.home} go={go} />,
    learn: (
      <LearnScreen
        data={{
          ...fx.learn,
          card: qaCard(fx.learnCards[cardIdx] ?? null),
          parts: fx.learn.parts.map((p, i) => (i === 0 ? { ...p, done: cardIdx + 1 } : p)),
        }}
        onAudio={() => playWordAudio(fx.learnAudio[cardIdx] ?? '')}
        onStart={() => setPlaying('GAME-01')}
        onPrev={() => setCardIdx((i) => (i - 1 + n) % n)}
        onNext={() => setCardIdx((i) => (i + 1) % n)}
      />
    ),
    tests: (
      <TestsScreen
        data={moreOpen ? { ...fx.tests, more: { ...fx.tests.more, locked: false } } : fx.tests}
      />
    ),
    games: (
      <GamesScreen
        data={fx.games}
        onPlay={(id) => {
          // GAME-01…03 — на тестових словах перегляду (з піктограмами); решта — демо-сторінка гри.
          if (isPlayable(id)) return setPlaying(id);
          const href = DEMO_GAMES[id];
          if (href) window.location.assign(href);
        }}
      />
    ),
  }[page];
  if (playing) {
    return (
      <LearnSession
        block={fx.previewBlock}
        game={playing}
        onGame={setPlaying}
        onExit={() => {
          setPlaying(null);
          go('games');
        }}
        onDone={() => {
          setPlaying(null);
          go('home');
        }}
      />
    );
  }
  return (
    <GraphPaper className="ew-root">
      <AppShell
        userName={fx.home.userName}
        onHome={() => go('home')}
        onBack={page === 'home' ? undefined : () => go('home')}
      >
        <PageTransition routeKey={page}>{body}</PageTransition>
      </AppShell>
    </GraphPaper>
  );
}
