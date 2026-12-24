/**
 * Кабінет викладача (D-40, ADR-0014; ТЗ §4.2, §12–14): класи викладача, посилання для учнів (повторний показ лише
 * викладачу), слова класу й перевірка власного списку (E-29), прогрес учнів у класному контексті. Стан — лише з сервера (ТЗ §22); команди — з Idempotency-Key.
 * Атоми й блоки — з Design System (Card, Button, Text, StatusMarker); нових стилів кнопок не вводимо.
 */
import type { UserProfile } from '@ew/contracts';
import type { ClassAnalytics, JoinCredentialDisplay, TeacherClass } from '@ew/contracts/classes';
import { Button, Card, StatusMarker, Text } from '@ew/design-system';
import { useCallback, useEffect, useRef, useState } from 'react';
import { type ApiClient, newIdempotencyKey } from '../api/client';
import { apiMessage } from '../api/messages';
import { ClassWords, wordsUk } from './ClassWords';
import { CreateClass } from './CreateClass';
import './teacher.css';

type Load<T> =
  { status: 'loading' } | { status: 'ok'; data: T } | { status: 'error'; message: string };

export function joinUrl(token: string, origin = window.location.origin): string {
  return `${origin}/join/${token}`;
}

function dateUk(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('uk-UA', { day: 'numeric', month: 'short' });
}

function StudentLink({
  api,
  cls,
  onChanged,
}: {
  api: ApiClient;
  cls: TeacherClass;
  onChanged: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const key = useRef<string | null>(null);
  const url = cls.join_credential?.join_token ? joinUrl(cls.join_credential.join_token) : null;

  const rotate = useCallback(async () => {
    setPending(true);
    setError(null);
    const r = await api.command<JoinCredentialDisplay>(
      `/api/v1/classes/${cls.class_id}/join-credential/rotate`,
      { expected_state_version: cls.state_version },
      (key.current ??= newIdempotencyKey()),
    );
    setPending(false);
    setConfirm(false);
    if (!r.ok && r.code !== 'STATE_VERSION_CONFLICT') return setError(apiMessage(r.code));
    key.current = null;
    onChanged();
  }, [api, cls.class_id, cls.state_version, onChanged]);

  // Посилання ще немає (новий клас або ключ змінено) — створюємо одразу, щоб викладачу було що надіслати.
  const autoCreated = useRef(false);
  useEffect(() => {
    if (!url && cls.status === 'active' && !autoCreated.current) {
      autoCreated.current = true;
      void rotate();
    }
  }, [url, cls.status, rotate]);

  async function copy() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setCopyFailed(false);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
      setCopyFailed(true);
    }
  }

  return (
    <section className="tc-link" aria-label="Посилання для учнів">
      <Text as="h3" variant="h3">
        Посилання для учнів
      </Text>
      <Text tone="muted">
        Надішліть його учням. Вони зареєструються як учні й одразу потраплять до цього класу.
      </Text>
      {url ? (
        <p className="tc-link__url" data-testid="join-url">
          <a href={url}>{url}</a>
        </p>
      ) : (
        <Text tone="muted">{pending ? 'Створюємо посилання…' : 'Посилання ще немає.'}</Text>
      )}
      {error && <StatusMarker status="error">{error}</StatusMarker>}
      {copyFailed && (
        <StatusMarker status="error">
          Не вдалося скопіювати. Виділіть посилання вище й скопіюйте його вручну.
        </StatusMarker>
      )}
      <div className="tc-actions">
        <Button onClick={() => void copy()} disabled={!url}>
          {copied ? 'Скопійовано' : 'Копіювати посилання'}
        </Button>
        {url && !confirm && (
          <Button variant="secondary" onClick={() => setConfirm(true)} disabled={pending}>
            Нове посилання
          </Button>
        )}
      </div>
      {confirm && (
        <div className="tc-confirm" role="alertdialog" aria-label="Нове посилання">
          <StatusMarker status="warning">
            Старе посилання перестане працювати. Учні, які вже в класі, лишаться в ньому.
          </StatusMarker>
          <div className="tc-actions">
            <Button variant="destructive" onClick={() => void rotate()} disabled={pending}>
              {pending ? 'Зачекайте…' : 'Так, створити нове'}
            </Button>
            <Button variant="secondary" onClick={() => setConfirm(false)}>
              Скасувати
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

function Students({ api, classId }: { api: ApiClient; classId: string }) {
  const [state, setState] = useState<Load<ClassAnalytics>>({ status: 'loading' });
  useEffect(() => {
    let cancelled = false;
    void api.get<ClassAnalytics>(`/api/v1/teacher/classes/${classId}/analytics`).then((r) => {
      if (cancelled) return;
      setState(
        r.ok ? { status: 'ok', data: r.data } : { status: 'error', message: apiMessage(r.code) },
      );
    });
    return () => {
      cancelled = true;
    };
  }, [api, classId]);

  if (state.status === 'loading') return <Text tone="muted">Завантаження учнів…</Text>;
  if (state.status === 'error') return <StatusMarker status="error">{state.message}</StatusMarker>;
  const { students } = state.data;
  return (
    <section className="tc-students" aria-label="Учні">
      <Text as="h3" variant="h3">
        Учні ({students.length})
      </Text>
      {students.length === 0 ? (
        <Text tone="muted">Поки ніхто не приєднався.</Text>
      ) : (
        <div className="tc-table-wrap">
          <table className="tc-table">
            <thead>
              <tr>
                <th scope="col">Учень</th>
                <th scope="col">Вивчено</th>
                <th scope="col">Вчить</th>
                <th scope="col">Повторити</th>
                <th scope="col">Остання активність</th>
              </tr>
            </thead>
            <tbody>
              {students.map((s) => (
                <tr key={s.student_id}>
                  <th scope="row">
                    {s.display_name ?? s.username}
                    {s.display_name && <span className="tc-muted"> · {s.username}</span>}
                  </th>
                  <td>{s.green}</td>
                  <td>{s.learning}</td>
                  <td>{s.needs_review}</td>
                  <td>{dateUk(s.last_seen_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function TeacherHome({
  api,
  profile,
  onSignOut,
}: {
  api: ApiClient;
  profile: UserProfile;
  onSignOut: () => void;
}) {
  const [state, setState] = useState<Load<TeacherClass[]>>({ status: 'loading' });
  const load = useCallback(() => {
    void api
      .get<TeacherClass[]>('/api/v1/teacher/classes')
      .then((r) =>
        setState(
          r.ok ? { status: 'ok', data: r.data } : { status: 'error', message: apiMessage(r.code) },
        ),
      );
  }, [api]);
  useEffect(load, [load]);

  return (
    <main className="tc-page" aria-label="Кабінет викладача">
      <header className="tc-head">
        <div>
          <Text as="h1" variant="display">
            Кабінет викладача
          </Text>
          <Text tone="muted">{profile.display_name ?? profile.username}</Text>
        </div>
        <Button variant="secondary" onClick={onSignOut}>
          Вийти
        </Button>
      </header>
      {state.status === 'loading' && <Text tone="muted">Завантаження…</Text>}
      {state.status === 'error' && (
        <>
          <StatusMarker status="error">{state.message}</StatusMarker>
          <Button variant="secondary" onClick={load}>
            Спробувати ще раз
          </Button>
        </>
      )}
      {state.status === 'ok' && state.data.length === 0 && (
        <StatusMarker status="info">
          Класів поки немає. Створіть перший: далі додасте слова й отримаєте посилання для учнів.
        </StatusMarker>
      )}
      {state.status === 'ok' &&
        state.data.map((c, i) => (
          <Card key={c.class_id} className="tc-class" seed={900 + i}>
            <div className="tc-class__head">
              <Text as="h2" variant="h1">
                {c.name}
              </Text>
              <Text tone="muted">
                {[c.academic_year, `${c.student_count} учн.`, wordsUk(c.word_count)]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
              {c.description && <Text>{c.description}</Text>}
              {c.categories.length > 0 && (
                <Text tone="muted">База слів: {c.categories.map((k) => k.name_uk).join(', ')}</Text>
              )}
            </div>
            <StudentLink api={api} cls={c} onChanged={load} />
            <ClassWords api={api} classId={c.class_id} onChanged={load} />
            <Students api={api} classId={c.class_id} />
          </Card>
        ))}
      {state.status === 'ok' && (
        <CreateClass api={api} first={state.data.length === 0} onCreated={load} />
      )}
    </main>
  );
}
