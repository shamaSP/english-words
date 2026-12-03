import {
  FSRS6_BASELINE,
  applyWordEvent,
  initMemoryState,
  newWordProgress,
  reviewMemory,
} from '@ew/domain';
import { neon } from '@neondatabase/serverless';
import { answerPractice } from './answer-practice';
import { answerPracticeHttp } from './answer-practice-http';
import { type Fixture, createFixture } from './fixture';
import { neonDb } from './neon';
import { hyperdriveDb } from './pg-hyperdrive';
import { runScenarios } from './scenarios';

interface Env {
  DATABASE_URL: string;
  /** Випадковий токен на один запуск (генерується у workflow / локальному раннері). */
  SPIKE_TOKEN: string;
  /** Лише на edge-деплої (wrangler.edge.jsonc). */
  HYPERDRIVE?: Hyperdrive;
}

/**
 * Spike A Worker (лише синтетичні дані, гілка Neon `spike-a`).
 * Локально — workerd; на Cloudflare — тимчасово на час виміру CPU/затримки, видаляється одразу після.
 * Кожен запит вимагає Bearer-токен цього запуску.
 *  POST /run      — усі сценарії (коректність)
 *  POST /fixture  — створити синтетичну фікстуру
 *  POST /answer   — ОДНА формальна відповідь (тут міряємо CPU одного запиту)
 */
export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (!env.SPIKE_TOKEN || req.headers.get('authorization') !== `Bearer ${env.SPIKE_TOKEN}`) {
      return new Response('unauthorized', { status: 401 });
    }
    const url = new URL(req.url);
    if (req.method !== 'POST') return new Response('not found', { status: 404 });
    // ?db=neon (WebSocket Pool, за замовчуванням) | hyperdrive (pg через Hyperdrive) | http (Neon HTTP, 2 звернення).
    const variant = url.searchParams.get('db') ?? 'neon';
    // Контрольні заміри CPU без БД: порожній запит і лише доменні обчислення (перехід стану + FSRS).
    if (url.pathname === '/noop') return Response.json({ ok: true });
    if (url.pathname === '/domain') {
      const now = Date.now();
      const t = applyWordEvent(
        { ...newWordProgress(), state: 'green' },
        { type: 'PRACTICE_ANSWER', answer: { outcome: 'incorrect' }, at: now },
      );
      const m = reviewMemory(
        initMemoryState(now - 172_800_000, now - 86_400_001),
        t.ok && t.grade ? t.grade : 'again',
        now,
        FSRS6_BASELINE,
      );
      return Response.json({ state: t.ok ? t.next.state : null, due: m.dueAt });
    }
    const useHyperdrive = variant === 'hyperdrive';
    const http = variant === 'http' ? neon(env.DATABASE_URL) : null;
    if (useHyperdrive && !env.HYPERDRIVE)
      return new Response('hyperdrive binding missing', { status: 400 });
    const db = useHyperdrive
      ? hyperdriveDb(env.HYPERDRIVE!.connectionString)
      : neonDb(env.DATABASE_URL);
    try {
      switch (url.pathname) {
        case '/run': {
          const only = url.searchParams.get('only')?.split(',');
          const results = await runScenarios(
            db,
            url.searchParams.get('run') ?? crypto.randomUUID(),
            only,
          );
          return Response.json({ results });
        }
        case '/fixture':
          return Response.json(
            await createFixture(db, url.searchParams.get('run') ?? 'edge', Date.now()),
          );
        case '/answer': {
          const f = (await req.json()) as Fixture;
          const t0 = Date.now();
          const cmd = {
            ...f,
            questionToken: crypto.randomUUID(),
            expectedStateVersion: 1,
            answer: { outcome: 'incorrect' as const },
            now: Date.now(),
          };
          const result = http ? await answerPracticeHttp(http, cmd) : await answerPractice(db, cmd);
          return Response.json({ result, wallMs: Date.now() - t0 });
        }
        case '/rtt': {
          const samples: number[] = [];
          for (let i = 0; i < 5; i++) {
            const t0 = Date.now();
            if (http) await http.query('SELECT 1');
            else await db.query('SELECT 1');
            samples.push(Date.now() - t0);
          }
          return Response.json({ samples });
        }
        default:
          return new Response('not found', { status: 404 });
      }
    } finally {
      ctx.waitUntil(db.end());
    }
  },
} satisfies ExportedHandler<Env>;
