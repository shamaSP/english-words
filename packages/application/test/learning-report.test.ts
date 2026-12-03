/**
 * D-53: звіт тестування `ops/metrics/learning-report.sql` на справжній схемі (PGlite) і справжніх командах навчання.
 * Перевіряє: SQL виконується, групи з < 3 учнів зводяться в «Інші», рядок «Усього», частка зарахованого вибору слів,
 * D1-повернення. Лише синтетичні акаунти.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PGlite } from '@electric-sql/pglite';
import type { EnrichedItem, Taxonomy } from '@ew/content-tools/enrich';
import { seedStatements } from '@ew/content-tools/seed-stage1';
import { createBaselineDb } from '@ew/db';
import type { SqlClient } from '@ew/db/sql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createLearningBlock,
  createProfile,
  ensureSelfContext,
  recordBlockRecall,
  uuidv7,
} from '../src';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const DAY = 86_400_000;
// Звіт рахує вікна від now() бази; дії — вчора й сьогодні, щоб D1 уже настав.
const T0 = Date.now() - DAY;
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
    publishedAt: new Date(T0 - DAY).toISOString(),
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
  const s = `report_user_${++seq}`;
  const p = await createProfile(
    { ...deps, providerUsername: async () => `report_${seq}` },
    {
      authSubject: s,
      idempotencyKey: `p-${seq}`,
      body: { role: 'student', birth_year: 2000, profile_timezone: 'UTC' },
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
  return { subject: s, block: b.body };
}

async function report(days = 7): Promise<Record<string, string>[]> {
  const text = readFileSync(join(root, 'ops/metrics/learning-report.sql'), 'utf8')
    .replace(/^BEGIN TRANSACTION READ ONLY;$/m, '')
    .replace(/^COMMIT;$/m, '')
    .replaceAll(':days', String(days));
  const r = await pg.query<Record<string, unknown>>(text);
  return r.rows.map((row) =>
    Object.fromEntries(Object.entries(row).map(([k, v]) => [k, String(v)])),
  );
}

describe('ops/metrics/learning-report.sql (D-53)', () => {
  it('агреговано по групах: < 3 учнів — «Інші»; вибір слів і D1 рахуються', async () => {
    const a = await student();
    const b = await student();
    expect((await report()).map((r) => r['Група'])).toEqual(['Інші (групи < 3 учнів)', 'Усього']);
    const c = await student();
    // Вибір слів: a — зараховано, b — ні.
    const ids = (u: typeof a) => u.block.items.map((i) => i.learning_item_id);
    for (const [u, sel, k] of [
      [a, ids(a), 'ra'],
      [b, ids(b).slice(0, 4), 'rb'],
    ] as const) {
      const r = await recordBlockRecall(deps, {
        authSubject: u.subject,
        blockId: u.block.block_id,
        idempotencyKey: k,
        body: { game_id: 'GAME-03', selected_learning_item_ids: sel },
      });
      expect(r.ok).toBe(true);
    }
    // c повертається наступного дня.
    clock = T0 + DAY;
    const r2 = await recordBlockRecall(deps, {
      authSubject: c.subject,
      blockId: c.block.block_id,
      idempotencyKey: 'rc',
      body: { game_id: 'GAME-01', selected_learning_item_ids: ids(c) },
    });
    expect(r2.ok).toBe(true);
    const rows = await report();
    expect(rows.map((r) => r['Група'])).toEqual(['Самостійно', 'Усього']);
    expect(rows[0]).toMatchObject({
      Учнів: '3',
      Активні: '3',
      'Слів почато (сер.)': '5',
      'Вибір слів': '67 % з 3',
      Повторення: '0 % з 3',
      Забуто: '0',
    });
    // Перший день — учора: D1 настав для всіх трьох, повернувся один.
    expect(rows[0]!.D1).toBe('33 % з 3');
    expect(rows[0]!.D7).toBe('—');
    // Жодних імен чи ідентифікаторів у звіті.
    const flat = JSON.stringify(rows);
    expect(flat).not.toMatch(/report_|[0-9a-f]{8}-[0-9a-f]{4}-/);
  });
});
