/**
 * Прототип без входу: /demo. Справжній онбординг і застосунок учня (`Onboarding` → `StudentLive`)
 * на «сервері в браузері» (server.ts). Прогрес зберігається в цьому браузері; «Почати заново» стирає його.
 * Внутрішня сторінка: у продуктовій навігації її немає (DS v1.3 §5A.3).
 */
import { Button, GraphPaper, StatusMarker, Text } from '@ew/design-system';
import { useEffect, useState } from 'react';
import type { AuthPort } from '../auth/port';
import { Onboarding } from '../onboarding/Onboarding';
import '../onboarding/onboarding.css';
import { type DemoServer, type DemoStartStage, startDemoServer } from './server';
import './demo.css';

type State =
  | { kind: 'loading' }
  | { kind: 'ready'; server: DemoServer; run: number }
  | { kind: 'error'; message: string };

/** Вхід завжди виконано: один синтетичний учень. «Вийти» веде на сторінку тестування. */
const demoAuth: AuthPort = {
  status: 'signed_in',
  signIn: async () => ({ ok: true }),
  signUp: async () => ({ ok: true }),
  signOut: async () => {
    window.location.assign('/__test');
  },
  getToken: async () => 'demo',
};

export default function DemoApp({
  start = startDemoServer,
}: {
  start?: (dataDir?: string, onStage?: (stage: DemoStartStage) => void) => Promise<DemoServer>;
}) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [stage, setStage] = useState<DemoStartStage>('download');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  useEffect(() => {
    let live = true;
    start(undefined, (st) => live && setStage(st)).then(
      (server) => live && setState({ kind: 'ready', server, run: 0 }),
      (e: unknown) => live && setState({ kind: 'error', message: String(e) }),
    );
    return () => {
      live = false;
    };
  }, [start]);

  async function reset() {
    if (state.kind !== 'ready') return;
    setBusy(true);
    await state.server.reset();
    window.history.replaceState(null, '', '/demo');
    setState({ ...state, run: state.run + 1 });
    setBusy(false);
  }

  // Тестове скорочення замість ще не реалізованих тестів: слова блоку стають вивченими → листки, наступний блок.
  async function passBlock() {
    if (state.kind !== 'ready') return;
    setBusy(true);
    const n = await state.server.passBlock();
    setNote(
      n > 0
        ? `Зараховано слів: ${n}. На дереві з'явилися листки, у «Вчити» відкриється наступний блок.`
        : 'Немає відкритого блоку слів: спершу відкрий «Вчити».',
    );
    if (n > 0) window.history.replaceState(null, '', window.location.pathname);
    setState({ ...state, run: state.run + 1 });
    setBusy(false);
  }

  // Тестове скорочення ігри → READY_FOR_TEST: далі «Перевірити» запускає справжній TEST (ADR-0011).
  async function readyBlock() {
    if (state.kind !== 'ready') return;
    setBusy(true);
    const n = await state.server.readyBlock();
    setNote(
      n > 0
        ? `Готові до перевірки слів: ${n}. Відкрий «Перевірити».`
        : 'Немає слів у навчанні: спершу відкрий «Вчити».',
    );
    setState({ ...state, run: state.run + 1 });
    setBusy(false);
  }

  // Тестове скорочення часу: вивчені слова — на повторення сьогодні (PRACTICE, ADR-0012).
  async function dueGreen() {
    if (state.kind !== 'ready') return;
    setBusy(true);
    const n = await state.server.dueGreen();
    setNote(
      n > 0
        ? `Слів на повторення: ${n}. Відкрий «Перевірити».`
        : 'Вивчених слів ще немає: пройди вхідний контроль або перевірку.',
    );
    setState({ ...state, run: state.run + 1 });
    setBusy(false);
  }

  return (
    <GraphPaper className="ew-root ob-root">
      <div className="demo-bar" role="note">
        <Text variant="micro">
          Тестовий режим · дані лише в цьому браузері
          {note ? ` · ${note}` : ''}
        </Text>
        <span className="demo-bar__actions">
          <a href="/__test">Тестування</a>
          <Button
            variant="secondary"
            onClick={() => void passBlock()}
            disabled={state.kind !== 'ready' || busy}
          >
            Зарахувати слова блоку
          </Button>
          <Button
            variant="secondary"
            onClick={() => void readyBlock()}
            disabled={state.kind !== 'ready' || busy}
          >
            Слова блоку — до перевірки
          </Button>
          <Button
            variant="secondary"
            onClick={() => void dueGreen()}
            disabled={state.kind !== 'ready' || busy}
          >
            Вивчені — на повторення
          </Button>
          <Button
            variant="secondary"
            onClick={() => void reset()}
            disabled={state.kind !== 'ready' || busy}
          >
            Почати заново
          </Button>
        </span>
      </div>
      {state.kind === 'loading' && (
        <Text tone="muted" className="st-loading">
          {stage === 'download'
            ? 'Завантажую тестову базу слів… Лише перший раз, далі вона береться з браузера.'
            : 'Відкриваю базу слів…'}
        </Text>
      )}
      {state.kind === 'error' && (
        <StatusMarker status="error">Не вдалося запустити прототип: {state.message}</StatusMarker>
      )}
      {state.kind === 'ready' && !busy && (
        <Onboarding key={state.run} auth={demoAuth} fetchFn={state.server.fetch} />
      )}
    </GraphPaper>
  );
}
