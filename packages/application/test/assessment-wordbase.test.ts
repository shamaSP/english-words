/**
 * Вхідний контроль на повному словнику production (пакети 001–007, 1 624 слова, categories-v2) — ADR-0010 §4–5 (v4.2):
 * слова без картинок входять у пул читачів; пул сесії — вибірка до 80 слів на рівень; у питанні немає двох
 * варіантів з однаковим перекладом чи англійською формою. Лише синтетичні акаунти.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PGlite } from '@electric-sql/pglite';
import { assessmentEligibilityStatements } from '@ew/content-tools/assessment-eligibility';
import type { EnrichedItem, Taxonomy } from '@ew/content-tools/enrich';
import { seedStatements } from '@ew/content-tools/seed-stage1';
import { AssessmentSession, AssessmentStep } from '@ew/contracts/assessment';
import { createBaselineDb } from '@ew/db';
import type { SqlClient } from '@ew/db/sql';
import { assessmentTextKey } from '@ew/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  answerAssessment,
  createProfile,
  ensureSelfContext,
  getNextActivity,
  startAssessment,
  uuidv7,
} from '../src';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const T0 = Date.UTC(2026, 10, 18, 18);
let pg: PGlite;
let sql: SqlClient;
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const BATCHES = ['001', '002', '003', '004', '005', '006', '007'];
let total = 0;

beforeAll(async () => {
  pg = await createBaselineDb();
  sql = { query: async (text, params) => (await pg.query(text, params)).rows as never[] };
  const taxonomy = JSON.parse(read('content/taxonomy/categories.v2.json')) as Taxonomy;
  const at = new Date(T0).toISOString();
  for (const b of BATCHES) {
    const items = JSON.parse(
      read(`content/enrichment/stage1/batch-${b}.enriched.json`),
    ) as EnrichedItem[];
    total += items.length;
    for (const s of seedStatements(items, taxonomy, {
      publishedAt: at,
      reason: 'test',
      target: 'test',
    }))
      await pg.exec(s);
  }
  for (const s of assessmentEligibilityStatements({ at, reason: 'test', target: 'test' }))
    await pg.exec(s);
}, 300_000);
afterAll(() => pg.close());

const deps = {
  get sql() {
    return sql;
  },
  now: () => T0,
  newId: () => uuidv7(T0),
};
let seq = 0;
let k = 0;
async function student() {
  const s = `wb_user_${++seq}`;
  const p = await createProfile(
    { ...deps, providerUsername: async () => `wb_${seq}` },
    {
      authSubject: s,
      idempotencyKey: `p-${seq}`,
      body: { role: 'student', birth_year: 2012, profile_timezone: 'Europe/Kyiv' },
    },
  );
  if (!p.ok) throw new Error(p.code);
  const c = await ensureSelfContext(deps, {
    authSubject: s,
    idempotencyKey: `c-${seq}`,
    body: { literacy_check: { step_a: [true, true, true], step_b: [true, true, true] } },
  });
  if (!c.ok) throw new Error(c.code);
  return { subject: s, contextId: c.context.context_id };
}

describe('assessment on the full word base (v4.2)', () => {
  it('all published single words except articles are eligible, incl. words without pictures (rule v3)', async () => {
    const r = (
      await pg.query<{ e: number; p: number }>(
        `SELECT count(*) FILTER (WHERE assessment_eligible)::int AS e, count(*)::int AS p
         FROM learning_item_versions WHERE content_status = 'published'`,
      )
    ).rows[0]!;
    expect(r.p).toBe(total);
    // v3: усі, крім артиклів a / an / the (власник 18.11).
    expect(r.e).toBe(total - 3);
    const articles = (
      await pg.query<{ e: string; ok: boolean }>(
        `SELECT english_form AS e, assessment_eligible AS ok FROM learning_item_versions
        WHERE content_status = 'published' AND lower(english_form) IN ('a', 'an', 'the') ORDER BY 1`,
      )
    ).rows;
    expect(articles).toEqual([
      { e: 'a', ok: false },
      { e: 'an', ok: false },
      { e: 'the', ok: false },
    ]);
  });

  it('articles marked eligible by rule v2 are taken out by rule v3 (idempotent)', async () => {
    await pg.exec(
      `UPDATE learning_item_versions SET assessment_eligible = true WHERE lower(english_form) IN ('a', 'an', 'the')`,
    );
    const at = new Date(T0 + 1000).toISOString();
    for (let i = 0; i < 2; i++)
      for (const s of assessmentEligibilityStatements({ at, reason: 'test', target: 'test' }))
        await pg.exec(s);
    const n = (
      await pg.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM learning_item_versions WHERE assessment_eligible AND lower(english_form) IN ('a', 'an', 'the')`,
      )
    ).rows[0]!.n;
    expect(n).toBe(0);
  });

  it('session pool is a sample (≤ 80 per level), questions never show two equal translations', async () => {
    const u = await student();
    const na = await getNextActivity(deps, { authSubject: u.subject, contextId: u.contextId });
    expect(na.ok && na.body.activity_type).toBe('assessment');
    const r = await startAssessment(deps, {
      authSubject: u.subject,
      contextId: u.contextId,
      idempotencyKey: `k${++k}`,
      body: {},
    });
    if (!r.ok) throw new Error(r.code);
    let s: AssessmentSession = AssessmentSession.parse(r.body);
    expect(s.algorithm_version).toBe('entrance-assessment-v4.2');
    const snap = (
      await pg.query<{ n: number; levels: Record<string, number> }>(
        `SELECT jsonb_array_length(snapshot->'pool')::int AS n,
              (SELECT jsonb_object_agg(lvl, c) FROM (
                 SELECT p->>'d' AS lvl, count(*) AS c FROM jsonb_array_elements(snapshot->'pool') p GROUP BY 1) x) AS levels
         FROM assessment_sessions WHERE assessment_session_id = $1`,
        [s.assessment_session_id],
      )
    ).rows[0]!;
    expect(snap.n).toBeLessThanOrEqual(4 * 80);
    expect(snap.n).toBeGreaterThan(150);
    // Відповідаємо правильно до кінця й перевіряємо кожне питання.
    let shown = 0;
    while (s.state === 'active') {
      const q = s.question!;
      shown++;
      const keys = q.options.map((o) => assessmentTextKey(o.text!));
      expect(new Set(keys).size).toBe(4);
      const truth = (
        await pg.query<{ id: string }>(
          `SELECT snapshot->'state'->'current'->>'learningItemId' AS id FROM assessment_sessions WHERE assessment_session_id = $1`,
          [s.assessment_session_id],
        )
      ).rows[0]!.id;
      const step = await answerAssessment(deps, {
        authSubject: u.subject,
        sessionId: s.assessment_session_id,
        idempotencyKey: `k${++k}`,
        body: {
          question_token: q.question_token,
          expected_state_version: s.state_version,
          selected_option_id: truth,
        },
      });
      if (!step.ok) throw new Error(step.code);
      s = AssessmentStep.parse(step.body);
    }
    expect(s.state).toBe('completed');
    expect(s.result!.green_count).toBe(shown);
    expect(shown).toBeGreaterThanOrEqual(18);
  }, 120_000);
});
