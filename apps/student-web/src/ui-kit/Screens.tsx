/** Внутрішній перегляд екранів першого запуску для visual QA (DS v1.3 §0A.3) — фейкові дані, без Clerk і API. */
import { GraphPaper } from '@ew/design-system';
import type { AuthPort } from '../auth/port';
import {
  AuthScreen,
  LiteracyScreen,
  ProfileScreen,
  ReadyScreen,
  RecoverScreen,
  RecoveryCodeScreen,
  TeacherPendingScreen,
} from '../onboarding/screens';
import '../onboarding/onboarding.css';

const auth: AuthPort = {
  status: 'signed_out',
  signIn: async () => ({ ok: true }),
  signUp: async () => ({ ok: true }),
  signOut: async () => {},
  getToken: async () => null,
};
const profile = {
  user_id: '019a5a3c-0000-7000-8000-000000000001',
  username: 'olia_2016',
  display_name: null,
  birth_year: 2016,
  role: 'student',
  account_status: 'active',
  teacher_status: null,
  profile_timezone: 'Europe/Kyiv',
  email: null,
  email_verified: false,
  last_active_context_id: null,
  state_version: 1,
} as const;
const context = {
  context_id: '019a5a3c-0000-7000-8000-000000000002',
  context_type: 'self',
  class_id: null,
  status: 'active',
  literacy_mode: 'emerging_reader',
  placement_difficulty: 1,
  opened_stage: 1,
  state_version: 1,
} as const;

export default function Screens() {
  const s = new URLSearchParams(window.location.search).get('s') ?? 'auth';
  const noop = () => {};
  const body = {
    auth: <AuthScreen auth={auth} onForgot={() => {}} />,
    profile: <ProfileScreen onSubmit={noop} error={null} pending={false} />,
    'profile-error': (
      <ProfileScreen
        onSubmit={noop}
        error="Немає зв’язку. Перевірте інтернет і спробуйте ще раз."
        pending={false}
      />
    ),
    literacy: <LiteracyScreen onDone={noop} error={null} />,
    ready: (
      <ReadyScreen
        profile={{ ...profile }}
        context={{ ...context }}
        onSignOut={noop}
        onNewRecoveryCode={noop}
      />
    ),
    'recovery-code': (
      <RecoveryCodeScreen
        code="7K3M-Q9TV-XH2C-PW4R-8NBD-J6FA-5E"
        intro="Якщо забудеш пароль, цей код допоможе його змінити."
        onDone={noop}
      />
    ),
    recover: <RecoverScreen onSubmit={noop} onBack={noop} error={null} pending={false} />,
    'recover-error': (
      <RecoverScreen
        onSubmit={noop}
        onBack={noop}
        error="Логін або код відновлення не підходять. Перевірте й спробуйте ще раз."
        pending={false}
      />
    ),
    teacher: (
      <TeacherPendingScreen
        profile={{ ...profile, role: 'teacher', teacher_status: 'pending' }}
        onSignOut={noop}
      />
    ),
  }[s];
  return <GraphPaper className="ew-root ob-root">{body}</GraphPaper>;
}
