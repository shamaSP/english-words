/**
 * Екрани входу й першого запуску (ТЗ v1.2 §3, §7.6.1, §22; Design System v1.3 Changeset 10 — лише атоми DS).
 * Поведінка — лише та, що вже є в ТЗ: нових кроків, підказок, гейміфікації не додано (DS §5A.3).
 */
import type { LearningContext, UserProfile } from '@ew/contracts';
import {
  Button,
  Checkbox,
  ChoiceOption,
  Radio,
  StatusMarker,
  Text,
  TextField,
} from '@ew/design-system';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { authMessage } from '../api/messages';
import { normalizeUsername, USERNAME_RE, type AuthPort } from '../auth/port';
import { reproductionCorrect, STEP_A, STEP_B } from './literacy-trials';

/** §22.4: після помилки фокус — у логічне місце (на повідомлення). */
function useFocusOnChange<T extends HTMLElement>(dep: unknown) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (dep) ref.current?.focus();
  }, [dep]);
  return ref;
}

export function Centered({ children, label }: { children: React.ReactNode; label: string }) {
  return (
    <main className="ob-page" aria-label={label}>
      {children}
    </main>
  );
}

// ------------------------------------------------------------------ Loading (§22.2)
export function LoadingScreen() {
  return (
    <Centered label="Завантаження">
      <p className="ew-text ew-text--bodyLarge ew-tone--muted" role="status" aria-busy="true">
        Завантаження…
      </p>
    </Centered>
  );
}

// ------------------------------------------------------------------ Sign in / sign up (ТЗ §3.1)
export function AuthScreen({
  auth,
  onForgot,
  audience,
}: {
  auth: AuthPort;
  onForgot?: () => void;
  /** D-40: вхід за посиланням класу (учень) або кабінетом викладача — підпис над формою. */
  audience?: 'student' | 'teacher';
}) {
  const [mode, setMode] = useState<'sign_in' | 'sign_up'>(
    audience === 'student' ? 'sign_up' : 'sign_in',
  );
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [usernameError, setUsernameError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const errorRef = useFocusOnChange<HTMLDivElement>(error);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (pending) return; // §22.2: без дубля команди
    const u = normalizeUsername(username);
    if (mode === 'sign_up' && !USERNAME_RE.test(u)) {
      setUsernameError(authMessage.username_invalid);
      return;
    }
    setUsernameError(null);
    setError(null);
    setPending(true);
    const r = mode === 'sign_in' ? await auth.signIn(u, password) : await auth.signUp(u, password);
    setPending(false);
    if (!r.ok) setError(authMessage[r.reason]);
  }

  const title = mode === 'sign_in' ? 'Вхід' : 'Реєстрація';
  return (
    <Centered label={title}>
      <Text as="h1" variant="display">
        {title}
      </Text>
      {audience && (
        <Text tone="muted">
          {audience === 'student'
            ? 'Для учнів класу. Після входу ти одразу потрапиш до свого класу.'
            : 'Кабінет викладача: посилання для учнів і прогрес класу.'}
        </Text>
      )}
      <form className="ob-form" onSubmit={submit} noValidate>
        <TextField
          label="Логін"
          hint={mode === 'sign_up' ? 'Латинські літери, цифри та _' : undefined}
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          state={usernameError ? 'error' : 'default'}
          message={usernameError ?? undefined}
          required
        />
        <TextField
          label="Пароль"
          type="password"
          name="password"
          autoComplete={mode === 'sign_in' ? 'current-password' : 'new-password'}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        {error && (
          <div ref={errorRef} tabIndex={-1}>
            <StatusMarker status="error">{error}</StatusMarker>
          </div>
        )}
        {/* Clerk bot protection для реєстрації (вимагає елемент на сторінці). */}
        {mode === 'sign_up' && <div id="clerk-captcha" />}
        <Button type="submit" disabled={pending || !username || !password}>
          {pending ? 'Зачекайте…' : mode === 'sign_in' ? 'Увійти' : 'Створити акаунт'}
        </Button>
      </form>
      <Button
        variant="secondary"
        onClick={() => {
          setMode(mode === 'sign_in' ? 'sign_up' : 'sign_in');
          setError(null);
          setUsernameError(null);
        }}
      >
        {mode === 'sign_in' ? 'Немає акаунта? Зареєструватися' : 'Уже є акаунт? Увійти'}
      </Button>
      {mode === 'sign_in' && onForgot && (
        <Button variant="secondary" onClick={onForgot}>
          Забули пароль?
        </Button>
      )}
    </Centered>
  );
}

// ------------------------------------------------------------------ Profile (ТЗ §3.1–3.2, ADR-0007)
export interface ProfileDraft {
  role: 'student' | 'teacher';
  birth_year: number | null;
  profile_timezone: string;
  display_name?: string | null;
}

export function ProfileScreen({
  onSubmit,
  error,
  pending,
  fixedRole,
}: {
  onSubmit: (d: ProfileDraft) => void;
  error: string | null;
  pending: boolean;
  /** D-40: за посиланням класу чи кабінету роль уже відома — вибору «учень / викладач» немає. */
  fixedRole?: 'student' | 'teacher';
}) {
  const [role, setRole] = useState<'student' | 'teacher'>(fixedRole ?? 'student');
  const [year, setYear] = useState('');
  const [yearError, setYearError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const errorRef = useFocusOnChange<HTMLDivElement>(error);
  const thisYear = new Date().getFullYear();

  function submit(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    let birth: number | null = null;
    if (role === 'student') {
      const n = Number(year);
      // ТЗ §3.1: лише рік, повна дата не збирається.
      if (!/^\d{4}$/.test(year.trim()) || n < 1900 || n > thisYear) {
        setYearError('Вкажіть рік народження чотирма цифрами, наприклад 2016.');
        return;
      }
      birth = n;
    }
    setYearError(null);
    // Ім'я викладача показується учням на вивісці класу (DS v1.4 §9B).
    const displayName = name.trim() || null;
    if (role === 'teacher' && fixedRole === 'teacher' && !displayName) {
      setNameError('Вкажіть ім’я та прізвище — їх побачать учні на вивісці класу.');
      return;
    }
    setNameError(null);
    onSubmit({
      role,
      birth_year: birth,
      profile_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Kyiv',
      display_name: role === 'teacher' ? displayName : null,
    });
  }

  return (
    <Centered label="Профіль">
      <Text as="h1" variant="display">
        Профіль
      </Text>
      <form className="ob-form" onSubmit={submit} noValidate>
        {fixedRole === 'student' && <Text tone="muted">Профіль учня класу.</Text>}
        {fixedRole === 'teacher' && <Text tone="muted">Профіль викладача.</Text>}
        {!fixedRole && (
          <fieldset className="ob-fieldset">
            <legend className="ew-text ew-text--label ew-tone--ink">Хто ви?</legend>
            <Radio
              name="role"
              label="Учень"
              checked={role === 'student'}
              onChange={() => setRole('student')}
            />
            <Radio
              name="role"
              label="Викладач"
              checked={role === 'teacher'}
              onChange={() => setRole('teacher')}
            />
          </fieldset>
        )}
        {role === 'student' && (
          <TextField
            label="Рік народження"
            inputMode="numeric"
            autoComplete="bday-year"
            maxLength={4}
            value={year}
            onChange={(e) => setYear(e.target.value)}
            state={yearError ? 'error' : 'default'}
            message={yearError ?? undefined}
          />
        )}
        {role === 'teacher' && (
          <TextField
            label="Ім’я та прізвище"
            autoComplete="name"
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
            state={nameError ? 'error' : 'default'}
            message={nameError ?? undefined}
          />
        )}
        {role === 'teacher' && (
          <Text tone="muted">Створювати класи можна буде після підтвердження адміністратором.</Text>
        )}
        {error && (
          <div ref={errorRef} tabIndex={-1}>
            <StatusMarker status="error">{error}</StatusMarker>
          </div>
        )}
        <Button type="submit" disabled={pending}>
          {pending ? 'Зачекайте…' : 'Далі'}
        </Button>
      </form>
    </Centered>
  );
}

// ------------------------------------------------------------------ Literacy check (ТЗ §7.6.1)
export interface LiteracyResult {
  step_a: boolean[];
  step_b?: boolean[];
}

export function LiteracyScreen({
  onDone,
  error,
}: {
  onDone: (r: LiteracyResult) => void;
  error: string | null;
}) {
  const [a, setA] = useState<boolean[]>([]);
  const [b, setB] = useState<boolean[]>([]);
  const [typed, setTyped] = useState('');
  const headingRef = useRef<HTMLHeadingElement>(null);
  const errorRef = useFocusOnChange<HTMLDivElement>(error);

  const stepAPassed = a.filter(Boolean).length >= 2;
  const inA = a.length < STEP_A.length;
  const inB = !inA && stepAPassed && b.length < STEP_B.length;
  const result = (sa: boolean[], sb: boolean[]): LiteracyResult =>
    sa.filter(Boolean).length >= 2 ? { step_a: sa, step_b: sb } : { step_a: sa };

  useEffect(() => {
    headingRef.current?.focus(); // §22.4: фокус на нове завдання
  }, [a.length, b.length]);

  /** §7.6.1: Step A < 2/3 → перевірка завершена без Step B; інакше — після 3 спроб Step B. */
  function answerA(correct: boolean) {
    const next = [...a, correct];
    setA(next);
    if (next.length === STEP_A.length && next.filter(Boolean).length < 2) onDone(result(next, []));
  }
  function answerB(correct: boolean) {
    const next = [...b, correct];
    setB(next);
    if (next.length === STEP_B.length) onDone(result(a, next));
  }

  if (error)
    return (
      <Centered label="Перевірка">
        <div ref={errorRef} tabIndex={-1}>
          <StatusMarker status="error">{error}</StatusMarker>
        </div>
        <Button onClick={() => onDone(stepAPassed ? { step_a: a, step_b: b } : { step_a: a })}>
          Спробувати ще раз
        </Button>
      </Centered>
    );

  if (inA) {
    const t = STEP_A[a.length];
    return (
      <Centered label="Знайди такий самий">
        <Text variant="label" tone="muted">
          {`${a.length + 1} / ${STEP_A.length}`}
        </Text>
        <h1 ref={headingRef} tabIndex={-1} className="ew-text ew-text--h1 ew-tone--ink">
          Знайди такий самий
        </h1>
        <p className="ob-stimulus" aria-label={`Зразок: ${t.stimulus.split('').join(' ')}`}>
          {t.stimulus}
        </p>
        <div className="ob-options">
          {t.options.map((o) => (
            <ChoiceOption
              key={o}
              onClick={() => answerA(o === t.stimulus)}
              aria-label={o.split('').join(' ')}
            >
              {o}
            </ChoiceOption>
          ))}
        </div>
      </Centered>
    );
  }

  if (inB) {
    const target = STEP_B[b.length];
    return (
      <Centered label="Напиши так само">
        <Text variant="label" tone="muted">
          {`${b.length + 1} / ${STEP_B.length}`}
        </Text>
        <h1 ref={headingRef} tabIndex={-1} className="ew-text ew-text--h1 ew-tone--ink">
          Напиши так само
        </h1>
        <p className="ob-stimulus" aria-label={`Зразок: ${target.split('').join(' ')}`}>
          {target}
        </p>
        <form
          className="ob-form"
          onSubmit={(e) => {
            e.preventDefault();
            answerB(reproductionCorrect(target, typed));
            setTyped('');
          }}
        >
          <TextField
            label="Твоя відповідь"
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
          <Button type="submit" disabled={!typed.trim()}>
            Далі
          </Button>
        </form>
      </Centered>
    );
  }

  return <LoadingScreen />;
}

// ------------------------------------------------------------------ Results / blocked states (§22.1–22.2)
const MODE_TEXT: Record<LearningContext['literacy_mode'], string> = {
  pre_reader: 'Завдання будуть переважно з картинками та звуком.',
  emerging_reader: 'Завдання будуть із короткими словами та вибором відповіді.',
  independent_reader: 'Завдання будуть із читанням і набором слів.',
};

export function ReadyScreen({
  profile,
  context,
  onSignOut,
  onNewRecoveryCode,
  notice,
}: {
  profile: UserProfile;
  context: LearningContext;
  onSignOut: () => void;
  onNewRecoveryCode?: () => void;
  notice?: string | null;
}) {
  return (
    <Centered label="Готово">
      <Text as="h1" variant="display">
        {`Привіт, ${profile.display_name ?? profile.username}!`}
      </Text>
      <StatusMarker status="success">Самостійний режим готовий.</StatusMarker>
      <Text>{MODE_TEXT[context.literacy_mode]}</Text>
      <Text tone="muted">Слова для навчання з'являться тут, щойно словник буде опубліковано.</Text>
      {notice && <StatusMarker status="error">{notice}</StatusMarker>}
      {onNewRecoveryCode && (
        <Button variant="secondary" onClick={onNewRecoveryCode}>
          Новий код відновлення
        </Button>
      )}
      <Button variant="secondary" onClick={onSignOut}>
        Вийти
      </Button>
    </Centered>
  );
}

export function TeacherPendingScreen({
  profile,
  onSignOut,
}: {
  profile: UserProfile;
  onSignOut: () => void;
}) {
  return (
    <Centered label="Заявку надіслано">
      <Text as="h1" variant="display">
        Заявку надіслано
      </Text>
      <StatusMarker status="info">
        {profile.teacher_status === 'rejected'
          ? 'Заявку не підтверджено.'
          : 'Адміністратор перевірить заявку. Після підтвердження ви зможете створювати класи.'}
      </StatusMarker>
      <Button variant="secondary" onClick={onSignOut}>
        Вийти
      </Button>
    </Centered>
  );
}

export function BlockedScreen({
  message,
  onRetry,
  onSignOut,
}: {
  message: string;
  onRetry?: () => void;
  onSignOut: () => void;
}) {
  const ref = useFocusOnChange<HTMLDivElement>(message);
  return (
    <Centered label="Помилка">
      <div ref={ref} tabIndex={-1}>
        <StatusMarker status="error">{message}</StatusMarker>
      </div>
      {onRetry && <Button onClick={onRetry}>Спробувати ще раз</Button>}
      <Button variant="secondary" onClick={onSignOut}>
        Вийти
      </Button>
    </Centered>
  );
}

// ------------------------------------------------------------------ Recovery code (ТЗ §3.1, ERRATA E-10, ADR-0008)
/**
 * Показ відкритого коду — єдиний раз (у БД лише hash). Далі — лише після підтвердження, що код записано.
 * Код групами по 4 символи; читач екрана озвучує його по символу.
 */
export function RecoveryCodeScreen({
  code,
  intro,
  onDone,
}: {
  code: string;
  intro: string;
  onDone: () => void;
}) {
  const [saved, setSaved] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => headingRef.current?.focus(), []);
  return (
    <Centered label="Код відновлення">
      <h1 ref={headingRef} tabIndex={-1} className="ew-text ew-text--display ew-tone--ink">
        Код відновлення
      </h1>
      <Text>{intro}</Text>
      <p className="ob-code" aria-label={`Код: ${code.replace(/-/g, '').split('').join(' ')}`}>
        {code}
      </p>
      <StatusMarker status="info">
        Код показується лише зараз. Запиши його на папері й збережи вдома.
      </StatusMarker>
      <Checkbox
        label="Я записав(ла) код"
        checked={saved}
        onChange={(e) => setSaved(e.target.checked)}
      />
      <Button disabled={!saved} onClick={onDone}>
        Далі
      </Button>
    </Centered>
  );
}

export interface RecoverDraft {
  username: string;
  recovery_code: string;
  new_password: string;
}

/** «Забули пароль?»: логін + код відновлення + новий пароль (ТЗ §3.1, без email). */
export function RecoverScreen({
  onSubmit,
  onBack,
  error,
  pending,
}: {
  onSubmit: (d: RecoverDraft) => void;
  onBack: () => void;
  error: string | null;
  pending: boolean;
}) {
  const [username, setUsername] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const shown = localError ?? error;
  const errorRef = useFocusOnChange<HTMLDivElement>(shown);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    if (password.length < 8) return setLocalError(authMessage.password_weak);
    if (password !== repeat) return setLocalError('Паролі не збігаються.');
    setLocalError(null);
    onSubmit({
      username: normalizeUsername(username),
      recovery_code: code,
      new_password: password,
    });
  }

  return (
    <Centered label="Відновлення доступу">
      <Text as="h1" variant="display">
        Відновлення доступу
      </Text>
      <Text tone="muted">Потрібен код відновлення, який ти записав(ла) під час реєстрації.</Text>
      <form className="ob-form" onSubmit={submit} noValidate>
        <TextField
          label="Логін"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          required
        />
        <TextField
          label="Код відновлення"
          name="recovery-code"
          autoComplete="one-time-code"
          autoCapitalize="characters"
          spellCheck={false}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          required
        />
        <TextField
          label="Новий пароль"
          type="password"
          name="new-password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        <TextField
          label="Повтори новий пароль"
          type="password"
          name="repeat-password"
          autoComplete="new-password"
          value={repeat}
          onChange={(e) => setRepeat(e.target.value)}
          required
        />
        {shown && (
          <div ref={errorRef} tabIndex={-1}>
            <StatusMarker status="error">{shown}</StatusMarker>
          </div>
        )}
        <Button type="submit" disabled={pending || !username || !code || !password || !repeat}>
          {pending ? 'Зачекайте…' : 'Змінити пароль'}
        </Button>
      </form>
      <Button variant="secondary" onClick={onBack}>
        Назад до входу
      </Button>
    </Centered>
  );
}
