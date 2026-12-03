/**
 * Автентифікація запиту API (Arch v1.4 §11.2: провайдер лише встановлює subject; ролі — з БД).
 * JWKS кешується в ізоляті; невідомий `kid` (ротація ключів Clerk) → одне примусове оновлення,
 * не частіше ніж раз на `minRefreshMs`, щоб підроблені токени не перетворили Worker на DoS-проксі до Clerk.
 */
import { type Jwk, verifySessionToken } from './session';

export interface JwksProvider {
  get(): Promise<readonly Jwk[]>;
  /** Примусово оновити (ротація ключів). Повертає `null`, якщо оновлення зараз заборонене лімітом. */
  refresh(): Promise<readonly Jwk[] | null>;
}

export interface JwksProviderOptions {
  fetch?: typeof fetch;
  ttlMs?: number;
  minRefreshMs?: number;
  now?: () => number;
}

export function jwksProvider(issuer: string, o: JwksProviderOptions = {}): JwksProvider {
  const doFetch = o.fetch ?? fetch;
  const ttl = o.ttlMs ?? 10 * 60_000;
  const minRefresh = o.minRefreshMs ?? 60_000;
  const now = o.now ?? Date.now;
  let cache: { at: number; keys: readonly Jwk[] } | null = null;
  let inflight: Promise<readonly Jwk[]> | null = null;

  const load = () => {
    inflight ??= (async () => {
      try {
        const res = await doFetch(`${issuer}/.well-known/jwks.json`);
        if (!res.ok) throw new Error(`jwks ${res.status}`);
        const keys = ((await res.json()) as { keys?: Jwk[] }).keys ?? [];
        cache = { at: now(), keys };
        return keys;
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  };

  return {
    get: async () => (cache && now() - cache.at < ttl ? cache.keys : load()),
    refresh: async () => (cache && now() - cache.at < minRefresh ? null : load()),
  };
}

/** `Authorization: Bearer <jwt>` → токен або `null`. */
export function bearerToken(authorization: string | null | undefined): string | null {
  const m = /^Bearer\s+([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\s*$/.exec(
    authorization ?? '',
  );
  return m ? m[1] : null;
}

export interface AuthenticateOptions {
  issuer: string;
  authorizedParties: readonly string[];
  jwks: JwksProvider;
  /** epoch seconds */
  now: number;
}

export type AuthResult = { ok: true; subject: string } | { ok: false; reason: string };

export async function authenticate(
  authorization: string | null | undefined,
  o: AuthenticateOptions,
): Promise<AuthResult> {
  const token = bearerToken(authorization);
  if (!token) return { ok: false, reason: 'missing' };
  const base = { issuer: o.issuer, authorizedParties: o.authorizedParties, now: o.now };
  let r = await verifySessionToken(token, { ...base, jwks: await o.jwks.get() });
  if (!r.ok && r.reason === 'unknown_key') {
    const fresh = await o.jwks.refresh();
    if (fresh) r = await verifySessionToken(token, { ...base, jwks: fresh });
  }
  return r.ok ? { ok: true, subject: r.subject } : { ok: false, reason: r.reason };
}
