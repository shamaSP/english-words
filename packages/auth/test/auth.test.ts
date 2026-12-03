import { beforeAll, describe, expect, it } from 'vitest';
import {
  type Jwk,
  generateRecoveryCode,
  hashRecoveryCode,
  issuerFromPublishableKey,
  normalizeRecoveryCode,
  verifySessionToken,
} from '../src';

const ISS = 'https://destined-wasp-4869.clerk.accounts.dev';
const NOW = 1_793_880_000;
let privateKey: CryptoKey;
let jwk: Jwk;

const b64url = (bytes: Uint8Array | ArrayBuffer) =>
  Buffer.from(bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes).toString('base64url');

async function sign(
  payload: Record<string, unknown>,
  header: Record<string, unknown> = { alg: 'RS256', kid: 'k1', typ: 'JWT' },
) {
  const h = b64url(new TextEncoder().encode(JSON.stringify(header)));
  const p = b64url(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    privateKey,
    new TextEncoder().encode(`${h}.${p}`),
  );
  return `${h}.${p}.${b64url(sig)}`;
}

const base = {
  sub: 'user_123',
  sid: 'sess_1',
  iss: ISS,
  azp: 'https://english-words.sshamap.workers.dev',
  exp: NOW + 60,
  nbf: NOW - 10,
};
const opts = () => ({
  issuer: ISS,
  authorizedParties: ['https://english-words.sshamap.workers.dev'],
  jwks: [jwk],
  now: NOW,
});

beforeAll(async () => {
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
  privateKey = pair.privateKey;
  const pub = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey;
  jwk = { kid: 'k1', kty: 'RSA', n: pub.n!, e: pub.e! };
});

describe('verifySessionToken (ADR-0004, v1.6 identity vector 6)', () => {
  it('accepts a valid token and returns only the subject', async () => {
    expect(await verifySessionToken(await sign(base), opts())).toEqual({
      ok: true,
      subject: 'user_123',
      sessionId: 'sess_1',
      expiresAt: NOW + 60,
    });
  });

  it.each([
    ['expired', { ...base, exp: NOW - 10 }],
    ['not_yet_valid', { ...base, nbf: NOW + 60 }],
    ['wrong_issuer', { ...base, iss: 'https://evil.example' }],
    ['wrong_party', { ...base, azp: 'https://evil.example' }],
  ])('rejects %s', async (reason, payload) => {
    expect(await verifySessionToken(await sign(payload), opts())).toEqual({ ok: false, reason });
  });

  it('rejects a forged signature (payload changed after signing)', async () => {
    const t = await sign(base);
    const [h, , s] = t.split('.');
    const forged = b64url(new TextEncoder().encode(JSON.stringify({ ...base, sub: 'user_admin' })));
    expect(await verifySessionToken(`${h}.${forged}.${s}`, opts())).toEqual({
      ok: false,
      reason: 'bad_signature',
    });
  });

  it('rejects alg=none and HS256 substitution', async () => {
    const none = `${b64url(new TextEncoder().encode('{"alg":"none","kid":"k1"}'))}.${b64url(new TextEncoder().encode(JSON.stringify(base)))}.`;
    expect(await verifySessionToken(none, opts())).toEqual({
      ok: false,
      reason: 'unsupported_alg',
    });
    const hs = await sign(base, { alg: 'HS256', kid: 'k1' });
    expect(await verifySessionToken(hs, opts())).toEqual({ ok: false, reason: 'unsupported_alg' });
  });

  it('rejects an unknown key id and garbage', async () => {
    expect(
      await verifySessionToken(await sign(base, { alg: 'RS256', kid: 'other' }), opts()),
    ).toEqual({ ok: false, reason: 'unknown_key' });
    expect(await verifySessionToken('not-a-jwt', opts())).toEqual({
      ok: false,
      reason: 'malformed',
    });
  });

  it('derives the issuer from a Clerk publishable key', () => {
    expect(
      issuerFromPublishableKey('pk_test_ZGVzdGluZWQtd2FzcC00ODY5LmNsZXJrLmFjY291bnRzLmRldiQ'),
    ).toBe(ISS);
  });
});

describe('recovery codes (ТЗ v1.2 §3.1)', () => {
  it('generates 128-bit codes in readable groups, all different', () => {
    const codes = new Set(Array.from({ length: 200 }, () => generateRecoveryCode()));
    expect(codes.size).toBe(200);
    for (const c of codes)
      expect(c).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{1,4}){6}$/);
  });

  it('hashes tolerant to case, spaces and look-alike letters; rejects malformed input', async () => {
    const code = generateRecoveryCode();
    const h = await hashRecoveryCode(code);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(await hashRecoveryCode(` ${code.toLowerCase().replace(/-/g, ' ')} `)).toBe(h);
    expect(await hashRecoveryCode(code.replace(/0/g, 'O').replace(/1/g, 'I'))).toBe(h);
    expect(normalizeRecoveryCode('short')).toBeNull();
    expect(await hashRecoveryCode('UUUU-UUUU-UUUU-UUUU-UUUU-UUUU-UU')).toBeNull();
  });
});
