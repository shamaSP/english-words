/**
 * Перевірка сесійного JWT провайдера (Clerk) у Worker'і без мережі на кожен запит (ADR-0004, Arch v1.4 §11.2).
 * Лише WebCrypto (RS256) — однаково у Workers і Node, ~1 мс CPU. Провайдер лише встановлює subject;
 * ролі/статуси/контексти беруться з PostgreSQL (Arch v1.4 §11: metadata провайдера не авторитетні).
 */

export interface Jwk {
  kid: string;
  kty: 'RSA';
  n: string;
  e: string;
  alg?: string;
  use?: string;
}

export interface VerifyOptions {
  /** Очікуваний `iss` — Frontend API Clerk, напр. https://<instance>.clerk.accounts.dev */
  issuer: string;
  /** Дозволені `azp` (origin фронтенду). Порожній список — перевірку не робимо (лише для тестів/сервер-сервер). */
  authorizedParties: readonly string[];
  jwks: readonly Jwk[];
  /** epoch seconds */
  now: number;
  /** Допустимий розсинхрон годинника, с. */
  clockSkewSec?: number;
}

export type SessionVerification =
  | { ok: true; subject: string; sessionId: string | null; expiresAt: number }
  | {
      ok: false;
      reason:
        | 'malformed'
        | 'unsupported_alg'
        | 'unknown_key'
        | 'bad_signature'
        | 'expired'
        | 'not_yet_valid'
        | 'wrong_issuer'
        | 'wrong_party';
    };

const b64urlToBytes = (s: string): Uint8Array<ArrayBuffer> => {
  const b64 = s
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(s.length / 4) * 4, '=');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

const decodeJson = (part: string): Record<string, unknown> | null => {
  try {
    return JSON.parse(new TextDecoder().decode(b64urlToBytes(part)));
  } catch {
    return null;
  }
};

const keyCache = new Map<string, Promise<CryptoKey>>();

function importKey(jwk: Jwk): Promise<CryptoKey> {
  const cacheKey = `${jwk.kid}:${jwk.n.slice(0, 16)}`;
  let p = keyCache.get(cacheKey);
  if (!p) {
    p = crypto.subtle.importKey(
      'jwk',
      { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    keyCache.set(cacheKey, p);
  }
  return p;
}

export async function verifySessionToken(
  token: string,
  o: VerifyOptions,
): Promise<SessionVerification> {
  const parts = token.split('.');
  if (parts.length !== 3) return { ok: false, reason: 'malformed' };
  const header = decodeJson(parts[0]);
  const payload = decodeJson(parts[1]);
  if (!header || !payload) return { ok: false, reason: 'malformed' };
  // Лише RS256: відсікає `none` та підміну алгоритму (HS256 з публічним ключем як секретом).
  if (header.alg !== 'RS256') return { ok: false, reason: 'unsupported_alg' };
  const jwk = o.jwks.find((k) => k.kid === header.kid);
  if (!jwk) return { ok: false, reason: 'unknown_key' };

  let valid: boolean;
  try {
    valid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      await importKey(jwk),
      b64urlToBytes(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
    );
  } catch {
    return { ok: false, reason: 'bad_signature' };
  }
  if (!valid) return { ok: false, reason: 'bad_signature' };

  const skew = o.clockSkewSec ?? 5;
  const exp = Number(payload.exp);
  const nbf = payload.nbf == null ? null : Number(payload.nbf);
  if (!Number.isFinite(exp) || o.now - skew >= exp) return { ok: false, reason: 'expired' };
  if (nbf != null && o.now + skew < nbf) return { ok: false, reason: 'not_yet_valid' };
  if (payload.iss !== o.issuer) return { ok: false, reason: 'wrong_issuer' };
  if (o.authorizedParties.length && !o.authorizedParties.includes(String(payload.azp))) {
    return { ok: false, reason: 'wrong_party' };
  }
  if (typeof payload.sub !== 'string' || !payload.sub) return { ok: false, reason: 'malformed' };
  return {
    ok: true,
    subject: payload.sub,
    sessionId: typeof payload.sid === 'string' ? payload.sid : null,
    expiresAt: exp,
  };
}

/** Clerk: `pk_test_<base64("<frontend-api-host>$")>` → https://<frontend-api-host> (публічна інформація). */
export function issuerFromPublishableKey(publishableKey: string): string {
  const encoded = publishableKey.replace(/^pk_(test|live)_/, '');
  const host = atob(encoded.replace(/-/g, '+').replace(/_/g, '/')).replace(/\$$/, '');
  if (!/^[a-z0-9.-]+$/.test(host)) throw new Error('Unexpected publishable key format');
  return `https://${host}`;
}
