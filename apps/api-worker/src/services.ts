/**
 * Залежності маршрутів API з оточення Worker'а. Тести підставляють свої (createApp(_, services)).
 * Конфігурація: CLERK_PUBLISHABLE_KEY (публічний, vars), AUTH_AUTHORIZED_PARTIES (origin'и фронтенду, через кому, vars),
 * DATABASE_URL (секрет Worker'а; ніколи не в git / VITE_* / логах — CLAUDE.md).
 */
import {
  type AuthResult,
  authenticate,
  clerkSetPassword,
  clerkUsername,
  generateRecoveryCode,
  hashRecoveryCode,
  issuerFromPublishableKey,
  type JwksProvider,
  type SetPasswordResult,
  jwksProvider,
} from '@ew/auth';
import type { JoinKey } from '@ew/application';
import { neonHttpClient, type SqlClient } from '@ew/db/sql';

export interface Env {
  readonly ASSETS: Fetcher;
  readonly CLERK_PUBLISHABLE_KEY?: string;
  readonly AUTH_AUTHORIZED_PARTIES?: string;
  readonly DATABASE_URL?: string;
  /** Секрет Worker'а: Clerk Backend API (username для createProfile, ADR-0007). */
  readonly CLERK_SECRET_KEY?: string;
  /**
   * Секрет Worker'а: AES-256-GCM ключ (32 байти base64) для повторного показу посилання-запрошення викладачу
   * (Arch v1.4 §15 JOIN_CREDENTIAL_KEY_V<n>, ТЗ §4.2, ADR-0014). Задає workflow «Class setup»; у клієнт не потрапляє.
   */
  readonly JOIN_CREDENTIAL_KEY_V1?: string;
}

export interface Services {
  authenticate(authorization: string | undefined): Promise<AuthResult>;
  sql(): SqlClient;
  providerUsername(authSubject: string): Promise<string | null>;
  /** ADR-0008: новий пароль у провайдері після recovery-коду. */
  setProviderPassword(authSubject: string, password: string): Promise<SetPasswordResult>;
  /** ADR-0004 п. 2: генерація й hash recovery-кодів (WebCrypto). */
  readonly recoveryCodes: { generate(): string; hash(input: string): Promise<string | null> };
  /** ADR-0014: ключі шифрування токенів приєднання; `current` — для нових посилань. */
  joinKeys(): { current: JoinKey | null; byVersion(version: string): JoinKey | null };
}
export type ServicesFactory = (env: Env) => Services;

/** Відсутня конфігурація — збій залежності (503 DEPENDENCY_UNAVAILABLE), а не «успіх» чи 401. */
export class ConfigError extends Error {
  override name = 'ConfigError';
}

// Кеш на ізолят: JWKS і HTTP-клієнт Neon не створюються на кожен запит.
const jwksByIssuer = new Map<string, JwksProvider>();
const sqlByUrl = new Map<string, SqlClient>();

export const defaultServices: ServicesFactory = (env) => ({
  async authenticate(authorization) {
    if (!env.CLERK_PUBLISHABLE_KEY) throw new ConfigError('CLERK_PUBLISHABLE_KEY');
    const issuer = issuerFromPublishableKey(env.CLERK_PUBLISHABLE_KEY);
    let jwks = jwksByIssuer.get(issuer);
    if (!jwks) jwksByIssuer.set(issuer, (jwks = jwksProvider(issuer)));
    const authorizedParties = (env.AUTH_AUTHORIZED_PARTIES ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    // Без списку origin'ів токен іншого застосунку того ж інстансу Clerk пройшов би — fail closed.
    if (!authorizedParties.length) throw new ConfigError('AUTH_AUTHORIZED_PARTIES');
    return authenticate(authorization, {
      issuer,
      authorizedParties,
      jwks,
      now: Math.floor(Date.now() / 1000),
    });
  },
  sql() {
    if (!env.DATABASE_URL) throw new ConfigError('DATABASE_URL');
    let client = sqlByUrl.get(env.DATABASE_URL);
    if (!client) sqlByUrl.set(env.DATABASE_URL, (client = neonHttpClient(env.DATABASE_URL)));
    return client;
  },
  providerUsername(authSubject) {
    if (!env.CLERK_SECRET_KEY) throw new ConfigError('CLERK_SECRET_KEY');
    return clerkUsername(env.CLERK_SECRET_KEY, authSubject);
  },
  setProviderPassword(authSubject, password) {
    if (!env.CLERK_SECRET_KEY) throw new ConfigError('CLERK_SECRET_KEY');
    return clerkSetPassword(env.CLERK_SECRET_KEY, authSubject, password);
  },
  recoveryCodes: { generate: () => generateRecoveryCode(), hash: hashRecoveryCode },
  joinKeys() {
    const v1: JoinKey | null = env.JOIN_CREDENTIAL_KEY_V1
      ? { version: 'v1', keyB64: env.JOIN_CREDENTIAL_KEY_V1.trim() }
      : null;
    return { current: v1, byVersion: (v) => (v === 'v1' ? v1 : null) };
  },
});
