// @vitest-environment node
/**
 * /demo: той самий API (createApp) на PGlite без входу. Перевіряємо головний шлях учня:
 * профіль → Self-контекст (literacy) → прогрес → next-activity → блок з 5 слів (ТЗ §8.2, §20.8).
 */
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { demoFetch, passActiveBlock, prepare } from './server';

let db: PGlite;
let call: (
  path: string,
  body?: unknown,
) => Promise<{ status: number; json: Record<string, unknown> }>;

beforeAll(async () => {
  db = new PGlite();
  await prepare(db);
  const f = demoFetch(db);
  let n = 0;
  call = async (path, body) => {
    const res = await f(`http://demo.local${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        authorization: 'Bearer demo',
        'content-type': 'application/json',
        'idempotency-key': `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };
}, 60_000);
afterAll(() => db.close());

test('словник Stage 1 завантажено, а повторний prepare нічого не дублює', async () => {
  const before = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM categories');
  await prepare(db);
  const after = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM categories');
  expect(before.rows[0]!.n).toBeGreaterThan(0);
  expect(after.rows[0]!.n).toBe(before.rows[0]!.n);
});

test('учень без входу проходить профіль, literacy і отримує блок з 5 слів', async () => {
  expect((await call('/api/v1/me')).status).toBe(404);
  const me = await call('/api/v1/me', {
    role: 'student',
    birth_year: 2015,
    profile_timezone: 'Europe/Kyiv',
  });
  expect(me.status).toBe(201);
  const ctx = await call('/api/v1/contexts/self', {
    literacy_check: { step_a: [true, true, true], step_b: [true, true, true] },
  });
  expect([200, 201]).toContain(ctx.status);
  const id = ctx.json.context_id as string;

  expect((await call(`/api/v1/contexts/${id}/progress`)).status).toBe(200);
  // Вхідний контроль (ТЗ §10, ADR-0010): спершу він; учень, що не знає жодного слова, — 3 помилки й стоп.
  const gate = await call(`/api/v1/contexts/${id}/next-activity`);
  expect(gate.json.activity_type).toBe('assessment');
  let s = (await call(`/api/v1/contexts/${id}/assessment-sessions`, {})).json;
  expect(s.state).toBe('active');
  while (s.state === 'active') {
    const q = s.question as { question_token: string; options: { option_id: string }[] };
    const truth = await db.query<{ id: string }>(
      `SELECT snapshot->'state'->'current'->>'learningItemId' AS id FROM assessment_sessions
        WHERE assessment_session_id = $1`,
      [s.assessment_session_id],
    );
    const wrong = q.options.find((o) => o.option_id !== truth.rows[0]!.id)!.option_id;
    const r = await call(`/api/v1/assessment-sessions/${String(s.assessment_session_id)}/answers`, {
      question_token: q.question_token,
      expected_state_version: s.state_version,
      selected_option_id: wrong,
    });
    expect(r.status).toBe(200);
    s = r.json;
  }
  expect(s.state).toBe('completed');
  expect(s.result).toMatchObject({ placement_difficulty: 1, green_count: 0 });
  const next = await call(`/api/v1/contexts/${id}/next-activity`);
  expect(next.json.activity_type).toBe('new_block');
  const block = await call(`/api/v1/contexts/${id}/learning-blocks`, {
    expected_state_version: next.json.state_version,
  });
  expect(block.status).toBe(201);
  expect((block.json.items as unknown[]).length).toBe(5);

  // Тестове скорочення: слова блоку → вивчені; дерево отримує 5 листків і відкривається наступний блок.
  expect(await passActiveBlock(db)).toBe(5);
  expect(await passActiveBlock(db)).toBe(0);
  const progress = await call(`/api/v1/contexts/${id}/progress`);
  expect(JSON.stringify(progress.json)).toContain('"green":5');
  const after = await call(`/api/v1/contexts/${id}/next-activity`);
  expect(after.json.activity_type).toBe('new_block');
  const second = await call(`/api/v1/contexts/${id}/learning-blocks`, {
    expected_state_version: after.json.state_version,
  });
  expect(second.status).toBe(201);
  const gi = await call(`/api/v1/contexts/${id}/game-input`);
  expect(
    (gi.json.block_items as unknown[]).length + (gi.json.known_items as unknown[]).length,
  ).toBe(10);
}, 60_000);
