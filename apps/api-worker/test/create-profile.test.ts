/** POST /api/v1/me (ERRATA E-09, ADR-0007) через Hono-застосунок і справжній PostgreSQL (PGlite, baseline). */
import type { PGlite } from '@electric-sql/pglite';
import { ErrorResponse, LearningContext, UserProfile } from '@ew/contracts';
import { createBaselineDb } from '@ew/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateRecoveryCode, hashRecoveryCode } from '@ew/auth';
import { createApp } from '../src/app';
import type { Services } from '../src/services';

const env = { ASSETS: { fetch: () => new Response('asset') } };
let pg: PGlite;
let app: ReturnType<typeof createApp>;
beforeAll(async () => {
  pg = await createBaselineDb();
  const services = (): Services => ({
    authenticate: async (h) =>
      h?.startsWith('Bearer ok.')
        ? { ok: true, subject: h.slice('Bearer ok.'.length) }
        : { ok: false, reason: 'bad_signature' },
    sql: () => ({ query: async (t, p) => (await pg.query(t, p)).rows as never[] }),
    providerUsername: async (s) => `kid_${s.replace(/\W/g, '')}`,
    setProviderPassword: async () => 'ok',
    recoveryCodes: { generate: generateRecoveryCode, hash: hashRecoveryCode },
    joinKeys: () => ({ current: null, byVersion: () => null }),
  });
  app = createApp(undefined, services);
});
afterAll(() => pg.close());

const post = (subject: string | null, body: unknown, key: string | null = 'idem-key-0001') =>
  app.request(
    '/api/v1/me',
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(subject ? { authorization: `Bearer ok.${subject}` } : {}),
        ...(key ? { 'idempotency-key': key } : {}),
      },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    },
    env,
  );
const student = { role: 'student', birth_year: 2016, profile_timezone: 'Europe/Kyiv' };

describe('POST /api/v1/me', () => {
  it('201 → then GET /me returns the same profile', async () => {
    const res = await post('user_a1', student);
    expect(res.status).toBe(201);
    const created = UserProfile.parse(await res.json());
    expect(created).toMatchObject({ username: 'kid_user_a1', role: 'student' });
    const me = await app.request(
      '/api/v1/me',
      { headers: { authorization: 'Bearer ok.user_a1' } },
      env,
    );
    expect(me.status).toBe(200);
    expect(await me.json()).toEqual(created);
  });

  it('replay with the same key → same body; new key → 200 existing profile', async () => {
    const a = await (await post('user_b2', student, 'idem-key-b2')).json();
    const replay = await post('user_b2', student, 'idem-key-b2');
    expect(replay.status).toBe(201);
    expect(await replay.json()).toEqual(a);
    const again = await post('user_b2', student, 'idem-key-b2-new');
    expect(again.status).toBe(200);
  });

  it.each([
    ['no session', null, student, 'idem-key-0001', 401, 'UNAUTHENTICATED'],
    ['no Idempotency-Key', 'user_c3', student, null, 400, 'VALIDATION_ERROR'],
    ['malformed JSON', 'user_c3', '{nope', 'idem-key-0001', 400, 'VALIDATION_ERROR'],
    [
      'student without birth year',
      'user_c3',
      { role: 'student', profile_timezone: 'Europe/Kyiv' },
      'idem-key-0001',
      400,
      'VALIDATION_ERROR',
    ],
  ])('%s → %i %s', async (_n, subject, body, key, status, code) => {
    const res = await post(subject, body, key);
    expect(res.status).toBe(status);
    expect(ErrorResponse.parse(await res.json()).code).toBe(code);
  });

  it('same key, different payload → 422/409 IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD', async () => {
    await post('user_d4', student, 'idem-key-d4');
    const res = await post('user_d4', { ...student, birth_year: 2014 }, 'idem-key-d4');
    expect(ErrorResponse.parse(await res.json()).code).toBe(
      'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD',
    );
  });
});

describe('POST /api/v1/contexts/self', () => {
  const self = (subject: string | null, body: unknown, key = 'self-key-0001') =>
    app.request(
      '/api/v1/contexts/self',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(subject ? { authorization: `Bearer ok.${subject}` } : {}),
          'idempotency-key': key,
        },
        body: JSON.stringify(body),
      },
      env,
    );
  const check = { literacy_check: { step_a: [true, true, true], step_b: [true, true, false] } };

  it('student after sign-up → 201 Self context, then 200 on return; GET /me shows it as last active', async () => {
    await post('user_e5', student, 'idem-key-e5');
    const res = await self('user_e5', check);
    expect(res.status).toBe(201);
    const ctx = LearningContext.parse(await res.json());
    expect(ctx).toMatchObject({ context_type: 'self', literacy_mode: 'independent_reader' });
    expect((await self('user_e5', check, 'self-key-0002')).status).toBe(200);
    const me = UserProfile.parse(
      await (
        await app.request('/api/v1/me', { headers: { authorization: 'Bearer ok.user_e5' } }, env)
      ).json(),
    );
    expect(me.last_active_context_id).toBe(ctx.context_id);
  });

  it('no session → 401; no profile → 404', async () => {
    expect((await self(null, check)).status).toBe(401);
    expect((await self('user_noprofile', check)).status).toBe(404);
  });
});

describe('recovery code (ERRATA E-10, ADR-0008)', () => {
  const issue = (subject: string | null, key = 'rc-issue-0001') =>
    app.request(
      '/api/v1/me/recovery-code',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(subject ? { authorization: `Bearer ok.${subject}` } : {}),
          'idempotency-key': key,
        },
        body: '{}',
      },
      env,
    );
  const redeem = (body: unknown) =>
    app.request(
      '/api/v1/recovery/redeem',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      env,
    );

  it('issue requires a session; student gets a code once; redeem is public and one-time', async () => {
    expect((await issue(null)).status).toBe(401);
    await post('user_rc1', student, 'idem-key-rc1');
    const res = await issue('user_rc1');
    expect(res.status).toBe(201);
    const { recovery_code } = (await res.json()) as { recovery_code: string };
    expect(recovery_code).toMatch(/^[0-9A-Z]{4}(-[0-9A-Z]{1,4}){6}$/);

    const ok = await redeem({
      username: 'kid_user_rc1',
      recovery_code,
      new_password: 'n3w-Pass-word',
    });
    expect(ok.status).toBe(200);
    const again = await redeem({
      username: 'kid_user_rc1',
      recovery_code,
      new_password: 'n3w-Pass-word',
    });
    expect(again.status).toBe(400);
    expect(ErrorResponse.parse(await again.json())).toMatchObject({
      code: 'VALIDATION_ERROR',
      details: { reason: 'recovery_rejected' },
    });
  });

  it('malformed body → 400; rate limit → 429 with Retry-After', async () => {
    expect((await redeem({ username: 'x' })).status).toBe(400);
    let last: Response | undefined;
    for (let i = 0; i < 6; i++) {
      last = await redeem({
        username: 'kid_rate_limited',
        recovery_code: '0000-0000-0000-0000-0000-0000-00',
        new_password: 'n3w-Pass-word',
      });
    }
    expect(last?.status).toBe(429);
    expect(last?.headers.get('retry-after')).toBe('900');
  });
});
