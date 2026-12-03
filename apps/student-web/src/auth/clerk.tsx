/** Адаптер Clerk (ADR-0004): headless-хуки, без готових компонентів Clerk (Design System v1.3 §5). */
import { ClerkProvider, useAuth, useClerk, useSignIn, useSignUp } from '@clerk/clerk-react';
import { createContext, type ReactNode, useContext, useMemo } from 'react';
import type { AuthFailure, AuthPort, AuthResult } from './port';

/** Публічний ключ dev-інстансу Clerk — не секрет (той самий, що у wrangler.jsonc vars). */
const PUBLISHABLE_KEY =
  (import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string | undefined) ??
  'pk_test_ZGVzdGluZWQtd2FzcC00ODY5LmNsZXJrLmFjY291bnRzLmRldiQ';

const Ctx = createContext<AuthPort | null>(null);

export function useAuthPort(): AuthPort {
  const port = useContext(Ctx);
  if (!port) throw new Error('AuthPort provider missing');
  return port;
}

/** Для тестів і UI-kit: підставити свій AuthPort. */
export function AuthPortProvider({ port, children }: { port: AuthPort; children: ReactNode }) {
  return <Ctx.Provider value={port}>{children}</Ctx.Provider>;
}

function failure(err: unknown): AuthFailure {
  const codes: string[] = ((err as { errors?: { code?: string }[] })?.errors ?? []).map(
    (e) => e.code ?? '',
  );
  if (codes.some((c) => c === 'form_identifier_exists')) return 'username_taken';
  if (
    codes.some(
      (c) =>
        c.startsWith('form_password_pwned') ||
        c === 'form_password_length_too_short' ||
        c.includes('password_validation'),
    )
  )
    return 'password_weak';
  if (
    codes.some(
      (c) =>
        c === 'form_param_format_invalid' ||
        c === 'form_username_invalid_character' ||
        c.includes('username'),
    )
  )
    return 'username_invalid';
  if (codes.some((c) => c === 'form_identifier_not_found' || c === 'form_password_incorrect'))
    return 'invalid_credentials';
  if (codes.some((c) => c === 'too_many_requests')) return 'rate_limited';
  if (err instanceof TypeError) return 'network';
  return 'unknown';
}

function ClerkPort({ children }: { children: ReactNode }) {
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const { signIn, setActive: setActiveIn } = useSignIn();
  const { signUp, setActive: setActiveUp } = useSignUp();
  const clerk = useClerk();

  const port = useMemo<AuthPort>(
    () => ({
      status: !isLoaded ? 'loading' : isSignedIn ? 'signed_in' : 'signed_out',
      async signIn(username, password): Promise<AuthResult> {
        if (!signIn || !setActiveIn) return { ok: false, reason: 'network' };
        try {
          const r = await signIn.create({ identifier: username, password });
          if (r.status !== 'complete') return { ok: false, reason: 'unknown' };
          await setActiveIn({ session: r.createdSessionId });
          return { ok: true };
        } catch (e) {
          return { ok: false, reason: failure(e) };
        }
      },
      async signUp(username, password): Promise<AuthResult> {
        if (!signUp || !setActiveUp) return { ok: false, reason: 'network' };
        try {
          // ТЗ §3.1: лише username + пароль, email не потрібен.
          const r = await signUp.create({ username, password });
          if (r.status !== 'complete') return { ok: false, reason: 'unknown' };
          await setActiveUp({ session: r.createdSessionId });
          return { ok: true };
        } catch (e) {
          return { ok: false, reason: failure(e) };
        }
      },
      async signOut() {
        await clerk.signOut();
      },
      getToken: () => getToken(),
    }),
    [isLoaded, isSignedIn, signIn, signUp, setActiveIn, setActiveUp, clerk, getToken],
  );
  return <Ctx.Provider value={port}>{children}</Ctx.Provider>;
}

export function ClerkAuthProvider({ children }: { children: ReactNode }) {
  return (
    <ClerkProvider publishableKey={PUBLISHABLE_KEY}>
      <ClerkPort>{children}</ClerkPort>
    </ClerkProvider>
  );
}
