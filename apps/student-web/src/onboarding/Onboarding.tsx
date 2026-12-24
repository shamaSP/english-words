/**
 * Перший запуск учня (ТЗ v1.2 §22.1, §22.3): вхід → профіль (POST /api/v1/me, ADR-0007) →
 * literacy placement (POST /api/v1/contexts/self, ТЗ §7.6.1, CONFLICTS N-18) → готово.
 * Стан — лише з сервера (§22: UI не створює domain rules). Повтор команди — тим самим Idempotency-Key (§22.2).
 */
import type { LearningContext, UserProfile } from '@ew/contracts';
import type { ContextSummary, JoinOutcome } from '@ew/contracts/classes';
import type { RecoveryCodeIssued, RecoveryRedeemed } from '@ew/contracts/recovery';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type ApiClient, createApiClient, newIdempotencyKey } from '../api/client';
import { apiMessage, joinMessage, recoveryMessage } from '../api/messages';
import { clearJoinEntry, type Entry } from '../entry';
import { TeacherHome } from '../teacher/TeacherHome';
import type { AuthPort } from '../auth/port';
import { StudentLive } from '../student/live';
import {
  AuthScreen,
  BlockedScreen,
  LiteracyScreen,
  type LiteracyResult,
  LoadingScreen,
  type ProfileDraft,
  ProfileScreen,
  type RecoverDraft,
  RecoverScreen,
  RecoveryCodeScreen,
  TeacherPendingScreen,
} from './screens';

type View =
  | { kind: 'loading' }
  | { kind: 'profile'; error: string | null; pending: boolean }
  | { kind: 'literacy'; profile: UserProfile; error: string | null }
  | {
      kind: 'ready';
      profile: UserProfile;
      context: LearningContext;
      notice?: string | null;
      classInfo?: ClassInfo | null;
    }
  | { kind: 'recovery_code'; code: string; intro: string }
  | { kind: 'teacher'; profile: UserProfile }
  | { kind: 'teacher_home'; profile: UserProfile }
  | { kind: 'blocked'; message: string; retry: boolean };

type ClassInfo = { name: string; teacherName: string };
const classInfoOf = (c: { name: string; teacher_name: string } | null | undefined) =>
  c ? { name: c.name, teacherName: c.teacher_name } : null;

/** Ключ на команду: живе до успіху, щоб retry не створив дубль (§22.2). */
function useCommandKey() {
  const key = useRef<string | null>(null);
  return {
    get: () => (key.current ??= newIdempotencyKey()),
    done: () => {
      key.current = null;
    },
  };
}

/**
 * GET /me → наступний екран: профіль, literacy, готово, заявка викладача чи блокування (§22.1–22.3).
 * D-40: посилання класу (`entry.kind = 'join'`) — після профілю учень одразу вступає до класу (POST /class-joins);
 * класний контекст відкривається з вивіскою класу. Посилання викладача — лише для акаунта викладача.
 */
async function loadView(api: ApiClient, entry: Entry, joinKey: () => string): Promise<View> {
  const me = await api.get<UserProfile>('/api/v1/me');
  if (!me.ok) {
    if (me.status === 404) return { kind: 'profile', error: null, pending: false };
    if (me.status === 401)
      return { kind: 'blocked', message: apiMessage('UNAUTHENTICATED'), retry: false };
    if (me.status === 403)
      return { kind: 'blocked', message: apiMessage('FORBIDDEN'), retry: false };
    return { kind: 'blocked', message: apiMessage(me.code), retry: true };
  }
  const profile = me.data;
  if (profile.role === 'teacher') {
    if (entry?.kind === 'join') clearJoinEntry();
    return profile.teacher_status === 'active'
      ? { kind: 'teacher_home', profile }
      : { kind: 'teacher', profile };
  }
  if (profile.role !== 'student')
    return { kind: 'blocked', message: apiMessage('FORBIDDEN'), retry: false };
  if (entry?.kind === 'teacher')
    return {
      kind: 'blocked',
      message:
        'Кабінет викладача відкривається лише для акаунта викладача. Ви увійшли як учень — вийдіть і увійдіть акаунтом викладача.',
      retry: false,
    };

  let notice: string | null = null;
  if (entry?.kind === 'join') {
    const j = await api.command<JoinOutcome>(
      '/api/v1/class-joins',
      { join_token: entry.token },
      joinKey(),
    );
    if (!j.ok && (j.code === 'NETWORK' || j.retryable))
      return { kind: 'blocked', message: apiMessage(j.code), retry: true };
    clearJoinEntry();
    if (j.ok && j.data.context)
      return {
        kind: 'ready',
        profile,
        context: j.data.context,
        classInfo: classInfoOf(j.data.class),
      };
    if (!j.ok) notice = joinMessage(j.code, j.details?.reason);
  }

  if (!profile.last_active_context_id) return { kind: 'literacy', profile, error: null };
  // ТЗ §5: відкривається last_active_context; архівований чи недоступний клас → самостійний режим.
  const list = await api.get<ContextSummary[]>('/api/v1/contexts');
  // Без списку невідомо, чи учень у класі: POST /contexts/self нижче відкрив би йому самостійний режим, а якщо
  // Self-контексту ще немає — створив би його з вигаданим literacy placement (ТЗ §7.6.1).
  if (!list.ok) return { kind: 'blocked', message: apiMessage(list.code), retry: true };
  if (Array.isArray(list.data)) {
    const last = list.data.find((x) => x.last_active);
    if (last && last.context.context_type === 'class' && last.context.status === 'active')
      return {
        kind: 'ready',
        profile,
        context: last.context,
        classInfo: classInfoOf(last.class),
        notice,
      };
    if (!list.data.some((x) => x.context.context_type === 'self'))
      return { kind: 'literacy', profile, error: notice };
  }
  // ТЗ §5: Self-контекст уже є — POST /contexts/self повертає його без нового placement.
  const ctx = await api.command<LearningContext>(
    '/api/v1/contexts/self',
    { literacy_check: { step_a: [false, false, false] } },
    newIdempotencyKey(),
  );
  if (ctx.ok) return { kind: 'ready', profile, context: ctx.data, notice };
  return {
    kind: 'blocked',
    message: apiMessage(ctx.code),
    retry: ctx.retryable || ctx.code === 'NETWORK',
  };
}

/** Відновлення доступу без входу (ТЗ §3.1, ERRATA E-10): форма → новий код. */
type RecoverState =
  | null
  | { stage: 'form'; error: string | null; pending: boolean }
  | { stage: 'code'; code: string | null };

export function Onboarding({
  auth,
  fetchFn,
  entry = null,
}: {
  auth: AuthPort;
  fetchFn?: typeof fetch;
  /** D-40: вхід за посиланням класу (учень) або кабінету (викладач); null — звичайний вхід. */
  entry?: Entry;
}) {
  const api = useMemo(() => createApiClient(() => auth.getToken(), fetchFn), [auth, fetchFn]);
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [recover, setRecover] = useState<RecoverState>(null);
  const profileKey = useCommandKey();
  const contextKey = useCommandKey();
  const recoveryKey = useCommandKey();
  // Ключ вступу до класу живе до успіху (§22.2); стабільна функція — щоб не перезапускати ефект завантаження.
  const joinKeyRef = useRef<string | null>(null);
  const joinKey = useCallback(() => (joinKeyRef.current ??= newIdempotencyKey()), []);

  /**
   * Новий recovery-код (POST /api/v1/me/recovery-code). Повтор тим самим ключем не повертає відкритий код
   * (у БД лише hash) — тоді видаємо новий новим ключем.
   */
  const issueRecoveryCode = useCallback(async (): Promise<string | null> => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await api.command<RecoveryCodeIssued>(
        '/api/v1/me/recovery-code',
        {},
        recoveryKey.get(),
      );
      if (!r.ok) return null;
      recoveryKey.done();
      if (r.data.recovery_code) return r.data.recovery_code;
    }
    return null;
  }, [api, recoveryKey]);

  const signOut = useCallback(() => {
    setView({ kind: 'loading' });
    // Без мережі вихід не вдається — не лишаємо учня на вічному «Завантажую».
    auth
      .signOut()
      .catch(() => setView({ kind: 'blocked', message: apiMessage('NETWORK'), retry: true }));
  }, [auth]);

  /** Сервер вирішує, що далі (§22.3). */
  const resolve = useCallback(() => {
    setView({ kind: 'loading' });
    void loadView(api, entry, joinKey).then(setView);
  }, [api, entry, joinKey]);

  useEffect(() => {
    if (auth.status !== 'signed_in') return;
    let cancelled = false;
    void loadView(api, entry, joinKey).then((v) => {
      if (!cancelled) setView(v);
    });
    return () => {
      cancelled = true;
    };
  }, [auth.status, api, entry, joinKey]);

  const createProfile = useCallback(
    async (d: ProfileDraft) => {
      const body =
        d.role === 'student'
          ? { role: d.role, birth_year: d.birth_year, profile_timezone: d.profile_timezone }
          : {
              role: d.role,
              profile_timezone: d.profile_timezone,
              ...(d.display_name ? { display_name: d.display_name } : {}),
            };
      setView({ kind: 'profile', error: null, pending: true });
      const r = await api.command<UserProfile>('/api/v1/me', body, profileKey.get());
      if (!r.ok) return setView({ kind: 'profile', error: apiMessage(r.code), pending: false });
      profileKey.done();
      // ТЗ §3.1: учень без email отримує recovery-код одразу. Збій видачі не блокує старт — код можна видати пізніше.
      if (r.data.role === 'student') {
        const code = await issueRecoveryCode();
        if (code)
          return setView({
            kind: 'recovery_code',
            code,
            intro: 'Якщо забудеш пароль, цей код допоможе його змінити.',
          });
      }
      resolve();
    },
    [api, profileKey, resolve, issueRecoveryCode],
  );

  const newRecoveryCode = useCallback(async () => {
    if (view.kind !== 'ready') return;
    const code = await issueRecoveryCode();
    if (!code)
      return setView({ ...view, notice: 'Не вдалося видати новий код. Спробуйте ще раз.' });
    setView({
      kind: 'recovery_code',
      code,
      intro: 'Попередній код більше не діє. Запиши новий замість нього.',
    });
  }, [issueRecoveryCode, view]);

  const redeem = useCallback(
    async (d: RecoverDraft) => {
      setRecover({ stage: 'form', error: null, pending: true });
      const r = await api.publicPost<RecoveryRedeemed>('/api/v1/recovery/redeem', d);
      if (!r.ok)
        return setRecover({
          stage: 'form',
          error: recoveryMessage(r.code, r.details?.reason),
          pending: false,
        });
      setRecover({ stage: 'code', code: r.data.recovery_code });
    },
    [api],
  );

  const submitLiteracy = useCallback(
    async (result: LiteracyResult) => {
      if (view.kind !== 'literacy') return;
      const r = await api.command<LearningContext>(
        '/api/v1/contexts/self',
        { literacy_check: result },
        contextKey.get(),
      );
      if (!r.ok) return setView({ ...view, error: apiMessage(r.code) });
      contextKey.done();
      setView({ kind: 'ready', profile: view.profile, context: r.data });
    },
    [api, contextKey, view],
  );

  if (auth.status === 'loading') return <LoadingScreen />;
  if (auth.status === 'signed_out') {
    if (recover?.stage === 'form')
      return (
        <RecoverScreen
          onSubmit={redeem}
          onBack={() => setRecover(null)}
          error={recover.error}
          pending={recover.pending}
        />
      );
    if (recover?.stage === 'code') {
      if (!recover.code)
        return (
          <BlockedScreen
            message="Пароль змінено. Увійдіть з новим паролем і видайте новий код відновлення."
            onSignOut={() => setRecover(null)}
          />
        );
      return (
        <RecoveryCodeScreen
          code={recover.code}
          intro="Пароль змінено. Старий код більше не діє — ось новий. Потім увійди з новим паролем."
          onDone={() => setRecover(null)}
        />
      );
    }
    return (
      <AuthScreen
        auth={auth}
        audience={
          entry?.kind === 'join' ? 'student' : entry?.kind === 'teacher' ? 'teacher' : undefined
        }
        onForgot={() => setRecover({ stage: 'form', error: null, pending: false })}
      />
    );
  }

  switch (view.kind) {
    case 'loading':
      return <LoadingScreen />;
    case 'profile':
      return (
        <ProfileScreen
          onSubmit={createProfile}
          error={view.error}
          pending={view.pending}
          fixedRole={
            entry?.kind === 'join' ? 'student' : entry?.kind === 'teacher' ? 'teacher' : undefined
          }
        />
      );
    case 'literacy':
      return <LiteracyScreen onDone={submitLiteracy} error={view.error} />;
    case 'ready':
      return (
        <StudentLive
          api={api}
          profile={view.profile}
          context={view.context}
          onSignOut={signOut}
          onNewRecoveryCode={() => void newRecoveryCode()}
          notice={view.notice}
          classInfo={view.classInfo ?? null}
        />
      );
    case 'recovery_code':
      return <RecoveryCodeScreen code={view.code} intro={view.intro} onDone={resolve} />;
    case 'teacher':
      return <TeacherPendingScreen profile={view.profile} onSignOut={signOut} />;
    case 'teacher_home':
      return <TeacherHome api={api} profile={view.profile} onSignOut={signOut} />;
    case 'blocked':
      return (
        <BlockedScreen
          message={view.message}
          onRetry={view.retry ? () => void resolve() : undefined}
          onSignOut={signOut}
        />
      );
  }
}
