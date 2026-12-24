import { readFileSync } from 'node:fs';
import { ErrorResponse, UserProfile } from '@ew/contracts';
import { describe, expect, it } from 'vitest';
import { generateRecoveryCode, hashRecoveryCode } from '@ew/auth';
import { createApp, SECURITY_HEADERS } from '../src/app';

const env = { ASSETS: { fetch: () => new Response('asset') } };

describe('api-worker routing (Arch v1.6 §1, ТЗ v1.2 §20.18)', () => {
  it('serves a health check outside the /api/v1 contract', async () => {
    const res = await createApp().request('/api/health', {}, env);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'ok' });
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
  });

  it('keeps the Worker security headers in step with the static ones (_headers)', () => {
    const file = readFileSync(
      new URL('../../student-web/public/_headers', import.meta.url),
      'utf8',
    );
    for (const [name, value] of Object.entries(SECURITY_HEADERS))
      expect(file).toContain(`${name}: ${value}`);
  });

  it.each(['/api/v1/does-not-exist', '/api/v1/contexts/x/nope', '/api/nope'])(
    'unknown %s → JSON 404 ErrorResponse',
    async (path) => {
      const res = await createApp().request(path, { headers: { 'cf-ray': 'ray-1' } }, env);
      expect(res.status).toBe(404);
      expect(res.headers.get('content-type')).toMatch(/application\/json/);
      expect(ErrorResponse.parse(await res.json())).toMatchObject({
        code: 'RESOURCE_NOT_FOUND',
        request_id: 'ray-1',
        retryable: false,
      });
    },
  );

  it('turns unexpected failures into a retryable catalogued error', async () => {
    const app = createApp((a) =>
      a.get('/api/boom', () => {
        throw new Error('boom');
      }),
    );
    const res = await app.request('/api/boom', {}, env);
    expect(res.status).toBe(503);
    expect(ErrorResponse.parse(await res.json())).toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
      retryable: true,
    });
  });
});

describe('static miss handling (ADR-0005, v1.6 Spike C)', () => {
  const requested: string[] = [];
  const shellEnv = {
    ASSETS: {
      fetch: (req: Request) => {
        requested.push(new URL(req.url).pathname);
        return new Response('<!doctype html><title>shell</title>', {
          headers: { 'content-type': 'text/html; charset=utf-8', etag: '"x"' },
        });
      },
    },
  };
  const NAV = { 'sec-fetch-mode': 'navigate', accept: 'text/html' };

  it('deep link navigation → SPA shell from ASSETS, no-cache', async () => {
    requested.length = 0;
    const res = await createApp().request('/learn/block/1', { headers: NAV }, shellEnv);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/text\/html/);
    expect(res.headers.get('cache-control')).toBe('no-cache');
    expect(requested).toEqual(['/']);
  });

  it('navigation without Sec-Fetch-Mode falls back to Accept: text/html', async () => {
    const res = await createApp().request('/learn', { headers: { accept: 'text/html' } }, shellEnv);
    expect(res.status).toBe(200);
  });

  it.each([
    ['/media/image/0123456789ab/missing.svg', { 'sec-fetch-mode': 'no-cors' }],
    ['/media/image/0123456789ab/missing.svg', NAV],
    ['/assets/app-old.js', { 'sec-fetch-mode': 'no-cors' }],
    ['/favicon.ico', NAV],
    ['/learn/block/1', { 'sec-fetch-mode': 'cors' }],
    ['/api', NAV],
  ])('miss %s → JSON 404, never HTML substitution', async (path, headers) => {
    requested.length = 0;
    const res = await createApp().request(path, { headers }, shellEnv);
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toMatch(/application\/json/);
    expect(ErrorResponse.parse(await res.json()).code).toBe('RESOURCE_NOT_FOUND');
    expect(requested).toEqual([]);
  });

  it('POST to an app route is not a navigation', async () => {
    const res = await createApp().request('/learn', { method: 'POST', headers: NAV }, shellEnv);
    expect(res.status).toBe(404);
  });
});

describe('GET /api/v1/me (Arch v1.4 F.1, §11.2; ТЗ §20.18)', () => {
  const PROFILE_ROW = {
    user_id: '019a5a3c-0000-7000-8000-000000000001',
    username: 'kid_one',
    display_name: 'Оля',
    birth_year: 2016,
    role: 'student',
    account_status: 'active',
    teacher_status: null,
    profile_timezone: 'Europe/Kyiv',
    email: null,
    email_verified_at: null,
    last_active_context_id: null,
    state_version: '1',
    deleted_at: null,
    anonymized_at: null,
  };
  const seen: { auth?: string; sqlParams?: unknown[] } = {};
  const services =
    (rows: unknown[] = [PROFILE_ROW]) =>
    () => ({
      authenticate: async (h: string | undefined) => {
        seen.auth = h;
        return h === 'Bearer good.token.x'
          ? ({ ok: true, subject: 'user_abc' } as const)
          : ({ ok: false, reason: 'bad_signature' } as const);
      },
      sql: () => ({
        query: async (_t: string, p?: unknown[]) => {
          seen.sqlParams = p;
          return rows as never[];
        },
      }),
      providerUsername: async () => 'kid_one',
      setProviderPassword: async () => 'ok' as const,
      recoveryCodes: { generate: generateRecoveryCode, hash: hashRecoveryCode },
      joinKeys: () => ({ current: null, byVersion: () => null }),
    });
  const get = (headers: Record<string, string>, rows?: unknown[]) =>
    createApp(undefined, services(rows)).request('/api/v1/me', { headers }, env);

  it('valid session → 200 UserProfile looked up by provider subject', async () => {
    const res = await get({ authorization: 'Bearer good.token.x' });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await res.json();
    expect(UserProfile.parse(body)).toMatchObject({
      username: 'kid_one',
      role: 'student',
      state_version: 1,
    });
    expect(seen.sqlParams).toEqual(['user_abc']);
  });

  it.each([[{}], [{ authorization: 'Bearer forged.token.x' }]])(
    'no/invalid session → 401 UNAUTHENTICATED',
    async (headers) => {
      seen.sqlParams = undefined;
      const res = await get(headers);
      expect(res.status).toBe(401);
      expect(res.headers.get('www-authenticate')).toBe('Bearer');
      expect(ErrorResponse.parse(await res.json()).code).toBe('UNAUTHENTICATED');
      expect(seen.sqlParams).toBeUndefined();
    },
  );

  it('no product profile yet → 404 (CONFLICTS N-16)', async () => {
    const res = await get({ authorization: 'Bearer good.token.x' }, []);
    expect(res.status).toBe(404);
    expect(ErrorResponse.parse(await res.json()).code).toBe('RESOURCE_NOT_FOUND');
  });

  it('suspended → 403 FORBIDDEN', async () => {
    const res = await get({ authorization: 'Bearer good.token.x' }, [
      { ...PROFILE_ROW, account_status: 'suspended' },
    ]);
    expect(res.status).toBe(403);
  });

  it('missing configuration fails closed → 503 DEPENDENCY_UNAVAILABLE, not 200/401', async () => {
    const res = await createApp().request(
      '/api/v1/me',
      { headers: { authorization: 'Bearer good.token.x' } },
      env,
    );
    expect(res.status).toBe(503);
    expect(ErrorResponse.parse(await res.json()).code).toBe('DEPENDENCY_UNAVAILABLE');
  });
});

// ERRATA E-29: звіряння списку — POST без Idempotency-Key (нічого не записує); доступ — лише викладач класу.
describe('POST /api/v1/teacher/classes/{id}/word-list-check (E-29)', () => {
  const STUDENT = {
    user_id: '019a5a3c-0000-7000-8000-000000000002',
    username: 'student_one',
    display_name: null,
    birth_year: 2005,
    role: 'student',
    account_status: 'active',
    teacher_status: null,
    profile_timezone: 'Europe/Kyiv',
    email: null,
    email_verified_at: null,
    last_active_context_id: null,
    state_version: '1',
    deleted_at: null,
    anonymized_at: null,
  };
  const app = createApp(undefined, () => ({
    authenticate: async (h: string | undefined) =>
      h === 'Bearer good.token.x'
        ? ({ ok: true, subject: 'user_s' } as const)
        : ({ ok: false, reason: 'bad_signature' } as const),
    sql: () => ({ query: async () => [STUDENT] as never[] }),
    providerUsername: async () => 'student_one',
    setProviderPassword: async () => 'ok' as const,
    recoveryCodes: { generate: generateRecoveryCode, hash: hashRecoveryCode },
    joinKeys: () => ({ current: null, byVersion: () => null }),
  }));
  const post = (body: string, auth = 'Bearer good.token.x') =>
    app.request(
      '/api/v1/teacher/classes/019a5a3c-0000-7000-8000-0000000000aa/word-list-check',
      {
        method: 'POST',
        headers: { authorization: auth, 'content-type': 'application/json' },
        body,
      },
      env,
    );

  it('needs a session', async () => {
    expect((await post('{"text":"cat"}', 'Bearer bad')).status).toBe(401);
  });
  it('a body that is not JSON → 400 VALIDATION_ERROR', async () => {
    const res = await post('cat');
    expect(res.status).toBe(400);
    expect(ErrorResponse.parse(await res.json()).code).toBe('VALIDATION_ERROR');
  });
  it('word-changes (E-33) is a command: Idempotency-Key required, a student is refused', async () => {
    const send = (headers: Record<string, string>) =>
      app.request(
        '/api/v1/teacher/classes/019a5a3c-0000-7000-8000-0000000000aa/word-changes',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...headers },
          body: '{"add":["019a5a3c-0000-7000-8000-0000000000ab"]}',
        },
        env,
      );
    const auth = { authorization: 'Bearer good.token.x' };
    expect((await send({})).status).toBe(401);
    expect((await send(auth)).status).toBe(400);
    expect((await send({ ...auth, 'idempotency-key': 'words-change-0001' })).status).toBe(403);
  });
  it('POST /classes (E-38) is a command: Idempotency-Key required, a student is refused', async () => {
    const send = (headers: Record<string, string>) =>
      app.request(
        '/api/v1/classes',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...headers },
          body: '{"name":"A"}',
        },
        env,
      );
    const auth = { authorization: 'Bearer good.token.x' };
    expect((await send({})).status).toBe(401);
    expect((await send(auth)).status).toBe(400);
    expect((await send({ ...auth, 'idempotency-key': 'create-class-0001' })).status).toBe(403);
  });
  it('no Idempotency-Key needed; a student is refused with 403', async () => {
    const res = await post('{"text":"cat"}');
    expect(res.status).toBe(403);
    expect(ErrorResponse.parse(await res.json()).code).toBe('FORBIDDEN');
  });
});
