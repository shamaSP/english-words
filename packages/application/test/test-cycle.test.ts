/**
 * TEST → GREEN → листок на PGlite з production-seed Stage 1 + медіа. ТЗ v1.2 §9.4–9.10, §20.4, §20.11, TV-07;
 * ADR-0011; з 26.11 — D-41 / ADR-0015 (з 27.11 — два питання на нове слово, D-46; невгадане чекає наступної перевірки, перевірений блок
 * закривається). Слова в READY_FOR_TEST переводимо фікстурою (ігрові факти — game-exposure.test). Лише синтетичні акаунти.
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
import { TestCycle, TestStepResult } from '@ew/contracts/test';
import { createBaselineDb } from '@ew/db';
import type { SqlClient } from '@ew/db/sql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  answerTest,
  createLearningBlock,
  createProfile,
  ensureSelfContext,
  getCheckPlan,
  getContextProgress,
  getNextActivity,
  startTest,
  uuidv7,
} from '../src';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const T0 = Date.UTC(2026, 10, 17, 15); // 17:00 у Києві
let now = T0;
let pg: PGlite;
let sql: SqlClient;
const read = (p: string) => readFileSync(join(root, p), 'utf8');
beforeAll(async () => {
  pg = await createBaselineDb();
  sql = { query: async (text, params) => (await pg.query(text, params)).rows as never[] };
  const items = JSON.parse(
    read('content/enrichment/stage1/batch-001.enriched.json'),
  ) as EnrichedItem[];
  const taxonomy = JSON.parse(read('content/taxonomy/categories.v1.json')) as Taxonomy;
  const opt = { at: new Date(T0).toISOString(), reason: 'test', target: 'test' };
  for (const s of seedStatements(items, taxonomy, {
    publishedAt: opt.at,
    reason: 'test',
    target: 'test',
  }))
    await pg.exec(s);
  const base = 'content/enrichment/stage1/batch-001';
  const media = mediaSeedStatements(
    items,
    (JSON.parse(read(`${base}.media.json`)) as { items: MediaLink[] }).items,
    (JSON.parse(read(`${base}.assets.json`)) as { assets: ManifestAsset[] }).assets,
    opt,
  );
  for (const s of media.statements) await pg.exec(s);
});
afterAll(() => pg.close());

const deps = {
  get sql() {
    return sql;
  },
  now: () => now,
  newId: () => uuidv7(now),
};
let k = 0;
const key = () => `t-${++k}`;
let seq = 0;

/** Учень + блок із 5 слів; перші `ready` слів — у READY_FOR_TEST (фікстура замість ігрових фактів). */
async function setup(literacy: 'independent' | 'pre_reader' = 'independent', ready = 3) {
  const s = `test_user_${++seq}`;
  const p = await createProfile(
    { ...deps, providerUsername: async () => `t_${seq}` },
    {
      authSubject: s,
      idempotencyKey: `p-${seq}`,
      body: { role: 'student', birth_year: 2016, profile_timezone: 'Europe/Kyiv' },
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
  const ctx = c.context.context_id;
  const b = await createLearningBlock(deps, {
    authSubject: s,
    contextId: ctx,
    idempotencyKey: `b-${seq}`,
    body: { expected_state_version: Number(c.context.state_version) },
  });
  if (!b.ok) throw new Error(b.code);
  const ids = b.body.items.map((i) => i.learning_item_id);
  for (const [n, id] of ids.slice(0, ready).entries())
    await pg.query(
      `UPDATE student_word_states SET current_state = 'ready_for_test', queue_entered_at = $3
        WHERE context_id = $1 AND learning_item_id = $2`,
      [ctx, id, new Date(T0 + n * 1000).toISOString()],
    );
  return { subject: s, contextId: ctx, ids };
}

async function start(u: { subject: string; contextId: string }, itemId: string) {
  const r = await startTest(deps, {
    authSubject: u.subject,
    contextId: u.contextId,
    idempotencyKey: key(),
    body: { learning_item_id: itemId },
  });
  if (!r.ok) throw new Error(r.code);
  return TestCycle.parse(r.body);
}
async function english(id: string) {
  return (
    await pg.query<{ e: string }>(
      `SELECT english_form AS e FROM learning_item_versions WHERE learning_item_id = $1 AND content_status = 'published'`,
      [id],
    )
  ).rows[0]!.e;
}
/** Відповідає на питання циклу; `right(channel)` — чи правильно. */
async function answerAll(u: { subject: string }, cyc: TestCycle, right: (ch: string) => boolean) {
  let version = cyc.state_version;
  let last: TestStepResult | null = null;
  for (const q of cyc.questions) {
    const good = right(q.evidence_channel);
    const body =
      q.input !== 'choice'
        ? { typed_text: good ? ` ${(await english(cyc.learning_item_id)).toUpperCase()} ` : 'zzzz' }
        : {
            selected_option_id: good
              ? cyc.learning_item_id
              : q.options!.find((o) => o.option_id !== cyc.learning_item_id)!.option_id,
          };
    const r = await answerTest(deps, {
      authSubject: u.subject,
      cycleId: cyc.test_cycle_id,
      idempotencyKey: key(),
      body: {
        question_token: q.question_token,
        expected_state_version: version,
        response_time_ms: 2000,
        ...body,
      },
    });
    if (!r.ok) throw new Error(r.code);
    last = TestStepResult.parse(r.body);
    expect(last.answer.correctness).toBe(good ? 'correct' : 'incorrect');
    version = last.state_version;
  }
  return last!;
}
const wordState = async (ctx: string, id: string) =>
  (
    await pg.query<{
      current_state: string;
      weak_channels: string[];
      mastery_scope: string;
      learned_at: unknown;
    }>(
      `SELECT current_state, weak_channels, mastery_scope, learned_at FROM student_word_states WHERE context_id = $1 AND learning_item_id = $2`,
      [ctx, id],
    )
  ).rows[0]!;

const READER_EXERCISES: Record<string, string[]> = {
  EN_TO_UA: ['EX-02', 'AUDIO-UA'],
  UA_TO_EN: ['LETTERS', 'SPELLING', 'EX-01'],
  IMAGE_OR_AUDIO: ['EX-03'],
};
const readyAll = async (u: { contextId: string; ids: string[] }, offset = 0) => {
  for (const [n, id] of u.ids.entries())
    await pg.query(
      `UPDATE student_word_states SET current_state = 'ready_for_test', queue_entered_at = $3
        WHERE context_id = $1 AND learning_item_id = $2`,
      [u.contextId, id, new Date(T0 + (offset + n) * 1000).toISOString()],
    );
};

/** Другий блок (ще 5 слів), одразу зіграний (READY_FOR_TEST) — разом із першим це 10 слів до перевірки. */
async function secondBlock(u: { subject: string; contextId: string; ids: string[] }) {
  const na = await getNextActivity(deps, { authSubject: u.subject, contextId: u.contextId });
  if (!na.ok || na.body.activity_type !== 'new_block') throw new Error('expected new_block');
  const b = await createLearningBlock(deps, {
    authSubject: u.subject,
    contextId: u.contextId,
    idempotencyKey: key(),
    body: { expected_state_version: na.body.state_version },
  });
  if (!b.ok) throw new Error(b.code);
  const ids = b.body.items.map((i) => i.learning_item_id);
  await readyAll({ contextId: u.contextId, ids }, 10);
  return ids;
}

/** Ігровий показ слова (фікстура): у яку гру з цим словом уже грали. */
async function played(contextId: string, itemId: string, gameId: string) {
  await pg.query(
    `INSERT INTO exposure_events (exposure_event_id, context_id, learning_item_id, content_version_id,
       interaction_token, source_type, source_id, qualified, server_occurred_at)
     SELECT gen_random_uuid(), $1, $2, v.content_version_id, gen_random_uuid(), 'game', $3, true, $4
       FROM learning_item_versions v WHERE v.learning_item_id = $2 AND v.content_status = 'published' LIMIT 1`,
    [contextId, itemId, gameId, new Date(T0 - 60_000).toISOString()],
  );
}

describe('next activity (D-41: блок → одна гра → перевірка)', () => {
  it('поки слова блоку не зіграно — learn; 5 зіграно — наступний блок; 10 зіграно — перевірка', async () => {
    const u = await setup('independent', 3);
    const na = await getNextActivity(deps, { authSubject: u.subject, contextId: u.contextId });
    expect(na.ok && na.body.activity_type).toBe('learn');
    await readyAll(u);
    const ids2 = await secondBlock(u);
    // D-45: зіграні слова листків не дають — лише лічильник «чекають перевірки» (`pending`).
    const pr = await getContextProgress(deps, { authSubject: u.subject, contextId: u.contextId });
    expect(pr.ok && pr.body.leaves).toMatchObject({ green: 0, pending: 10 });
    const nb = await getNextActivity(deps, { authSubject: u.subject, contextId: u.contextId });
    expect(nb.ok && nb.body.activity_type).toBe('test');
    expect(nb.ok && nb.body.payload).toMatchObject({ ready_item_ids: [...u.ids, ...ids2] });
    // Перший блок закрито командою другого.
    const states = (
      await pg.query<{ state: string }>(
        `SELECT state FROM learning_blocks WHERE context_id = $1 ORDER BY created_at, block_id`,
        [u.contextId],
      )
    ).rows.map((r) => r.state);
    expect(states.sort()).toEqual(['active', 'completed']);
  });
});

describe('TEST cycle — два питання різних типів на нове слово (D-46, ADR-0015 «Перегляд 27.11»)', () => {
  it('reader: переклад EN→UA + написання UA→EN, вправи D-39; таймер §9.10; повторний start — той самий цикл', async () => {
    const u = await setup();
    const c = await start(u, u.ids[0]!);
    expect(c.state).toBe('active');
    expect(c.required_channels).toEqual(['EN_TO_UA', 'UA_TO_EN']);
    expect(c.questions.map((q) => q.evidence_channel)).toEqual(['EN_TO_UA', 'UA_TO_EN']);
    for (const q of c.questions) {
      expect(READER_EXERCISES[q.evidence_channel]).toContain(q.exercise_type);
      if (q.exercise_type === 'LETTERS') {
        expect(q.input).toBe('letters');
        expect(q.time_limit_ms).toBeNull();
      } else {
        expect(q.options).toHaveLength(4);
        expect(q.time_limit_ms).toBeGreaterThanOrEqual(5000);
      }
    }
    expect(JSON.stringify(c)).not.toMatch(/correct/);
    const again = await start(u, u.ids[0]!);
    expect(again).toEqual(c);
  });

  it('правильна відповідь → GREEN, learned_at, memory на наступний learning day, листок', async () => {
    const u = await setup();
    const before = await getContextProgress(deps, {
      authSubject: u.subject,
      contextId: u.contextId,
    });
    const end = await answerAll(u, await start(u, u.ids[0]!), () => true);
    expect(end.state).toBe('passed');
    expect(end.cycle_result).toMatchObject({
      result: 'passed',
      word_state: 'green',
      leaf_appeared: true,
      weak_channels: [],
    });
    const w = await wordState(u.contextId, u.ids[0]!);
    expect(w).toMatchObject({
      current_state: 'green',
      weak_channels: [],
      mastery_scope: 'written',
    });
    expect(w.learned_at).toBeTruthy();
    const m = (
      await pg.query<{ due: string }>(
        `SELECT to_char(due_at AT TIME ZONE 'Europe/Kyiv', 'YYYY-MM-DD HH24:MI') AS due FROM memory_states WHERE context_id = $1 AND learning_item_id = $2`,
        [u.contextId, u.ids[0]],
      )
    ).rows[0]!;
    expect(m.due).toBe('2026-11-18 00:00');
    const after = await getContextProgress(deps, {
      authSubject: u.subject,
      contextId: u.contextId,
    });
    expect(after.ok && before.ok && after.body.leaves.green - before.body.leaves.green).toBe(1);
    const ev = (
      await pg.query<{ event_type: string; n: number }>(
        `SELECT event_type, count(*)::int AS n FROM domain_events WHERE context_id = $1 AND event_type IN
         ('TEST_CYCLE_STARTED','FORMAL_ANSWER_RECORDED','WORD_STATE_CHANGED') GROUP BY event_type ORDER BY event_type`,
        [u.contextId],
      )
    ).rows;
    expect(ev).toEqual([
      { event_type: 'FORMAL_ANSWER_RECORDED', n: 2 },
      { event_type: 'TEST_CYCLE_STARTED', n: 1 },
      { event_type: 'WORD_STATE_CHANGED', n: 1 },
    ]);
  });

  it('D-52: вивчено < 7 з 10 → невгадані LEARNING, листків немає; далі блок повторення (картки + інша гра), потім знову перевірка — і лише тоді нові слова', async () => {
    const u = await setup('independent', 0);
    await readyAll(u);
    const ids2 = await secondBlock(u);
    // 4 невгадані з 10 (вивчено 6 < 7).
    const missedAll = u.ids.slice(1, 5);
    const missed = missedAll[0]!;
    await played(u.contextId, missed, 'GAME-02');
    const failed = await start(u, missed);
    const end = await answerAll(u, failed, () => false);
    expect(end.cycle_result).toMatchObject({
      result: 'needs_relearn',
      word_state: 'learning',
      weak_channels: failed.required_channels,
      leaf_appeared: false,
    });
    for (const id of missedAll.slice(1)) await answerAll(u, await start(u, id), () => false);
    for (const id of [...u.ids, ...ids2].filter((x) => !missedAll.includes(x)))
      await answerAll(u, await start(u, id), () => true);
    // Не вгадане слово — блок повторення, раніше за нові слова (через хвилину після перевірки).
    now = T0 + 60_000;
    const na = await getNextActivity(deps, { authSubject: u.subject, contextId: u.contextId });
    expect(na.ok && na.body.activity_type).toBe('learn');
    expect(na.ok && na.body.active_block).toBeNull();
    const rb = await createLearningBlock(deps, {
      authSubject: u.subject,
      contextId: u.contextId,
      idempotencyKey: key(),
      body: { expected_state_version: na.ok ? na.body.state_version : 0 },
    });
    if (!rb.ok) throw new Error(rb.code);
    expect(rb.body.block_kind).toBe('relearn');
    // Ігри будуються рівно на 5 словах: 4 невгадані + 1 нещодавно вивчене для підтримки.
    const rIds = rb.body.items.map((i) => i.learning_item_id);
    expect(rIds).toHaveLength(5);
    expect(rIds.slice(0, 4).sort()).toEqual([...missedAll].sort());
    for (const id of rIds.slice(4))
      expect(await wordState(u.contextId, id)).toMatchObject({ current_state: 'green' });
    // «не ті самі» ігри: клієнт обирає гру, у яку з цим словом ще не грали.
    expect(rb.body.played_game_ids).toEqual(['GAME-02']);
    const intro = await pg.query(
      `SELECT 1 FROM domain_events WHERE event_type = 'LEARNING_ITEM_INTRODUCED' AND payload->>'block_id' = $1`,
      [rb.body.block_id],
    );
    expect(intro.rows).toHaveLength(0);
    const nr = await getNextActivity(deps, { authSubject: u.subject, contextId: u.contextId });
    expect(nr.ok && nr.body.active_block?.block_kind).toBe('relearn');
    expect(nr.ok && nr.body.active_block?.played_game_ids).toEqual(['GAME-02']);
    // Зіграли — повторна перевірка раніше за новий блок; у межах 24 год — RETEST того самого каналу.
    await readyAll({ contextId: u.contextId, ids: missedAll });
    const nt = await getNextActivity(deps, { authSubject: u.subject, contextId: u.contextId });
    expect(nt.ok && nt.body.activity_type).toBe('test');
    now = T0 + 3 * 3600 * 1000;
    try {
      const re = await start(u, missed);
      expect(re.test_cycle_id).toBe(failed.test_cycle_id);
      expect(re.cycle_kind).toBe('retest');
      expect(re.questions.map((q) => q.evidence_channel)).toEqual(failed.required_channels);
      const fin = await answerAll(u, re, () => true);
      expect(fin.cycle_result).toMatchObject({ result: 'passed', leaf_appeared: true });
      const nn = await getNextActivity(deps, { authSubject: u.subject, contextId: u.contextId });
      expect(nn.ok && nn.body.activity_type).not.toBe('learn');
    } finally {
      now = T0;
    }
  });

  it('D-52: вивчено ≥ 7 з 10 → десятку зараховано; 2 невгадані — на початку наступного блоку нових слів, перевіряються з новою десяткою', async () => {
    const u = await setup('independent', 0);
    await readyAll(u);
    const ids2 = await secondBlock(u);
    const missedAll = [u.ids[0]!, ids2[4]!];
    for (const id of [...u.ids, ...ids2])
      await answerAll(u, await start(u, id), () => !missedAll.includes(id));
    now = T0 + 60_000;
    try {
      // Обов'язкову десятку дня зараховано: нові слова, не повторення.
      const na = await getNextActivity(deps, { authSubject: u.subject, contextId: u.contextId });
      expect(na.ok && na.body.activity_type).toBe('new_block');
      expect(na.ok && na.body.payload).toMatchObject({ targetStatus: 'reached' });
      const nb = await createLearningBlock(deps, {
        authSubject: u.subject,
        contextId: u.contextId,
        idempotencyKey: key(),
        body: { expected_state_version: na.ok ? na.body.state_version : 0 },
      });
      if (!nb.ok) throw new Error(nb.code);
      expect(nb.body.block_kind).toBe('new_items');
      const bIds = nb.body.items.map((i) => i.learning_item_id);
      expect(bIds).toHaveLength(5);
      expect(bIds.slice(0, 2).sort()).toEqual([...missedAll].sort());
      for (const id of bIds.slice(2))
        expect(await wordState(u.contextId, id)).toMatchObject({ current_state: 'learning' });
      // Перенесені слова не «вводяться» вдруге.
      const intro = await pg.query<{ item: string }>(
        `SELECT payload->>'item_id' AS item FROM domain_events
          WHERE event_type = 'LEARNING_ITEM_INTRODUCED' AND payload->>'block_id' = $1`,
        [nb.body.block_id],
      );
      expect(intro.rows.map((r) => r.item).sort()).toEqual(bIds.slice(2).sort());
      // Зіграли п'ятірку (з перенесеними) — це не повторна перевірка: далі друга п'ятірка десятки.
      await readyAll({ contextId: u.contextId, ids: bIds }, 20);
      const n2 = await getNextActivity(deps, { authSubject: u.subject, contextId: u.contextId });
      expect(n2.ok && n2.body.activity_type).toBe('new_block');
      expect(n2.ok && n2.body.payload).toMatchObject({ targetStatus: 'in_progress' });
    } finally {
      now = T0;
    }
  });

  it('PASS-вікно старше 24 год → новий перший цикл з двома питаннями (TV-07)', async () => {
    const u = await setup();
    const c = await start(u, u.ids[2]!);
    await answerAll(u, c, () => false);
    // Повторно вивчили (гра блоку повторення) — знову READY_FOR_TEST.
    await readyAll({ contextId: u.contextId, ids: [u.ids[2]!] });
    now = T0 + 25 * 3600 * 1000;
    try {
      const fresh = await start(u, u.ids[2]!);
      expect(fresh.test_cycle_id).not.toBe(c.test_cycle_id);
      expect(fresh.cycle_kind).toBe('first_test');
      expect(fresh.questions).toHaveLength(2);
      const old = (
        await pg.query<{ state: string }>(
          `SELECT state FROM test_cycles WHERE test_cycle_id = $1`,
          [c.test_cycle_id],
        )
      ).rows[0]!;
      expect(old.state).toBe('expired');
    } finally {
      now = T0;
    }
  });

  it('pre_reader: усна вправа без читання; GREEN з mastery_scope=oral', async () => {
    const u = await setup('pre_reader', 1);
    const c = await start(u, u.ids[0]!);
    expect(c.questions).toHaveLength(2);
    expect(new Set(c.questions.map((q) => q.evidence_channel)).size).toBe(2);
    for (const q of c.questions) {
      expect(['AUDIO-IMAGE', 'UA-AUDIO-EN-AUDIO', 'IMAGE-EN-AUDIO']).toContain(q.exercise_type);
      expect(q.prompt_text).toBeNull();
      for (const o of q.options!) expect(o.text).toBeNull();
    }
    await answerAll(u, c, () => true);
    expect(await wordState(u.contextId, u.ids[0]!)).toMatchObject({
      current_state: 'green',
      mastery_scope: 'oral',
    });
  });
});

describe('check plan (D-41; D-57: ≤ 21 питання — нові + вивчені)', () => {
  const greenOthers = async (u: { contextId: string; ids: string[] }, n: number) =>
    pg.query(
      `INSERT INTO student_word_states (context_id, learning_item_id, current_state, introduced_at, learned_at)
       SELECT $1, i.learning_item_id, 'green', $3, $3 FROM learning_items i
        WHERE i.item_type = 'single_word' AND NOT (i.learning_item_id = ANY($2::uuid[]))
        ORDER BY i.learning_item_id LIMIT $4`,
      [u.contextId, u.ids, new Date(T0 - 86_400_000).toISOString(), n],
    );

  it('10 нових слів (2 блоки) + 1 вивчене = 21 питання (D-57); поки не зіграно 10 — порожньо', async () => {
    const u = await setup('independent', 0);
    await greenOthers(u, 30);
    const before = await getCheckPlan(deps, { authSubject: u.subject, contextId: u.contextId });
    expect(before.ok && before.body).toMatchObject({ new_item_ids: [], review_item_ids: [] });
    await readyAll(u);
    const mid = await getCheckPlan(deps, { authSubject: u.subject, contextId: u.contextId });
    expect(mid.ok && mid.body.new_item_ids).toEqual([]);
    const ids2 = await secondBlock(u);
    const p = await getCheckPlan(deps, { authSubject: u.subject, contextId: u.contextId });
    if (!p.ok) throw new Error(p.code);
    expect(p.body.new_item_ids).toEqual([...u.ids, ...ids2]);
    expect(p.body.review_item_ids).toHaveLength(1);
    expect(p.body.review_item_ids.some((id) => [...u.ids, ...ids2].includes(id))).toBe(false);
    // Той самий стан — той самий план (оновлення сторінки).
    const again = await getCheckPlan(deps, { authSubject: u.subject, contextId: u.contextId });
    expect(again).toEqual(p);
  });

  it('вивчених менше, ніж місць — усі, що є', async () => {
    const u = await setup('independent', 0);
    await greenOthers(u, 0);
    await readyAll(u);
    await secondBlock(u);
    const p = await getCheckPlan(deps, { authSubject: u.subject, contextId: u.contextId });
    expect(p.ok && p.body.new_item_ids).toHaveLength(10);
    expect(p.ok && p.body.review_item_ids).toHaveLength(0);
  });

  it('старий активний блок (до D-41), слова якого вже вивчено, не тримає навчання: новий блок його закриває', async () => {
    const u = await setup('independent', 0);
    await pg.query(`UPDATE student_word_states SET current_state = 'green' WHERE context_id = $1`, [
      u.contextId,
    ]);
    const na = await getNextActivity(deps, { authSubject: u.subject, contextId: u.contextId });
    expect(na.ok && na.body.activity_type).toBe('new_block');
    expect(na.ok && na.body.active_block).toBeNull();
    const nb = await createLearningBlock(deps, {
      authSubject: u.subject,
      contextId: u.contextId,
      idempotencyKey: key(),
      body: { expected_state_version: na.ok ? na.body.state_version : 0 },
    });
    expect(nb.ok).toBe(true);
    const blocks = (
      await pg.query<{ state: string }>(
        `SELECT state FROM learning_blocks WHERE context_id = $1 ORDER BY created_at, block_id`,
        [u.contextId],
      )
    ).rows.map((r) => r.state);
    expect(blocks.sort()).toEqual(['active', 'completed']);
  });
});

describe('command contract (§9.10, §20.15, INV)', () => {
  it('late answer = timeout; replay; stale token; version conflict; foreign cycle', async () => {
    const u = await setup('independent', 5);
    // Канал випадковий (D-41): беремо слово, чиє питання — вибір із таймером («з букв» таймера не має).
    let c = await start(u, u.ids[0]!);
    for (const id of u.ids.slice(1))
      if (!(c.questions[0]!.input === 'choice' && c.questions[0]!.time_limit_ms))
        c = await start(u, id);
    const q = c.questions[0]!;
    expect(q.input).toBe('choice');
    const body = {
      question_token: q.question_token,
      expected_state_version: c.state_version,
      selected_option_id: c.learning_item_id,
      response_time_ms: q.time_limit_ms! + 5000,
    };
    const kk = key();
    const r1 = await answerTest(deps, {
      authSubject: u.subject,
      cycleId: c.test_cycle_id,
      idempotencyKey: kk,
      body,
    });
    expect(r1.ok && r1.body.answer.correctness).toBe('timeout');
    const r2 = await answerTest(deps, {
      authSubject: u.subject,
      cycleId: c.test_cycle_id,
      idempotencyKey: kk,
      body,
    });
    expect(r2).toMatchObject({ ok: true, replayed: true });
    const r3 = await answerTest(deps, {
      authSubject: u.subject,
      cycleId: c.test_cycle_id,
      idempotencyKey: key(),
      body: { ...body, expected_state_version: 2 },
    });
    expect(r3).toMatchObject({ ok: false, code: 'COMMAND_STALE_OR_EXPIRED' });
    // Інший цикл того самого учня з застарілою версією — конфлікт версії.
    const c2 = await start(
      u,
      u.ids.find((x) => x !== c.learning_item_id)!,
    );
    const r4 = await answerTest(deps, {
      authSubject: u.subject,
      cycleId: c2.test_cycle_id,
      idempotencyKey: key(),
      body: {
        ...body,
        question_token: c2.questions[0]!.question_token,
        expected_state_version: c2.state_version + 5,
      },
    });
    expect(r4).toMatchObject({ ok: false, code: 'STATE_VERSION_CONFLICT' });
    const other = await setup();
    const r5 = await answerTest(deps, {
      authSubject: other.subject,
      cycleId: c.test_cycle_id,
      idempotencyKey: key(),
      body,
    });
    expect(r5).toEqual({ ok: false, code: 'RESOURCE_NOT_FOUND' });
    const bad = await answerTest(deps, {
      authSubject: u.subject,
      cycleId: c.test_cycle_id,
      idempotencyKey: key(),
      body: { question_token: q.question_token, expected_state_version: 2 },
    });
    expect(bad).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' });
  });
});
