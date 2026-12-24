/**
 * Ігрові факти `game-evidence-v1` → qualified exposure (ADR-0009 §1–§2; ТЗ §8.5, §9.3, §20.26; INV-020, INV-022)
 * і перехід learning → ready_for_test. З 26.11 (D-41, ADR-0015, READINESS_V2) слово готове до перевірки після першого
 * qualified показу в грі блоку (одна гра); з 02.12 (D-52, E-27) — лише коли гру зараховано: після гри вибрано всі
 * слова блоку (`recordBlockRecall`). PGlite + Stage 1. Лише синтетичні акаунти.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PGlite } from '@electric-sql/pglite';
import type { EnrichedItem, Taxonomy } from '@ew/content-tools/enrich';
import { seedStatements } from '@ew/content-tools/seed-stage1';
import { ExposureResult, type GameExposureFact } from '@ew/contracts/learning';
import { createBaselineDb } from '@ew/db';
import type { SqlClient } from '@ew/db/sql';
import {
  CatchAttempt,
  type CatchAttempt as CatchAttemptT,
  type CatchControl,
  CatchEvidenceCollector,
  type GameContentItem,
  gameInteractionToken,
} from '@ew/learn-runtime';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  cardInteractionToken,
  createLearningBlock,
  createProfile,
  ensureSelfContext,
  getNextActivity,
  recordBlockRecall,
  recordExposure,
  uuidv7,
} from '../src';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const T0 = Date.UTC(2026, 10, 12, 15);
let clock = T0;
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
  now: () => clock,
  newId: () => uuidv7(clock),
};

let seq = 0;
async function student() {
  const s = `game_user_${++seq}`;
  const p = await createProfile(
    { ...deps, providerUsername: async () => `game_${seq}` },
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
    body: { literacy_check: { step_a: [true, true, true], step_b: [true, true, true] } },
  });
  if (!c.ok) throw new Error(c.code);
  const b = await createLearningBlock(deps, {
    authSubject: s,
    contextId: c.context.context_id,
    idempotencyKey: `b-${seq}`,
    body: { expected_state_version: c.context.state_version },
  });
  if (!b.ok) throw new Error(b.code);
  return { subject: s, contextId: c.context.context_id, block: b.body };
}
type Student = Awaited<ReturnType<typeof student>>;

let key = 0;
function fact(
  u: Student,
  itemIndex: number,
  over: Partial<GameExposureFact> & { attempt?: string } = {},
): GameExposureFact {
  const it = u.block.items[itemIndex]!;
  const attempt = over.attempt_id ?? '00000000-0000-4000-8000-000000000001';
  const game = over.game_id ?? 'GAME-01';
  const index = over.source_index ?? itemIndex;
  return {
    source: 'game',
    game_evidence_version: 'game-evidence-v1',
    game_id: game,
    game_spec_version: '1.5',
    shared_contract_version: '1.0',
    attempt_id: attempt,
    learn_game_session_id: '00000000-0000-4000-8000-0000000000aa',
    source_index: index,
    source_event: 'round_success',
    learning_item_id: it.learning_item_id,
    sense_id: it.learning_item_id,
    content_version: it.content_version_id,
    interaction_token: gameInteractionToken({
      blockId: u.block.block_id,
      gameId: game,
      attemptId: attempt,
      sourceIndex: index,
      learningItemId: it.learning_item_id,
    }),
    led: 'ua',
    representation: ['text', 'pictogram', 'audio'],
    occurred_at_active_ms: 1000,
    active_game_time_ms: 1000,
    visible_throughout: true,
    assets_loaded: true,
    completion: 'completed',
    ...over,
  };
}

async function send(u: Student, body: unknown) {
  clock += 1000; // реальні факти розділені часом; заморожений годинник зробив би всі «одночасними»
  return recordExposure(deps, {
    authSubject: u.subject,
    blockId: u.block.block_id,
    idempotencyKey: `g-${++key}`,
    body,
  });
}
async function ok(u: Student, body: unknown) {
  const r = await send(u, body);
  if (!r.ok) throw new Error(r.code);
  return ExposureResult.parse(r.body);
}

describe('recordExposure (game-evidence-v1)', () => {
  it('Catch ROUND_SUCCESS → qualified game exposure, лічильники game + ua_led, подія EXPOSURE_RECORDED; слово ще не готове — гра не зарахована до вибору слів (D-52)', async () => {
    const u = await student();
    const r = await ok(u, fact(u, 0));
    expect(r).toMatchObject({ qualified: true, exposure_count: 1, ready_for_test: false });
    const [s] = await pg
      .query<{ exposure_by_mode: Record<string, number> }>(
        `SELECT exposure_by_mode FROM student_word_states WHERE context_id = $1 AND learning_item_id = $2`,
        [u.contextId, u.block.items[0]!.learning_item_id],
      )
      .then((q) => q.rows);
    expect(s!.exposure_by_mode).toMatchObject({ game: 1, ua_led: 1 });
    const ev = await pg.query<{ payload: { source_type: string; game_id: string } }>(
      `SELECT payload FROM domain_events WHERE event_type = 'EXPOSURE_RECORDED' AND context_id = $1`,
      [u.contextId],
    );
    expect(ev.rows[0]!.payload).toMatchObject({ source_type: 'game', game_id: 'GAME-01' });
  });

  it('E-35: вчиться лише 1 слово блоку — перший показ у грі зараховано й одразу після картки, другий — за §8.5; гру зараховано', async () => {
    const u = await student();
    const [own, ...known] = u.block.items;
    await pg.query(
      `UPDATE student_word_states SET current_state = 'green' WHERE context_id = $1 AND learning_item_id = ANY($2)`,
      [u.contextId, known.map((i) => i.learning_item_id)],
    );
    const card = await recordExposure(deps, {
      authSubject: u.subject,
      blockId: u.block.block_id,
      idempotencyKey: `card-short-${seq}`,
      body: {
        source: 'card',
        learning_item_id: own!.learning_item_id,
        interaction_token: await cardInteractionToken(u.block.block_id, own!.learning_item_id),
        representation: ['text'],
        assets_loaded: true,
        visible_throughout: true,
      },
    });
    expect(card).toMatchObject({ ok: true, body: { qualified: true } });
    expect(await ok(u, fact(u, 0, { source_index: 1 }))).toMatchObject({ qualified: true });
    expect(await ok(u, fact(u, 0, { source_index: 2 }))).toMatchObject({
      qualified: false,
      rejection_reason: 'too_soon',
    });
    const r = await recordBlockRecall(deps, {
      authSubject: u.subject,
      blockId: u.block.block_id,
      idempotencyKey: `recall-short-${seq}`,
      body: {
        game_id: 'GAME-01',
        selected_learning_item_ids: u.block.items.map((i) => i.learning_item_id),
      },
    });
    expect(r).toMatchObject({ ok: true, body: { passed: true } });
    const st = await pg.query(
      'SELECT current_state FROM student_word_states WHERE context_id = $1 AND learning_item_id = $2',
      [u.contextId, own!.learning_item_id],
    );
    expect(st.rows).toEqual([{ current_state: 'ready_for_test' }]);
  });

  it('ТЗ §8.5 інтервал: гра одразу після картки того самого слова — too_soon; після 2 інших item або 20 с — зараховано', async () => {
    const u = await student();
    const card = async (i: number) => {
      const it = u.block.items[i]!;
      const r = await recordExposure(deps, {
        authSubject: u.subject,
        blockId: u.block.block_id,
        idempotencyKey: `card-${seq}-${i}`,
        body: {
          source: 'card',
          learning_item_id: it.learning_item_id,
          interaction_token: await cardInteractionToken(u.block.block_id, it.learning_item_id),
          representation: ['text', 'pictogram', 'audio'],
          assets_loaded: true,
          visible_throughout: true,
        },
      });
      expect(r).toMatchObject({ ok: true, body: { qualified: true } });
    };
    await card(0);
    expect(await ok(u, fact(u, 0, { source_index: 10 }))).toMatchObject({
      qualified: false,
      rejection_reason: 'too_soon',
    });
    await card(1);
    await card(2);
    expect(await ok(u, fact(u, 0, { source_index: 11 }))).toMatchObject({
      qualified: true,
      ready_for_test: false,
    });
    // 20 с без інших item теж достатньо.
    await card(3);
    expect(await ok(u, fact(u, 3, { source_index: 12 }))).toMatchObject({
      rejection_reason: 'too_soon',
    });
    clock += 20_000;
    expect(await ok(u, fact(u, 3, { source_index: 13 }))).toMatchObject({ qualified: true });
  });

  it('прихована вкладка, незавантажений стимул, моторна поразка, повтор токена → не зараховано', async () => {
    const u = await student();
    expect(await ok(u, fact(u, 0, { visible_throughout: false }))).toMatchObject({
      rejection_reason: 'not_visible',
    });
    expect(await ok(u, fact(u, 0, { assets_loaded: false }))).toMatchObject({
      rejection_reason: 'assets_not_loaded',
    });
    expect(await ok(u, fact(u, 0, { completion: 'motor_fail' }))).toMatchObject({
      rejection_reason: 'motor_fail',
    });
    expect(await ok(u, fact(u, 0))).toMatchObject({ qualified: true, ready_for_test: false });
    expect(await ok(u, fact(u, 0))).toMatchObject({ rejection_reason: 'duplicate_interaction' });
  });

  it('вигаданий токен або чужа версія контенту → VALIDATION_ERROR; не введене слово чи чужий блок → 404', async () => {
    const u = await student();
    const v = await student();
    const f = fact(u, 0);
    expect(
      await send(u, { ...f, interaction_token: '00000000-0000-4000-8000-00000000dead' }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' });
    expect(
      await send(u, { ...f, content_version: u.block.items[1]!.content_version_id }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' });
    expect(
      await recordExposure(deps, {
        authSubject: v.subject,
        blockId: u.block.block_id,
        idempotencyKey: 'foreign',
        body: f,
      }),
    ).toMatchObject({ ok: false, code: 'RESOURCE_NOT_FOUND' });
    // Слово іншого учня (не введене в цьому контексті).
    const alien = v.block.items.find(
      (i) => !u.block.items.some((x) => x.learning_item_id === i.learning_item_id),
    );
    if (alien)
      expect(
        await send(u, {
          ...f,
          learning_item_id: alien.learning_item_id,
          content_version: alien.content_version_id,
        }),
      ).toMatchObject({ ok: false, code: 'RESOURCE_NOT_FOUND' });
  });

  it('D-52: гра лише накопичує покази; не всі слова в «Які слова ти вчив?» — гру не зараховано, блок відкритий (на іншому пристрої — знову картки); усі — показані слова READY_FOR_TEST', async () => {
    const u = await student();
    const ids = u.block.items.map((i) => i.learning_item_id);
    for (let i = 0; i < 4; i++)
      expect(await ok(u, fact(u, i, { game_id: 'GAME-03', source_index: 300 + i }))).toMatchObject({
        qualified: true,
        ready_for_test: false,
      });
    const states = async () =>
      (
        await pg.query<{ id: string; st: string }>(
          `SELECT learning_item_id AS id, current_state AS st FROM student_word_states WHERE context_id = $1`,
          [u.contextId],
        )
      ).rows;
    expect((await states()).every((r) => r.st === 'learning')).toBe(true);
    const recall = (selected: string[], key: string, subject = u.subject) =>
      recordBlockRecall(deps, {
        authSubject: subject,
        blockId: u.block.block_id,
        idempotencyKey: key,
        body: { game_id: 'GAME-03', selected_learning_item_ids: selected },
      });
    // 4 з 5 і одне зайве — не зараховано: стан слів без змін.
    const miss = await recall(
      [...ids.slice(0, 4), '00000000-0000-4000-8000-00000000beef'],
      `r-${seq}-1`,
    );
    expect(miss).toMatchObject({
      ok: true,
      body: { passed: false, correct_count: 4, need: 5, ready_item_ids: [] },
    });
    expect((await states()).every((r) => r.st === 'learning')).toBe(true);
    // Інший пристрій бачить незакінчений блок: «Вчити» починає ці слова з карток.
    const na = await getNextActivity(deps, { authSubject: u.subject, contextId: u.contextId });
    expect(na.ok && na.body.activity_type).toBe('learn');
    expect(na.ok && na.body.active_block?.block_id).toBe(u.block.block_id);
    // Повтор з тим самим ключем — та сама відповідь; інший вміст із тим самим ключем — помилка.
    expect(
      await recall([...ids.slice(0, 4), '00000000-0000-4000-8000-00000000beef'], `r-${seq}-1`),
    ).toMatchObject({ ok: true, replayed: true, body: { passed: false } });
    expect(await recall(ids, `r-${seq}-1`)).toMatchObject({
      ok: false,
      code: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD',
    });
    // Чужий учень — 404.
    const v = await student();
    expect(await recall(ids, `r-${seq}-x`, v.subject)).toMatchObject({
      ok: false,
      code: 'RESOURCE_NOT_FOUND',
    });
    // Усі 5 — зараховано: готові лише 4 показані грою; п'яте лишається LEARNING (блок далі відкритий для нього).
    const pass = await recall([...ids].reverse(), `r-${seq}-2`);
    expect(pass).toMatchObject({ ok: true, body: { passed: true, correct_count: 5, need: 5 } });
    expect(pass.ok && [...pass.body.ready_item_ids].sort()).toEqual(ids.slice(0, 4).sort());
    const after = new Map((await states()).map((r) => [r.id, r.st]));
    for (const id of ids.slice(0, 4)) expect(after.get(id)).toBe('ready_for_test');
    expect(after.get(ids[4]!)).toBe('learning');
    // Блок відкритий (п'яте слово гра не показала) — і знає, що в «Доріжки» з цими словами вже грали: наступна гра інша.
    const open = await getNextActivity(deps, { authSubject: u.subject, contextId: u.contextId });
    expect(open.ok && open.body.active_block?.block_id).toBe(u.block.block_id);
    expect(open.ok && open.body.active_block?.played_game_ids).toContain('GAME-03');
    const ev = await pg.query<{ event_type: string; n: number }>(
      `SELECT event_type, count(*)::int AS n FROM domain_events WHERE context_id = $1
          AND event_type IN ('LEARN_RECALL_SUBMITTED', 'WORD_STATE_CHANGED') GROUP BY 1 ORDER BY 1`,
      [u.contextId],
    );
    expect(ev.rows).toEqual([
      { event_type: 'LEARN_RECALL_SUBMITTED', n: 2 },
      { event_type: 'WORD_STATE_CHANGED', n: 4 },
    ]);
    clock += 21_000;
    expect(await ok(u, fact(u, 0, { game_id: 'GAME-04', source_index: 400 }))).toMatchObject({
      rejection_reason: 'item_not_learning',
    });
  });
});

/** Ловить найближчий correct без wrong/бомби в смузі платформи (як у learn-runtime/test/game-evidence). */
const goodCatch = (a: CatchAttemptT): CatchControl => {
  const objs = [...(a.roundEngine?.activeObjects ?? [])].sort(
    (x, y) => x.crossingTimeMs - y.crossingTimeMs,
  );
  const target = objs.find((o) => o.kind === 'correct');
  const danger = objs.filter(
    (o) => o.kind !== 'correct' && (!target || o.crossingTimeMs <= target.crossingTimeMs),
  );
  const safe = (x: number) => danger.every((d) => Math.abs(d.centerX - x) > 90);
  if (target && safe(target.centerX)) return { kind: 'pointer', x: target.centerX };
  const spots = Array.from({ length: 14 }, (_, i) => 30 + i * 25);
  const pick = spots
    .filter(safe)
    .sort(
      (p, q) => Math.abs(p - (target?.centerX ?? 195)) - Math.abs(q - (target?.centerX ?? 195)),
    )[0];
  return { kind: 'pointer', x: pick ?? 195 };
};

describe('наскрізно: справжня спроба Catch → колектор → сервер', () => {
  it('повна спроба Catch на словах блоку + вибрано всі 5 слів: усі 5 готові до перевірки після однієї гри (D-41, D-52)', async () => {
    const u = await student();
    const asItem = (i: Student['block']['items'][number]): GameContentItem => ({
      learning_item_id: i.learning_item_id,
      sense_id: i.learning_item_id,
      english_display_form: i.english_form,
      ukrainian_display_form: i.ukrainian_meaning,
      accepted_forms: [],
      pictogram_id: null,
      audio_asset_id: null,
    });
    const fake = (n: number): GameContentItem => ({
      learning_item_id: `00000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`,
      sense_id: `00000000-0000-4000-8000-0000000002${String(n).padStart(2, '0')}`,
      english_display_form: `dist${n}`,
      ukrainian_display_form: `дист${n}`,
      accepted_forms: [],
      pictogram_id: null,
      audio_asset_id: null,
    });
    const attemptId = '0190a1b2-c3d4-4e5f-8a6b-7c8d9e0f1a2b';
    const a = new CatchAttempt({
      attempt_id: attemptId,
      attempt_index: 1,
      rng_seed: '0123456789abcdef',
      items: u.block.items.map(asItem),
      distractorPool: Array.from({ length: 10 }, (_, i) => fake(i)),
      measureFallingText: (t) => t.length * 11,
      recallDistractorCandidates: Array.from({ length: 7 }, (_, i) => fake(20 + i)),
      recallRandomInt: (b) => b - 1,
    });
    const c = new CatchEvidenceCollector(attemptId);
    c.push(a.drainEvents());
    for (
      let t = 0;
      t < 900_000 && a.phase !== 'RECALL_SELECTION' && a.phase !== 'GAME_OVER';
      t += 16
    )
      c.push(a.frame(t, goodCatch(a)));
    expect(a.phase).toBe('RECALL_SELECTION');

    const start = clock;
    const results: ExposureResult[] = [];
    for (const d of c.all) {
      clock = start + d.occurred_at_active_ms; // факт надходить у момент події
      const it = u.block.items.find((i) => i.learning_item_id === d.learning_item_id)!;
      const r = await recordExposure(deps, {
        authSubject: u.subject,
        blockId: u.block.block_id,
        idempotencyKey: `e2e-${d.source_index}`,
        body: {
          source: 'game',
          ...d,
          representation: [...d.representation],
          occurred_at_active_ms: Math.round(d.occurred_at_active_ms),
          active_game_time_ms: Math.round(d.active_game_time_ms),
          learn_game_session_id: '0190a1b2-c3d4-4e5f-8a6b-7c8d9e0f1a2c',
          content_version: it.content_version_id,
          interaction_token: gameInteractionToken({
            blockId: u.block.block_id,
            gameId: 'GAME-01',
            attemptId,
            sourceIndex: d.source_index,
            learningItemId: d.learning_item_id,
          }),
          assets_loaded: true,
        },
      });
      if (!r.ok) throw new Error(r.code);
      results.push(ExposureResult.parse(r.body));
    }
    expect(results).toHaveLength(10);
    // D-52: до вибору слів жоден показ не робить слово готовим.
    expect(results.every((r) => r.ready_for_test === false || !r.qualified)).toBe(true);
    const rc = await recordBlockRecall(deps, {
      authSubject: u.subject,
      blockId: u.block.block_id,
      idempotencyKey: `e2e-recall-${seq}`,
      body: {
        game_id: 'GAME-01',
        selected_learning_item_ids: u.block.items.map((i) => i.learning_item_id),
      },
    });
    expect(rc).toMatchObject({ ok: true, body: { passed: true } });
    const rows = await pg.query<{
      current_state: string;
      exposure_by_mode: Record<string, number>;
    }>(`SELECT current_state, exposure_by_mode FROM student_word_states WHERE context_id = $1`, [
      u.contextId,
    ]);
    expect(rows.rows).toHaveLength(5);
    for (const r of rows.rows) {
      expect(r.current_state).toBe('ready_for_test');
      expect(r.exposure_by_mode.game).toBeGreaterThanOrEqual(1);
    }
  });
});
