/**
 * HOME + LEARN на PGlite з тим самим службовим завантаженням Stage 1, що й у тестовій гілці Neon.
 * ТЗ §8.2 (блок з 5), §8.4 (денна ціль 10 = 5 + 5, шлюз +5), §20.8 (next activity), TV-13 (блок незмінний).
 * Лише синтетичні акаунти.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PGlite } from '@electric-sql/pglite';
import type { EnrichedItem, Taxonomy } from '@ew/content-tools/enrich';
import {
  mediaSeedStatements,
  type ManifestAsset,
  type MediaLink,
} from '@ew/content-tools/media-seed';
import { seedStatements } from '@ew/content-tools/seed-stage1';
import {
  CreateLearningBlockResponse,
  GameInputPackage,
  NO_MEDIA,
  NextActivitySnapshot,
  ProgressView,
} from '@ew/contracts/learning';
import { createBaselineDb } from '@ew/db';
import type { SqlClient } from '@ew/db/sql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createLearningBlock,
  createProfile,
  ensureSelfContext,
  getContextProgress,
  getGameInput,
  getNextActivity,
  uuidv7,
} from '../src';
import { isEnglishWord } from '../src/learning/lexicon';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const T0 = Date.UTC(2026, 10, 11, 18); // 20:00 у Києві
const now = T0;
let pg: PGlite;
let sql: SqlClient;
beforeAll(async () => {
  pg = await createBaselineDb();
  sql = { query: async (text, params) => (await pg.query(text, params)).rows as never[] };
  const items = JSON.parse(
    readFileSync(join(root, 'content/enrichment/stage1/batch-001.enriched.json'), 'utf8'),
  ) as EnrichedItem[];
  const taxonomy = JSON.parse(
    readFileSync(join(root, 'content/taxonomy/categories.v1.json'), 'utf8'),
  ) as Taxonomy;
  for (const s of seedStatements(items, taxonomy, {
    publishedAt: new Date(T0).toISOString(),
    reason: 'test',
    target: 'test',
  }))
    await pg.exec(s);
});
afterAll(() => pg.close());

const deps = {
  get sql() {
    return sql;
  },
  now: () => now,
  newId: () => uuidv7(now),
};

let seq = 0;
async function student(literacy: 'independent' | 'pre_reader' = 'independent') {
  const s = `learn_user_${++seq}`;
  const p = await createProfile(
    { ...deps, providerUsername: async () => `learn_${seq}` },
    {
      authSubject: s,
      idempotencyKey: `p-${seq}`,
      body: { role: 'student', birth_year: 2015, profile_timezone: 'Europe/Kyiv' },
    },
  );
  if (!p.ok) throw new Error(p.code);
  const c = await ensureSelfContext(deps, {
    authSubject: s,
    idempotencyKey: `c-${seq}`,
    body: {
      literacy_check:
        literacy === 'independent'
          ? { step_a: [true, true, true], step_b: [true, true, true] }
          : { step_a: [false, false, false] },
    },
  });
  if (!c.ok) throw new Error(c.code);
  return { subject: s, contextId: c.context.context_id, version: c.context.state_version };
}

describe('getContextProgress', () => {
  it('new student: no leaves, nothing introduced today, target 10', async () => {
    const u = await student();
    const r = await getContextProgress(deps, { authSubject: u.subject, contextId: u.contextId });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(ProgressView.parse(r.body)).toMatchObject({
      daily_target: 10,
      new_items_today: 0,
      leaves: { green: 0, yellow: 0 },
      learning_day: '2026-11-11',
    });
  });

  it("someone else's context is 404, not 403 (no existence leak)", async () => {
    const a = await student();
    const b = await student();
    const r = await getContextProgress(deps, { authSubject: b.subject, contextId: a.contextId });
    expect(r).toEqual({ ok: false, code: 'RESOURCE_NOT_FOUND' });
  });
});

describe('LEARN: next activity → block of 5 real words', () => {
  it('new student is offered a new block of 5; creating it introduces 5 published Stage 1 words', async () => {
    const u = await student();
    const na = await getNextActivity(deps, { authSubject: u.subject, contextId: u.contextId });
    expect(na.ok && NextActivitySnapshot.parse(na.body)).toMatchObject({
      activity_type: 'new_block',
      payload: { size: 5 },
      active_block: null,
    });

    const r = await createLearningBlock(deps, {
      authSubject: u.subject,
      contextId: u.contextId,
      idempotencyKey: 'blk-1',
      body: { expected_state_version: u.version },
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const body = CreateLearningBlockResponse.parse(r.body);
    expect(body.items).toHaveLength(5);
    expect(body.state_version).toBe(u.version + 1);
    expect(body.items.map((i) => i.position)).toEqual([1, 2, 3, 4, 5]);
    for (const i of body.items) {
      expect(i.english_form).not.toBe('');
      expect(i.ukrainian_meaning).not.toBe('');
    }

    // Стани слів: NEW → LEARNING; події блоку й введення (Arch App G).
    const st = await pg.query<{ current_state: string }>(
      `SELECT current_state FROM student_word_states WHERE context_id = $1`,
      [u.contextId],
    );
    expect(st.rows.map((x) => x.current_state)).toEqual(Array(5).fill('learning'));
    const ev = await pg.query<{ event_type: string; n: number }>(
      `SELECT event_type, count(*)::int AS n FROM domain_events WHERE context_id = $1
        AND event_type LIKE 'LEARNING_%' GROUP BY event_type ORDER BY event_type`,
      [u.contextId],
    );
    expect(ev.rows).toEqual([
      { event_type: 'LEARNING_BLOCK_CREATED', n: 1 },
      { event_type: 'LEARNING_ITEM_INTRODUCED', n: 5 },
    ]);

    // HOME бачить 5 введених сьогодні; листків ще немає (листок — лише після TEST, ТЗ §9.8).
    const p = await getContextProgress(deps, { authSubject: u.subject, contextId: u.contextId });
    expect(p.ok && p.body).toMatchObject({
      new_items_today: 5,
      leaves: { green: 0, yellow: 0 },
      word_counts: { learning: 5 },
    });

    // Повторне відкриття LEARN: той самий блок, без нового (TV-13).
    const again = await getNextActivity(deps, { authSubject: u.subject, contextId: u.contextId });
    expect(again.ok && again.body.active_block?.block_id).toBe(body.block_id);
    expect(again.ok && again.body.active_block?.items.map((i) => i.english_form)).toEqual(
      body.items.map((i) => i.english_form),
    );
  });

  it('same Idempotency-Key replays the same block; different payload is rejected', async () => {
    const u = await student();
    const first = await createLearningBlock(deps, {
      authSubject: u.subject,
      contextId: u.contextId,
      idempotencyKey: 'blk-replay',
      body: { expected_state_version: u.version },
    });
    const replay = await createLearningBlock(deps, {
      authSubject: u.subject,
      contextId: u.contextId,
      idempotencyKey: 'blk-replay',
      body: { expected_state_version: u.version },
    });
    expect(replay).toMatchObject({ ok: true, replayed: true });
    expect(replay.ok && first.ok && replay.body.block_id).toBe(first.ok && first.body.block_id);
    const other = await createLearningBlock(deps, {
      authSubject: u.subject,
      contextId: u.contextId,
      idempotencyKey: 'blk-replay',
      body: { expected_state_version: u.version + 1 },
    });
    expect(other).toMatchObject({
      ok: false,
      code: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD',
    });
  });

  it('stale expected_state_version → 409 with the current version', async () => {
    const u = await student();
    const r = await createLearningBlock(deps, {
      authSubject: u.subject,
      contextId: u.contextId,
      idempotencyKey: 'blk-stale',
      body: { expected_state_version: u.version + 7 },
    });
    expect(r).toEqual({
      ok: false,
      code: 'STATE_VERSION_CONFLICT',
      details: { current_state_version: u.version },
    });
  });

  it('two concurrent creates: exactly one block', async () => {
    const u = await student();
    const [a, b] = await Promise.all(
      ['blk-c1', 'blk-c2'].map((k) =>
        createLearningBlock(deps, {
          authSubject: u.subject,
          contextId: u.contextId,
          idempotencyKey: k,
          body: { expected_state_version: u.version },
        }),
      ),
    );
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    const n = await pg.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM learning_blocks WHERE context_id = $1`,
      [u.contextId],
    );
    expect(n.rows[0].n).toBe(1);
  });

  it('with an active block a second block is not allowed (resume instead)', async () => {
    const u = await student();
    const r1 = await createLearningBlock(deps, {
      authSubject: u.subject,
      contextId: u.contextId,
      idempotencyKey: 'blk-a',
      body: { expected_state_version: u.version },
    });
    if (!r1.ok) throw new Error(r1.code);
    const r2 = await createLearningBlock(deps, {
      authSubject: u.subject,
      contextId: u.contextId,
      idempotencyKey: 'blk-b',
      body: { expected_state_version: r1.body.state_version },
    });
    expect(r2).toMatchObject({ ok: false, code: 'STATE_TRANSITION_NOT_ALLOWED' });
  });

  it('pre_reader needs audio; no published audio yet → honest "not eligible", nothing written', async () => {
    const u = await student('pre_reader');
    const r = await createLearningBlock(deps, {
      authSubject: u.subject,
      contextId: u.contextId,
      idempotencyKey: 'blk-pre',
      body: { expected_state_version: u.version },
    });
    expect(r).toMatchObject({
      ok: false,
      code: 'ITEM_NOT_ELIGIBLE',
      details: { reason: 'insufficient_candidates' },
    });
    const n = await pg.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM learning_blocks WHERE context_id = $1`,
      [u.contextId],
    );
    expect(n.rows[0].n).toBe(0);
  });
});

describe('game input (ADR-0009 §5, draft game-input-v1, CONFLICTS N-26)', () => {
  it('no block → only extras; block → its 5 items; after the block → new_today; from earlier days → known', async () => {
    const u = await student();
    const req = { authSubject: u.subject, contextId: u.contextId };
    const g0 = await getGameInput(deps, req);
    expect(g0.ok).toBe(true);
    if (!g0.ok) return;
    const p0 = GameInputPackage.parse(g0.body);
    expect(p0).toMatchObject({
      block_id: null,
      block_items: [],
      new_today_items: [],
      known_items: [],
    });
    expect(p0.extra_items).toHaveLength(40);
    expect(p0.filler_items).toEqual([]); // E-35: лише клас із коротким списком
    // Без зв'язків медіа канали IMAGE / AUDIO недоступні (ТЗ §6.6).
    expect(p0.extra_items[0]?.media).toEqual(NO_MEDIA);
    // Детермінований порядок: повторний запит — той самий пакет.
    const g0b = await getGameInput(deps, req);
    expect(g0b.ok && g0b.body).toEqual(p0);
    for (const i of p0.extra_items) {
      expect(i.sense_id).not.toBeNull();
      expect(i.accepted_answers.some((a) => a.lang === 'en')).toBe(true);
      // GAME-03 §3: сервер віддає лише пастки-не-слова, з тією самою довжиною й крайніми літерами.
      for (const t of i.lane_runner_typos) {
        expect(isEnglishWord(t)).toBe(false);
        expect(t).toHaveLength(i.english_form.length);
        expect(t[0]).toBe(i.english_form[0]);
        expect(t.at(-1)).toBe(i.english_form.at(-1));
      }
    }
    expect(p0.extra_items.some((i) => i.lane_runner_typos.length > 0)).toBe(true);

    const r = await createLearningBlock(deps, {
      ...req,
      idempotencyKey: 'gi-blk',
      body: { expected_state_version: u.version },
    });
    if (!r.ok) throw new Error(r.code);
    const g1 = await getGameInput(deps, req);
    if (!g1.ok) throw new Error(g1.code);
    const ids = r.body.items.map((i) => i.learning_item_id);
    expect(g1.body.block_id).toBe(r.body.block_id);
    expect(g1.body.block_items.map((i) => i.learning_item_id)).toEqual(ids);
    expect(g1.body.block_items.map((i) => i.content_version_id)).toEqual(
      r.body.items.map((i) => i.content_version_id),
    );
    expect(g1.body.known_items).toEqual([]);
    expect(g1.body.new_today_items).toEqual([]);
    expect(g1.body.extra_items.some((i) => ids.includes(i.learning_item_id))).toBe(false);

    await pg.query(`UPDATE learning_blocks SET state = 'completed' WHERE block_id = $1`, [
      r.body.block_id,
    ]);
    const g2 = await getGameInput(deps, req);
    if (!g2.ok) throw new Error(g2.code);
    expect(g2.body.block_id).toBeNull();
    // Введені сьогодні, але вже поза активним блоком → new_today (GAME-03 §2.1 B), не known.
    expect(g2.body.new_today_items.map((i) => i.learning_item_id).sort()).toEqual([...ids].sort());
    expect(g2.body.known_items).toEqual([]);

    // Ті самі слова, введені вчора → known (GAME-03 §2.1 A).
    await pg.query(
      `UPDATE student_word_states SET introduced_at = introduced_at - interval '2 days' WHERE context_id = $1`,
      [u.contextId],
    );
    const g3 = await getGameInput(deps, req);
    if (!g3.ok) throw new Error(g3.code);
    expect(g3.body.new_today_items).toEqual([]);
    expect(g3.body.known_items.map((i) => i.learning_item_id).sort()).toEqual([...ids].sort());
  });

  it("someone else's context is 404", async () => {
    const a = await student();
    const b = await student();
    expect(await getGameInput(deps, { authSubject: b.subject, contextId: a.contextId })).toEqual({
      ok: false,
      code: 'RESOURCE_NOT_FOUND',
    });
  });
});

describe('media of the block (ТЗ §6.5; content-tools media-seed)', () => {
  it('after approved media is linked, block items carry pictogram and audio URLs and pre_reader becomes eligible', async () => {
    const read = <T>(p: string) => JSON.parse(readFileSync(join(root, p), 'utf8')) as T;
    const { statements } = mediaSeedStatements(
      read<EnrichedItem[]>('content/enrichment/stage1/batch-001.enriched.json'),
      read<{ items: MediaLink[] }>('content/enrichment/stage1/batch-001.media.json').items,
      read<{ assets: ManifestAsset[] }>('content/enrichment/stage1/batch-001.assets.json').assets,
      { at: new Date(T0).toISOString(), reason: 'test', target: 'test' },
    );
    await pg.exec(`BEGIN;\n${statements.join(';\n')};\nCOMMIT;`);

    const u = await student('pre_reader');
    const r = await createLearningBlock(deps, {
      authSubject: u.subject,
      contextId: u.contextId,
      idempotencyKey: 'blk-media',
      body: { expected_state_version: u.version },
    });
    if (!r.ok) throw new Error(r.code);
    const body = CreateLearningBlockResponse.parse(r.body);
    expect(body.items).toHaveLength(5);
    for (const it of body.items) {
      expect(it.media.image_url).toMatch(/^\/media\/pictograms\/[0-9a-f]{16}\.svg$/);
      expect(it.media.audio_en_url).toMatch(/^\/media\/audio\/en-GB\/[0-9a-f]{16}\.mp3$/);
      expect(it.media.audio_uk_url).toMatch(/^\/media\/audio\/uk-UA\/[0-9a-f]{16}\.mp3$/);
    }
    const na = await getNextActivity(deps, { authSubject: u.subject, contextId: u.contextId });
    if (!na.ok) throw new Error(na.code);
    const next = NextActivitySnapshot.parse(na.body);
    expect(next.active_block?.items[0]?.media.image_url).toBe(body.items[0]!.media.image_url);
    // Ігри отримують те саме медіа в пакеті game-input (ТЗ §6.5): піктограма й озвучка цілей і дистракторів.
    const gi = await getGameInput(deps, { authSubject: u.subject, contextId: u.contextId });
    if (!gi.ok) throw new Error(gi.code);
    const pkg = GameInputPackage.parse(gi.body);
    expect(pkg.block_items.map((i) => i.media)).toEqual(body.items.map((i) => i.media));
    expect(pkg.extra_items.length).toBeGreaterThan(0);
    for (const it of pkg.extra_items)
      expect(it.media.image_url).toMatch(/^\/media\/pictograms\/[0-9a-f]{16}\.svg$/);
  });
});
