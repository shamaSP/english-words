import { GraphPaper } from '@ew/design-system';
import { lazy, Suspense, useState } from 'react';
import { ClerkAuthProvider, useAuthPort } from './auth/clerk';
import { readEntry } from './entry';
import { Onboarding } from './onboarding/Onboarding';
import './onboarding/onboarding.css';

// Внутрішня UI-kit сторінка (DS v1.3 Changeset 2): окремий чанк, у продуктовій навігації її немає.
const UiKit = lazy(() => import('./ui-kit/UiKit'));
const Screens = lazy(() => import('./ui-kit/Screens'));
const AppPreview = lazy(() => import('./ui-kit/AppPreview'));
// Єдина точка входу для ручного тестування: посилання на всі внутрішні сторінки.
const TestHub = lazy(() => import('./ui-kit/TestHub'));
// Прототип без входу: справжні екрани на «сервері в браузері» (PGlite); окремий чанк.
const DemoApp = lazy(() => import('./demo/DemoApp'));
// Внутрішня демо-сторінка гри Catch на синтетичних словах; у продуктовій навігації її немає.
const CatchDemo = lazy(() => import('./games/catch/CatchDemo'));
const PopRushDemo = lazy(() => import('./games/pop-rush/PopRushDemo'));
const LaneRunnerDemo = lazy(() => import('./games/lane-runner/LaneRunnerDemo'));
const PlatformJumpDemo = lazy(() => import('./games/platform-jump/PlatformJumpDemo'));
const WordWheelsDemo = lazy(() => import('./games/word-wheels/WordWheelsDemo'));

function StudentApp() {
  const auth = useAuthPort();
  // D-40: `/join/<токен>` — посилання учня класу, `/teacher` — посилання викладача (без вибору ролі).
  const [entry] = useState(() => readEntry(window.location.pathname));
  return (
    <GraphPaper className="ew-root ob-root">
      <Onboarding auth={auth} entry={entry} />
    </GraphPaper>
  );
}

export default function App() {
  const path = typeof window !== 'undefined' ? window.location.pathname : '/';
  // Тестовий сайт (workflow Preview) не має API і входу: там головна сторінка одразу відкриває прототип без входу.
  const demoAtRoot = import.meta.env.VITE_DEMO_AT_ROOT === '1' && path === '/';
  if (demoAtRoot || path === '/demo' || path === '/demo/') {
    return (
      <Suspense fallback={null}>
        <DemoApp />
      </Suspense>
    );
  }
  if (path === '/__test' || path === '/__test/') {
    return (
      <Suspense fallback={null}>
        <TestHub />
      </Suspense>
    );
  }
  if (path === '/__ui-kit/app') {
    return (
      <Suspense fallback={null}>
        <AppPreview />
      </Suspense>
    );
  }
  if (path === '/__ui-kit' || path === '/__ui-kit/screens') {
    return <Suspense fallback={null}>{path === '/__ui-kit' ? <UiKit /> : <Screens />}</Suspense>;
  }
  if (path === '/__games/catch') {
    return (
      <Suspense fallback={null}>
        <CatchDemo />
      </Suspense>
    );
  }
  if (path === '/__games/pop-rush') {
    return (
      <Suspense fallback={null}>
        <PopRushDemo />
      </Suspense>
    );
  }
  if (path === '/__games/lane-runner') {
    return (
      <Suspense fallback={null}>
        <LaneRunnerDemo />
      </Suspense>
    );
  }
  if (path === '/__games/platform-jump') {
    return (
      <Suspense fallback={null}>
        <PlatformJumpDemo />
      </Suspense>
    );
  }
  if (path === '/__games/word-wheels') {
    return (
      <Suspense fallback={null}>
        <WordWheelsDemo />
      </Suspense>
    );
  }
  return (
    <ClerkAuthProvider>
      <StudentApp />
    </ClerkAuthProvider>
  );
}
