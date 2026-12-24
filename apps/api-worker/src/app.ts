import { ERRORS, type ErrorCode } from '@ew/contracts/errors';
import { type Context, Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import {
  checkTeacherWordList,
  getTeacherClassAnalytics,
  changeTeacherClassWords,
  createTeacherClass,
  getTeacherClassWords,
  joinClass,
  listContexts,
  listTeacherClasses,
  rotateClassJoinCredential,
  abortAssessment,
  answerAssessment,
  createLearningBlock,
  createProfile,
  ensureSelfContext,
  getCheckPlan,
  getContextProgress,
  getArcadeInput,
  getGameInput,
  getNextActivity,
  getMe,
  issueRecoveryCode,
  recordBlockRecall,
  recordExposure,
  redeemRecoveryCode,
  startAssessment,
  answerPracticeReview,
  answerTest,
  startPractice,
  startTest,
  uuidv7,
} from '@ew/application';
import { IdempotencyKey } from '@ew/contracts/common';
import { createMiddleware } from 'hono/factory';
import { defaultServices, type Env, type ServicesFactory } from './services';
import { describeError } from './error-log';
import { shouldServeShell } from './static-fallback';

export type { Env } from './services';

/** Ті самі заголовки безпеки, що й у статики (apps/student-web/public/_headers): `_headers` на Worker не діє. */
export const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
} as const;

export type AppEnv = { Bindings: Env; Variables: { requestId: string; subject: string } };

/** Єдиний формат помилки — ТЗ v1.2 §20.18 ({request_id, code, message_key, retryable, details?}). */
export function errorBody(requestId: string, code: ErrorCode, details?: Record<string, unknown>) {
  return {
    request_id: requestId,
    code,
    message_key: `error.${code.toLowerCase()}`,
    retryable: ERRORS[code].retryable,
    ...(details ? { details } : {}),
  };
}

function fail(c: Context<AppEnv>, code: ErrorCode, details?: Record<string, unknown>) {
  return c.json(
    errorBody(c.get('requestId'), code, details),
    ERRORS[code].status as ContentfulStatusCode,
  );
}

/**
 * `routes` реєструє додаткові операції до catch-all 404 (тести, майбутні модулі);
 * `services` — залежності з оточення (тести підставляють свої).
 */
export function createApp(
  routes?: (app: Hono<AppEnv>) => void,
  services: ServicesFactory = defaultServices,
) {
  const app = new Hono<AppEnv>();

  /** Arch v1.4 F.1 `auth: session`: лише перевірений subject провайдера; роль — з БД (§11.2). ТЗ §20.18: 401. */
  const session = createMiddleware<AppEnv>(async (c, next) => {
    const r = await services(c.env).authenticate(c.req.header('authorization'));
    if (!r.ok) {
      c.header('WWW-Authenticate', 'Bearer');
      return fail(c, 'UNAUTHENTICATED');
    }
    c.set('subject', r.subject);
    await next();
  });

  app.use('*', async (c, next) => {
    const requestId = c.req.header('cf-ray') ?? crypto.randomUUID();
    c.set('requestId', requestId);
    await next();
    c.header('X-Request-Id', requestId);
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) c.header(name, value);
    // API-відповіді персональні; кешуються лише статичні ассети (Arch v1.6 §1).
    // SPA-оболонка (ADR-0005) ставить свій `no-cache` — не перезаписуємо.
    if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store');
  });

  // Службова перевірка живості поза контрактом /api/v1 (не входить до Arch v1.4 F.1).
  app.get('/api/health', (c) => c.json({ status: 'ok', server_time: new Date().toISOString() }));

  // Операції /api/v1 (Arch v1.4 F.1) реєструються тут у міру реалізації.
  app.get('/api/v1/me', session, async (c) => {
    const r = await getMe({ sql: services(c.env).sql() }, c.get('subject'));
    return r.ok ? c.json(r.profile) : fail(c, r.code);
  });

  /** Write-команда (ТЗ §20.15, Arch F.2 IdempotentWrite): обов'язковий Idempotency-Key + JSON-тіло. */
  async function writeCommand(c: Context<AppEnv>) {
    const key = c.req.header('idempotency-key');
    if (!key || !IdempotencyKey.safeParse(key).success) {
      return { error: fail(c, 'VALIDATION_ERROR', { fields: ['Idempotency-Key'] }) } as const;
    }
    try {
      return { key, body: (await c.req.json()) as unknown } as const;
    } catch {
      return { error: fail(c, 'VALIDATION_ERROR', { fields: ['body'] }) } as const;
    }
  }

  // ERRATA E-09 / ADR-0007: створення продуктового профілю (CONFLICTS N-16).
  app.post('/api/v1/me', session, async (c) => {
    const w = await writeCommand(c);
    if ('error' in w) return w.error;
    const svc = services(c.env);
    const r = await createProfile(
      {
        sql: svc.sql(),
        now: Date.now,
        newId: () => uuidv7(),
        providerUsername: (s) => svc.providerUsername(s),
      },
      { authSubject: c.get('subject'), idempotencyKey: w.key, body: w.body },
    );
    return r.ok ? c.json(r.profile, r.status) : fail(c, r.code, r.details);
  });

  // Arch v1.4 F.1 ensureSelfContext; literacy placement ТЗ §7.6.1 (CONFLICTS N-18).
  app.post('/api/v1/contexts/self', session, async (c) => {
    const w = await writeCommand(c);
    if ('error' in w) return w.error;
    const r = await ensureSelfContext(
      { sql: services(c.env).sql(), now: Date.now, newId: () => uuidv7() },
      { authSubject: c.get('subject'), idempotencyKey: w.key, body: w.body },
    );
    return r.ok ? c.json(r.context, r.status) : fail(c, r.code, r.details);
  });

  // Arch v1.4 F.1 Progress / Learning: HOME і LEARN (ТЗ §8.2, §8.4, §20.8–§20.9).
  const learningDeps = (c: Context<AppEnv>) => ({
    sql: services(c.env).sql(),
    now: Date.now,
    newId: () => uuidv7(),
  });
  app.get('/api/v1/contexts/:id/progress', session, async (c) => {
    const r = await getContextProgress(learningDeps(c), {
      authSubject: c.get('subject'),
      contextId: c.req.param('id'),
    });
    return r.ok ? c.json(r.body, 200) : fail(c, r.code, r.details);
  });
  app.get('/api/v1/contexts/:id/next-activity', session, async (c) => {
    const r = await getNextActivity(learningDeps(c), {
      authSubject: c.get('subject'),
      contextId: c.req.param('id'),
    });
    return r.ok ? c.json(r.body, 200) : fail(c, r.code, r.details);
  });
  // ERRATA E-21 / D-41 / ADR-0015: план перевірки блоку (нові + вивчені слова, до 20). Лише читання.
  app.get('/api/v1/contexts/:id/check-plan', session, async (c) => {
    const r = await getCheckPlan(learningDeps(c), {
      authSubject: c.get('subject'),
      contextId: c.req.param('id'),
    });
    return r.ok ? c.json(r.body, 200) : fail(c, r.code, r.details);
  });
  // Чернетка поза Arch F.1 (CONFLICTS N-26): read-only слова для LEARN-ігор (ADR-0009 §5).
  app.get('/api/v1/contexts/:id/game-input', session, async (c) => {
    const r = await getGameInput(learningDeps(c), {
      authSubject: c.get('subject'),
      contextId: c.req.param('id'),
    });
    return r.ok ? c.json(r.body, 200) : fail(c, r.code, r.details);
  });
  // Чернетка поза Arch F.1 (D-43, N-44): read-only слова розділу «Ігри» — уся база, спершу відомі.
  app.get('/api/v1/contexts/:id/arcade-input', session, async (c) => {
    const r = await getArcadeInput(learningDeps(c), {
      authSubject: c.get('subject'),
      contextId: c.req.param('id'),
      seed: c.req.query('seed'),
      page: c.req.query('page'),
    });
    return r.ok ? c.json(r.body, 200) : fail(c, r.code, r.details);
  });
  app.post('/api/v1/contexts/:id/learning-blocks', session, async (c) => {
    const w = await writeCommand(c);
    if ('error' in w) return w.error;
    const r = await createLearningBlock(learningDeps(c), {
      authSubject: c.get('subject'),
      contextId: c.req.param('id'),
      idempotencyKey: w.key,
      body: w.body,
    });
    return r.ok ? c.json(r.body, r.status) : fail(c, r.code, r.details);
  });
  // Факт контакту з карткою знайомства (ТЗ §8.5, §9.2; ADR-0009 §3; INV-020, INV-022).
  app.post('/api/v1/learning-blocks/:id/exposures', session, async (c) => {
    const w = await writeCommand(c);
    if ('error' in w) return w.error;
    const r = await recordExposure(learningDeps(c), {
      authSubject: c.get('subject'),
      blockId: c.req.param('id'),
      idempotencyKey: w.key,
      body: w.body,
    });
    return r.ok ? c.json(r.body, r.status) : fail(c, r.code, r.details);
  });
  // «Які слова ти вчив?» після гри блоку: гру зараховано лише за повного вибору (D-52, ERRATA E-27).
  app.post('/api/v1/learning-blocks/:id/recall', session, async (c) => {
    const w = await writeCommand(c);
    if ('error' in w) return w.error;
    const r = await recordBlockRecall(learningDeps(c), {
      authSubject: c.get('subject'),
      blockId: c.req.param('id'),
      idempotencyKey: w.key,
      body: w.body,
    });
    return r.ok ? c.json(r.body, r.status) : fail(c, r.code, r.details);
  });

  // Вхідний контроль (ТЗ §10; Arch F.1 Assessment; ADR-0010).
  app.post('/api/v1/contexts/:id/assessment-sessions', session, async (c) => {
    const w = await writeCommand(c);
    if ('error' in w) return w.error;
    const r = await startAssessment(learningDeps(c), {
      authSubject: c.get('subject'),
      contextId: c.req.param('id'),
      idempotencyKey: w.key,
      body: w.body,
    });
    return r.ok ? c.json(r.body, r.status) : fail(c, r.code, r.details);
  });
  app.post('/api/v1/assessment-sessions/:id/answers', session, async (c) => {
    const w = await writeCommand(c);
    if ('error' in w) return w.error;
    const r = await answerAssessment(learningDeps(c), {
      authSubject: c.get('subject'),
      sessionId: c.req.param('id'),
      idempotencyKey: w.key,
      body: w.body,
    });
    return r.ok ? c.json(r.body, r.status) : fail(c, r.code, r.details);
  });
  app.post('/api/v1/assessment-sessions/:id/abort', session, async (c) => {
    const w = await writeCommand(c);
    if ('error' in w) return w.error;
    const r = await abortAssessment(learningDeps(c), {
      authSubject: c.get('subject'),
      sessionId: c.req.param('id'),
      idempotencyKey: w.key,
      body: w.body,
    });
    return r.ok ? c.json(r.body, r.status) : fail(c, r.code, r.details);
  });

  // TEST → GREEN → листок (ТЗ §9.4–9.8, §20.11; Arch F.1 Test; ADR-0011).
  app.post('/api/v1/contexts/:id/test-cycles', session, async (c) => {
    const w = await writeCommand(c);
    if ('error' in w) return w.error;
    const r = await startTest(learningDeps(c), {
      authSubject: c.get('subject'),
      contextId: c.req.param('id'),
      idempotencyKey: w.key,
      body: w.body,
    });
    return r.ok ? c.json(r.body, r.status) : fail(c, r.code, r.details);
  });
  app.post('/api/v1/test-cycles/:id/answers', session, async (c) => {
    const w = await writeCommand(c);
    if ('error' in w) return w.error;
    const r = await answerTest(learningDeps(c), {
      authSubject: c.get('subject'),
      cycleId: c.req.param('id'),
      idempotencyKey: w.key,
      body: w.body,
    });
    return r.ok ? c.json(r.body, r.status) : fail(c, r.code, r.details);
  });

  // PRACTICE: повторення вивчених слів (ТЗ §9.8–9.10, §20.12; Arch F.1 Practice; ADR-0012).
  app.post('/api/v1/contexts/:id/practice-reviews', session, async (c) => {
    const w = await writeCommand(c);
    if ('error' in w) return w.error;
    const r = await startPractice(learningDeps(c), {
      authSubject: c.get('subject'),
      contextId: c.req.param('id'),
      idempotencyKey: w.key,
      body: w.body,
    });
    return r.ok ? c.json(r.body, r.status) : fail(c, r.code, r.details);
  });
  app.post('/api/v1/practice-reviews/:id/answers', session, async (c) => {
    const w = await writeCommand(c);
    if ('error' in w) return w.error;
    const r = await answerPracticeReview(learningDeps(c), {
      authSubject: c.get('subject'),
      reviewId: c.req.param('id'),
      idempotencyKey: w.key,
      body: w.body,
    });
    return r.ok ? c.json(r.body, r.status) : fail(c, r.code, r.details);
  });

  // ERRATA E-10 / ADR-0008: recovery-код учня (ТЗ §3.1, INV-039).
  app.post('/api/v1/me/recovery-code', session, async (c) => {
    const w = await writeCommand(c);
    if ('error' in w) return w.error;
    const svc = services(c.env);
    const r = await issueRecoveryCode(
      { sql: svc.sql(), now: Date.now, newId: () => uuidv7(), codes: svc.recoveryCodes },
      {
        authSubject: c.get('subject'),
        idempotencyKey: w.key,
        body: w.body,
        requestId: c.get('requestId'),
      },
    );
    return r.ok ? c.json(r.body, r.status) : fail(c, r.code, r.details);
  });

  // Публічна операція (без сесії): rate limit у БД, fail closed; відповідь не розкриває існування username.
  app.post('/api/v1/recovery/redeem', async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return fail(c, 'VALIDATION_ERROR', { fields: ['body'] });
    }
    const svc = services(c.env);
    const r = await redeemRecoveryCode(
      {
        sql: svc.sql(),
        now: Date.now,
        newId: () => uuidv7(),
        codes: svc.recoveryCodes,
        setProviderPassword: (s, p) => svc.setProviderPassword(s, p),
      },
      { body, requestId: c.get('requestId') },
    );
    if (r.ok) return c.json(r.body);
    if (r.code === 'RATE_LIMITED')
      c.header('Retry-After', String(r.details?.retry_after_seconds ?? 900));
    return fail(c, r.code, r.details);
  });

  // Класи (ТЗ §4–5, Arch F.1 Context/Join/Teacher, ADR-0014).
  app.get('/api/v1/contexts', session, async (c) => {
    const r = await listContexts({ sql: services(c.env).sql() }, c.get('subject'));
    return r.ok ? c.json(r.body) : fail(c, r.code);
  });
  app.post('/api/v1/class-joins', session, async (c) => {
    const w = await writeCommand(c);
    if ('error' in w) return w.error;
    const r = await joinClass(learningDeps(c), {
      authSubject: c.get('subject'),
      idempotencyKey: w.key,
      body: w.body,
    });
    return r.ok ? c.json(r.body, r.status) : fail(c, r.code, r.details);
  });
  const teacherDeps = (c: Context<AppEnv>) => {
    const svc = services(c.env);
    return { ...learningDeps(c), joinKeys: () => svc.joinKeys() };
  };
  app.get('/api/v1/teacher/classes', session, async (c) => {
    const r = await listTeacherClasses(teacherDeps(c), c.get('subject'));
    return r.ok ? c.json(r.body) : fail(c, r.code);
  });
  // ERRATA E-38: викладач сам створює клас.
  app.post('/api/v1/classes', session, async (c) => {
    const w = await writeCommand(c);
    if ('error' in w) return w.error;
    const r = await createTeacherClass(teacherDeps(c), {
      authSubject: c.get('subject'),
      idempotencyKey: w.key,
      body: w.body,
    });
    return r.ok ? c.json(r.body, r.status) : fail(c, r.code, r.details);
  });
  app.post('/api/v1/classes/:id/join-credential/rotate', session, async (c) => {
    const w = await writeCommand(c);
    if ('error' in w) return w.error;
    const r = await rotateClassJoinCredential(teacherDeps(c), {
      authSubject: c.get('subject'),
      classId: c.req.param('id'),
      idempotencyKey: w.key,
      body: w.body,
    });
    return r.ok ? c.json(r.body, r.status) : fail(c, r.code, r.details);
  });
  app.get('/api/v1/teacher/classes/:id/analytics', session, async (c) => {
    const r = await getTeacherClassAnalytics(
      { sql: services(c.env).sql() },
      c.get('subject'),
      c.req.param('id'),
    );
    return r.ok ? c.json(r.body) : fail(c, r.code);
  });
  // ERRATA E-29: слова класу й звіряння списку викладача — лише читання, без Idempotency-Key.
  app.get('/api/v1/teacher/classes/:id/words', session, async (c) => {
    const r = await getTeacherClassWords(
      { sql: services(c.env).sql() },
      c.get('subject'),
      c.req.param('id'),
    );
    return r.ok ? c.json(r.body) : fail(c, r.code);
  });
  app.post('/api/v1/teacher/classes/:id/word-list-check', session, async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return fail(c, 'VALIDATION_ERROR', { fields: ['body'] });
    }
    const r = await checkTeacherWordList(
      { sql: services(c.env).sql() },
      c.get('subject'),
      c.req.param('id'),
      body,
    );
    return r.ok ? c.json(r.body) : fail(c, r.code, r.details);
  });

  // ERRATA E-33: зміна слів класу — команда з Idempotency-Key.
  app.post('/api/v1/teacher/classes/:id/word-changes', session, async (c) => {
    const w = await writeCommand(c);
    if ('error' in w) return w.error;
    const r = await changeTeacherClassWords(teacherDeps(c), {
      authSubject: c.get('subject'),
      classId: c.req.param('id'),
      idempotencyKey: w.key,
      body: w.body,
    });
    return r.ok ? c.json(r.body, r.status) : fail(c, r.code, r.details);
  });

  routes?.(app);

  // Arch v1.6 §1: невідомий /api/* — JSON 404, ніколи не SPA HTML.
  app.all('/api', (c) => fail(c, 'RESOURCE_NOT_FOUND'));
  app.all('/api/*', (c) => fail(c, 'RESOURCE_NOT_FOUND'));

  // ADR-0005: сюди доходить лише промах статики. Навігація на маршрут застосунку → index.html;
  // усе, що схоже на файл (медіа, старий JS-чанк), → 404 без підміни (v1.6 Spike C).
  app.all('*', async (c) => {
    const url = new URL(c.req.url);
    if (!shouldServeShell(c.req.method, url.pathname, c.req.raw.headers))
      return fail(c, 'RESOURCE_NOT_FOUND');
    const shell = await c.env.ASSETS.fetch(
      new Request(new URL('/', url), { method: c.req.method }),
    );
    const headers = new Headers(shell.headers);
    headers.set('Cache-Control', 'no-cache');
    return new Response(shell.body, { status: shell.status, headers });
  });

  // ТЗ v1.2 §20.24 «Incident safety»: невизначений збій → retryable помилка, успіх не показується.
  app.onError((err, c) => {
    // Без PII і сирих відповідей у логах (ТЗ v1.2 §20.24 Observability) — див. describeError.
    console.error(JSON.stringify({ request_id: c.get('requestId'), ...describeError(err) }));
    return fail(c, 'DEPENDENCY_UNAVAILABLE');
  });

  return app;
}
