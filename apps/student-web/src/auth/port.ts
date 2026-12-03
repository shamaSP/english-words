/**
 * AuthPort — межа між екранами й провайдером входу (Arch v1.4 §11: провайдер ізольовано).
 * Екрани знають лише цей інтерфейс; Clerk — у `clerk.tsx`, у тестах — фейк.
 */
export type AuthStatus = 'loading' | 'signed_out' | 'signed_in';

export type AuthFailure =
  | 'invalid_credentials'
  | 'username_taken'
  | 'username_invalid'
  | 'password_weak'
  | 'rate_limited'
  | 'network'
  | 'unknown';

export type AuthResult = { ok: true } | { ok: false; reason: AuthFailure };

export interface AuthPort {
  readonly status: AuthStatus;
  signIn(username: string, password: string): Promise<AuthResult>;
  signUp(username: string, password: string): Promise<AuthResult>;
  signOut(): Promise<void>;
  /** Сесійний JWT для `Authorization: Bearer` (ADR-0004). */
  getToken(): Promise<string | null>;
}

/** Arch v1.4 §11.1: lowercase Latin, цифри, underscore. Довжина — обмеження Clerk (4–64). */
export const USERNAME_RE = /^[a-z0-9_]{4,64}$/;
export const normalizeUsername = (raw: string) => raw.trim().toLowerCase();
