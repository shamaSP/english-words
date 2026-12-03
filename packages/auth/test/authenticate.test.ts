import { beforeAll, describe, expect, it } from 'vitest';
import { authenticate, bearerToken, type Jwk, jwksProvider } from '../src';

const ISS = 'https://destined-wasp-4869.clerk.accounts.dev';
const AZP = 'https://english-words.sshamap.workers.dev';
const NOW = 1_793_880_000;
const b64url = (b: Uint8Array | ArrayBuffer) =>
  Buffer.from(b instanceof ArrayBuffer ? new Uint8Array(b) : b).toString('base64url');

interface Key {
  priv: CryptoKey;
  jwk: Jwk;
}
async function makeKey(kid: string): Promise<Key> {
  const pair = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const pub = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey;
  return { priv: pair.privateKey, jwk: { kid, kty: 'RSA', n: pub.n!, e: pub.e!, alg: 'RS256' } };
}
async function sign(key: Key, payload: Record<string, unknown>) {
  const enc = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)));
  const hp = `${enc({ alg: 'RS256', kid: key.jwk.kid, typ: 'JWT' })}.${enc(payload)}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key.priv, new TextEncoder().encode(hp));
  return `${hp}.${b64url(sig)}`;
}
const claims = { sub: 'user_1', iss: ISS, azp: AZP, exp: NOW + 60, nbf: NOW - 5 };

let k1: Key;
let k2: Key;
beforeAll(async () => {
  [k1, k2] = await Promise.all([makeKey('k1'), makeKey('k2')]);
});

function fakeFetch(sets: Jwk[][]) {
  const calls: string[] = [];
  let i = 0;
  const f = (async (url: string) => {
    calls.push(String(url));
    const keys = sets[Math.min(i++, sets.length - 1)];
    return new Response(JSON.stringify({ keys }), {
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe('bearerToken', () => {
  it.each([
    [null, null],
    ['', null],
    ['Basic abc', null],
    ['Bearer abc', null],
    ['Bearer a.b.c', 'a.b.c'],
    ['bearer a.b.c', null],
  ])('%s → %s', (h, want) => expect(bearerToken(h)).toBe(want));
});

describe('authenticate (Arch v1.4 §11.2, ADR-0004)', () => {
  it('valid session → subject; JWKS fetched once and cached', async () => {
    const { f, calls } = fakeFetch([[k1.jwk]]);
    const jwks = jwksProvider(ISS, { fetch: f, now: () => 0 });
    const o = { issuer: ISS, authorizedParties: [AZP], jwks, now: NOW };
    const token = await sign(k1, claims);
    expect(await authenticate(`Bearer ${token}`, o)).toEqual({ ok: true, subject: 'user_1' });
    expect(await authenticate(`Bearer ${token}`, o)).toEqual({ ok: true, subject: 'user_1' });
    expect(calls).toEqual([`${ISS}/.well-known/jwks.json`]);
  });

  it('missing header → missing, without network', async () => {
    const { f, calls } = fakeFetch([[k1.jwk]]);
    const o = {
      issuer: ISS,
      authorizedParties: [AZP],
      jwks: jwksProvider(ISS, { fetch: f }),
      now: NOW,
    };
    expect(await authenticate(undefined, o)).toEqual({ ok: false, reason: 'missing' });
    expect(calls).toEqual([]);
  });

  it('key rotation: unknown kid → one refresh, then accepted', async () => {
    let t = 0;
    const { f, calls } = fakeFetch([[k1.jwk], [k1.jwk, k2.jwk]]);
    const jwks = jwksProvider(ISS, { fetch: f, now: () => t, minRefreshMs: 60_000 });
    const o = { issuer: ISS, authorizedParties: [AZP], jwks, now: NOW };
    await authenticate(`Bearer ${await sign(k1, claims)}`, o);
    t = 61_000;
    expect(await authenticate(`Bearer ${await sign(k2, claims)}`, o)).toEqual({
      ok: true,
      subject: 'user_1',
    });
    expect(calls).toHaveLength(2);
  });

  it('unknown kid is rate-limited: no refresh storm from forged tokens', async () => {
    const { f, calls } = fakeFetch([[k1.jwk]]);
    const jwks = jwksProvider(ISS, { fetch: f, now: () => 1_000, minRefreshMs: 60_000 });
    const o = { issuer: ISS, authorizedParties: [AZP], jwks, now: NOW };
    const forged = await sign(k2, claims);
    for (let i = 0; i < 5; i++)
      expect(await authenticate(`Bearer ${forged}`, o)).toEqual({
        ok: false,
        reason: 'unknown_key',
      });
    expect(calls).toHaveLength(1);
  });

  it.each([
    ['expired', { ...claims, exp: NOW - 10 }],
    ['wrong_issuer', { ...claims, iss: 'https://evil.example' }],
    ['wrong_party', { ...claims, azp: 'https://evil.example' }],
  ])('%s is rejected', async (reason, payload) => {
    const { f } = fakeFetch([[k1.jwk]]);
    const o = {
      issuer: ISS,
      authorizedParties: [AZP],
      jwks: jwksProvider(ISS, { fetch: f }),
      now: NOW,
    };
    expect(await authenticate(`Bearer ${await sign(k1, payload)}`, o)).toEqual({
      ok: false,
      reason,
    });
  });
});

describe('clerkUsername (ADR-0007)', () => {
  it('reads username with the secret key; 404 → null; malformed id → null without network', async () => {
    const seen: { url?: string; auth?: string } = {};
    const ok = (async (url: string, init?: RequestInit) => {
      seen.url = url;
      seen.auth = new Headers(init?.headers).get('authorization') ?? undefined;
      return new Response(JSON.stringify({ username: 'kid_one' }));
    }) as unknown as typeof fetch;
    const { clerkUsername } = await import('../src');
    expect(await clerkUsername('sk_test_x', 'user_2abc', ok)).toBe('kid_one');
    expect(seen).toEqual({
      url: 'https://api.clerk.com/v1/users/user_2abc',
      auth: 'Bearer sk_test_x',
    });
    const nf = (async () => new Response('{}', { status: 404 })) as unknown as typeof fetch;
    expect(await clerkUsername('sk', 'user_2abc', nf)).toBeNull();
    expect(await clerkUsername('sk', '../admin', ok)).toBeNull();
    const boom = (async () => new Response('', { status: 500 })) as unknown as typeof fetch;
    await expect(clerkUsername('sk', 'user_2abc', boom)).rejects.toThrow();
  });
});

describe('clerkSetPassword (ADR-0008)', () => {
  it('PATCHes password and signs out other sessions; 422 → rejected; 404 → not_found', async () => {
    const seen: { method?: string; body?: unknown } = {};
    const ok = (async (_url: string, init?: RequestInit) => {
      seen.method = init?.method;
      seen.body = JSON.parse(String(init?.body));
      return new Response('{}');
    }) as unknown as typeof fetch;
    const { clerkSetPassword } = await import('../src');
    expect(await clerkSetPassword('sk', 'user_2abc', 'n3w-Secret!', ok)).toBe('ok');
    expect(seen).toEqual({
      method: 'PATCH',
      body: { password: 'n3w-Secret!', sign_out_of_other_sessions: true },
    });
    const weak = (async () => new Response('{}', { status: 422 })) as unknown as typeof fetch;
    expect(await clerkSetPassword('sk', 'user_2abc', 'password', weak)).toBe('rejected');
    const nf = (async () => new Response('{}', { status: 404 })) as unknown as typeof fetch;
    expect(await clerkSetPassword('sk', 'user_2abc', 'x'.repeat(10), nf)).toBe('not_found');
    expect(await clerkSetPassword('sk', '../admin', 'x'.repeat(10), ok)).toBe('not_found');
    const boom = (async () => new Response('', { status: 500 })) as unknown as typeof fetch;
    await expect(clerkSetPassword('sk', 'user_2abc', 'x'.repeat(10), boom)).rejects.toThrow();
  });
});
