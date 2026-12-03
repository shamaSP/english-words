/**
 * HOME + LEARN через Hono і справжній PostgreSQL (PGlite, baseline + службове завантаження Stage 1):
 * GET progress → GET next-activity → POST learning-blocks → GET next-activity (той самий блок).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PGlite } from '@electric-sql/pglite';
import { generateRecoveryCode, hashRecoveryCode } from '@ew/auth';
import type { EnrichedItem, Taxonomy } from '@ew/content-tools/enrich';
import { seedStatements } from '@ew/content-tools/seed-stage1';
import { ErrorResponse, LearningContext } from '@ew/contracts';
import {
  ArcadeInputPackage,
  CreateLearningBlockResponse,
  ExposureResult,
  GameInputPackage,
  NextActivitySnapshot,
  ProgressView,
} from '@ew/contracts/learning';
import { createBaselineDb } from '@ew/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import type { Services } from '../src/services';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const rank = (f: string) => ['known', 'learning', 'new'].indexOf(f);
const env = { ASSETS: { fetch: () => new Response('asset') } };
let pg: PGlite;
let app: ReturnType<typeof createApp>;
beforeAll(async () => {
  pg = await createBaselineDb();
  const items = JSON.parse(
    readFileSync(join(root, 'content/enrichment/stage1/batch-001.enriched.json'), 'utf8'),
  ) as EnrichedItem[];
  const taxonomy = JSON.parse(
    readFileSync(join(root, 'content/taxonomy/categories.v1.json'), 'utf8'),
  ) as Taxonomy;
  for (const s of seedStatements(items, taxonomy, {
    publishedAt: '2026-11-11T00:00:00Z',
    reason: 'test',
    target: 'test',
  }))
    await pg.exec(s);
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

const call = (
  subject: string | null,
  path: string,
  init: { method?: string; body?: unknown; key?: string } = {},
) =>
  app.request(
    path,
    {
      method: init.method ?? 'GET',
      headers: {
        ...(subject ? { authorization: `Bearer ok.${subject}` } : {}),
        ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(init.key ? { 'idempotency-key': init.key } : {}),
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    },
    env,
  );

async function student(s: string) {
  await call(s, '/api/v1/me', {
    method: 'POST',
    key: `me-${s}`,
    body: { role: 'student', birth_year: 2015, profile_timezone: 'Europe/Kyiv' },
  });
  const res = await call(s, '/api/v1/contexts/self', {
    method: 'POST',
    key: `ctx-${s}`,
    body: { literacy_check: { step_a: [true, true, true], step_b: [true, true, true] } },
  });
  return LearningContext.parse(await res.json());
}

describe('learning routes', () => {
  it('progress → new block → same block on reopen', async () => {
    const ctx = await student('learn_http_1');
    const base = `/api/v1/contexts/${ctx.context_id}`;

    const p0 = await call('learn_http_1', `${base}/progress`);
    expect(p0.status).toBe(200);
    expect(ProgressView.parse(await p0.json())).toMatchObject({
      leaves: { green: 0 },
      daily_target: 10,
    });

    const n0 = NextActivitySnapshot.parse(
      await (await call('learn_http_1', `${base}/next-activity`)).json(),
    );
    expect(n0.activity_type).toBe('new_block');

    const created = await call('learn_http_1', `${base}/learning-blocks`, {
      method: 'POST',
      key: 'blk-http-1',
      body: { expected_state_version: n0.state_version },
    });
    expect(created.status).toBe(201);
    const block = CreateLearningBlockResponse.parse(await created.json());
    expect(block.items).toHaveLength(5);

    const n1 = NextActivitySnapshot.parse(
      await (await call('learn_http_1', `${base}/next-activity`)).json(),
    );
    expect(n1.active_block?.block_id).toBe(block.block_id);
    const p1 = ProgressView.parse(await (await call('learn_http_1', `${base}/progress`)).json());
    expect(p1.new_items_today).toBe(5);

    // Чернетка game-input (ADR-0009 §5, CONFLICTS N-26): ті самі 5 слів блоку + дистрактори.
    const gi = await call('learn_http_1', `${base}/game-input`);
    expect(gi.status).toBe(200);
    const pkg = GameInputPackage.parse(await gi.json());
    expect(pkg.block_id).toBe(block.block_id);
    expect(pkg.block_items.map((i) => i.learning_item_id)).toEqual(
      block.items.map((i) => i.learning_item_id),
    );
    expect(pkg.extra_items.length).toBeGreaterThan(0);

    // D-43: розділ «Ігри» — уся база; слова блоку вже введені (learning), решта — нові; порядок known → learning → new.
    const ai = await call('learn_http_1', `${base}/arcade-input?seed=launch-1`);
    expect(ai.status).toBe(200);
    const arcade = ArcadeInputPackage.parse(await ai.json());
    const fam = arcade.items.map((i) => i.familiarity);
    expect(fam.filter((f) => f === 'learning').length).toBe(5);
    expect(fam.filter((f) => f === 'new').length).toBeGreaterThan(0);
    expect([...fam].sort((a, b) => rank(a) - rank(b))).toEqual(fam);
    // Інший seed — інші нові слова (щоразу інші слова з бази); той самий — те саме.
    const again = ArcadeInputPackage.parse(
      await (await call('learn_http_1', `${base}/arcade-input?seed=launch-1`)).json(),
    );
    expect(again.items.map((i) => i.learning_item_id)).toEqual(
      arcade.items.map((i) => i.learning_item_id),
    );
    expect((await call('learn_http_1', `${base}/arcade-input`)).status).toBe(400);
    // D-56: сторінки того самого seed — наступні нові слова без повторів; за межами бази — порожньо.
    const page1 = ArcadeInputPackage.parse(
      await (await call('learn_http_1', `${base}/arcade-input?seed=launch-1&page=1`)).json(),
    );
    const firstIds = new Set(arcade.items.map((i) => i.learning_item_id));
    expect(page1.items.length).toBeGreaterThan(0);
    expect(page1.items.every((i) => i.familiarity === 'new')).toBe(true);
    expect(page1.items.some((i) => firstIds.has(i.learning_item_id))).toBe(false);
    const far = ArcadeInputPackage.parse(
      await (await call('learn_http_1', `${base}/arcade-input?seed=launch-1&page=9999`)).json(),
    );
    expect(far.items).toHaveLength(0);
    expect((await call('learn_http_1', `${base}/arcade-input?seed=launch-1&page=-1`)).status).toBe(
      400,
    );
    // Лише читання: прогрес не змінився.
    const p2 = ProgressView.parse(await (await call('learn_http_1', `${base}/progress`)).json());
    expect(p2.new_items_today).toBe(5);
  });

  it('POST without Idempotency-Key → 400; without session → 401; foreign context → 404', async () => {
    const ctx = await student('learn_http_2');
    const base = `/api/v1/contexts/${ctx.context_id}`;
    const noKey = await call('learn_http_2', `${base}/learning-blocks`, {
      method: 'POST',
      body: { expected_state_version: 1 },
    });
    expect(noKey.status).toBe(400);
    expect((await call(null, `${base}/progress`)).status).toBe(401);
    await student('learn_http_3');
    const foreign = await call('learn_http_3', `${base}/progress`);
    expect(foreign.status).toBe(404);
    expect(ErrorResponse.parse(await foreign.json()).code).toBe('RESOURCE_NOT_FOUND');
  });

  it('card exposure: qualified once, duplicate on a new key, 404 for a foreign student', async () => {
    const ctx = await student('learn_http_4');
    const base = `/api/v1/contexts/${ctx.context_id}`;
    const block = CreateLearningBlockResponse.parse(
      await (
        await call('learn_http_4', `${base}/learning-blocks`, {
          method: 'POST',
          key: 'blk-http-4',
          body: { expected_state_version: ctx.state_version },
        })
      ).json(),
    );
    const item = block.items[0]!;
    const body = {
      source: 'card',
      learning_item_id: item.learning_item_id,
      interaction_token: item.card_interaction_token,
      representation: ['text'],
      assets_loaded: true,
      visible_throughout: true,
    };
    const path = `/api/v1/learning-blocks/${block.block_id}/exposures`;
    const first = await call('learn_http_4', path, { method: 'POST', key: 'exp-http-1', body });
    expect(first.status).toBe(200);
    expect(ExposureResult.parse(await first.json())).toMatchObject({
      qualified: true,
      exposure_count: 1,
    });
    const again = await call('learn_http_4', path, { method: 'POST', key: 'exp-http-2', body });
    expect(ExposureResult.parse(await again.json())).toMatchObject({
      qualified: false,
      rejection_reason: 'duplicate_interaction',
    });
    expect((await call('learn_http_4', path, { method: 'POST', body })).status).toBe(400);
    await student('learn_http_5');
    const foreign = await call('learn_http_5', path, { method: 'POST', key: 'exp-http-3', body });
    expect(foreign.status).toBe(404);
  });
});
