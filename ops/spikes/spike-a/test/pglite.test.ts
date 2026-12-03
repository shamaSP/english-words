/**
 * Сценарії Spike A на PGlite (той самий PostgreSQL 18, одне з'єднання): доводить коректність логіки й SQL.
 * Справжня конкурентність і Neon у workerd — scripts/run-workerd.mjs (workflow «Spike A»).
 */
import type { PGlite } from '@electric-sql/pglite';
import { createBaselineDb } from '@ew/db';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Db } from '../src/db';
import { runScenarios } from '../src/scenarios';

let pg: PGlite;
let db: Db;

beforeAll(async () => {
  pg = await createBaselineDb();
  db = {
    query: async (sql, params) => ({ rows: (await pg.query(sql, params)).rows as never[] }),
    tx: (fn) =>
      pg.transaction((t) =>
        fn({
          query: async (sql, params) => ({ rows: (await t.query(sql, params)).rows as never[] }),
        }),
      ),
  };
});

afterAll(() => pg.close());

it('all Spike A scenarios pass on PostgreSQL (PGlite)', async () => {
  const results = await runScenarios(db, `ci-${Date.now()}`);
  expect(results.filter((r) => !r.ok)).toEqual([]);
  expect(results).toHaveLength(7);
}, 60_000);

it('all Spike A scenarios pass with the Neon-HTTP command shape (single CTE statement)', async () => {
  const { answerPracticeHttp } = await import('../src/answer-practice-http');
  // Мінімальний адаптер: sql.query(text, params) → rows, як у Neon HTTP драйвера.
  const sql = {
    query: async (text: string, params: unknown[]) => (await pg.query(text, params)).rows,
  } as never;
  const results = await runScenarios(db, `ci-http-${Date.now()}`, undefined, (_db, c) =>
    answerPracticeHttp(sql, c),
  );
  expect(results.filter((r) => !r.ok)).toEqual([]);
}, 60_000);
