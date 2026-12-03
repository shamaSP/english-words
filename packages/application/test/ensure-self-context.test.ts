/** ensureSelfContext на PGlite (Arch F.1, ТЗ §5, §7.6.1, TV-28, CONFLICTS N-18). Лише синтетичні дані. */
import type { PGlite } from '@electric-sql/pglite';
import { LearningContext } from '@ew/contracts';
import { createBaselineDb } from '@ew/db';
import type { SqlClient } from '@ew/db/sql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createProfile, ensureSelfContext, getMe, uuidv7 } from '../src';

const T0 = Date.UTC(2026, 10, 5, 13);
let pg: PGlite;
let sql: SqlClient;
beforeAll(async () => {
  pg = await createBaselineDb();
  sql = { query: async (text, params) => (await pg.query(text, params)).rows as never[] };
});
afterAll(() => pg.close());

const deps = {
  get sql() {
    return sql;
  },
  now: () => T0,
  newId: () => uuidv7(T0),
};
let seq = 0;
async function user(role: 'student' | 'teacher' = 'student') {
  const s = `user_ctx_${++seq}`;
  const r = await createProfile(
    { ...deps, providerUsername: async () => `ctx_${seq}` },
    {
      authSubject: s,
      idempotencyKey: `prof-key-${seq}`,
      body:
        role === 'student'
          ? { role, birth_year: 2017, profile_timezone: 'Europe/Kyiv' }
          : { role, profile_timezone: 'Europe/Kyiv' },
    },
  );
  if (!r.ok) throw new Error(r.code);
  return s;
}
const check = (a: boolean[], b?: boolean[]) => ({
  literacy_check: { step_a: a, ...(b ? { step_b: b } : {}) },
});
const n = async (q: string, p: unknown[]) =>
  Number((await pg.query<{ n: number }>(q, p)).rows[0].n);

describe('ensureSelfContext', () => {
  it('TV-28: A 3/3, B 1/3 → 201 emerging_reader; events; last_active set; no learning/progress rows', async () => {
    const s = await user();
    const r = await ensureSelfContext(deps, {
      authSubject: s,
      idempotencyKey: 'self-key-001',
      body: check([true, true, true], [true, false, false]),
    });
    expect(r).toMatchObject({ ok: true, status: 201 });
    if (!r.ok) return;
    expect(LearningContext.parse(r.context)).toMatchObject({
      context_type: 'self',
      literacy_mode: 'emerging_reader',
      opened_stage: 1,
    });
    const ev = await pg.query<{ event_type: string; payload: Record<string, unknown> }>(
      `SELECT event_type, payload FROM domain_events WHERE context_id = $1 ORDER BY event_type`,
      [r.context.context_id],
    );
    expect(ev.rows.map((e) => e.event_type)).toEqual(['CONTEXT_CREATED', 'LITERACY_MODE_SET']);
    expect(ev.rows[1].payload).toMatchObject({
      mode: 'emerging_reader',
      source: 'self_capability_check',
      evidence: { stepACorrect: 3, stepBCorrect: 1 },
    });
    const me = await getMe({ sql }, s);
    expect(me.ok && me.profile.last_active_context_id).toBe(r.context.context_id);
    expect(me.ok && me.profile.state_version).toBe(2);
    expect(
      await n(`SELECT count(*) AS n FROM student_word_states WHERE context_id = $1`, [
        r.context.context_id,
      ]),
    ).toBe(0);
  });

  it('Step A < 2/3 → pre_reader without Step B (EC-LIT-003)', async () => {
    const s = await user();
    const r = await ensureSelfContext(deps, {
      authSubject: s,
      idempotencyKey: 'self-key-002',
      body: check([false, true, false]),
    });
    expect(r).toMatchObject({ ok: true, context: { literacy_mode: 'pre_reader' } });
  });

  it('Step A passed but Step B missing → VALIDATION_ERROR, nothing written', async () => {
    const s = await user();
    const r = await ensureSelfContext(deps, {
      authSubject: s,
      idempotencyKey: 'self-key-003',
      body: check([true, true, false]),
    });
    expect(r).toMatchObject({
      ok: false,
      code: 'VALIDATION_ERROR',
      details: { reason: 'step_b_required' },
    });
    expect(
      await n(
        `SELECT count(*) AS n FROM learning_contexts lc JOIN user_profiles u ON u.user_id = lc.student_id WHERE u.auth_subject = $1`,
        [s],
      ),
    ).toBe(0);
  });

  it('existing Self context → 200 unchanged, no new placement (ТЗ §5); replay keeps 201 body', async () => {
    const s = await user();
    const a = await ensureSelfContext(deps, {
      authSubject: s,
      idempotencyKey: 'self-key-004',
      body: check([true, true, true], [true, true, true]),
    });
    const replay = await ensureSelfContext(deps, {
      authSubject: s,
      idempotencyKey: 'self-key-004',
      body: check([true, true, true], [true, true, true]),
    });
    expect(replay).toMatchObject({ ok: true, status: 201, replayed: true });
    const b = await ensureSelfContext(deps, {
      authSubject: s,
      idempotencyKey: 'self-key-005',
      body: check([false, false, false]),
    });
    expect(b).toMatchObject({
      ok: true,
      status: 200,
      context: { literacy_mode: 'independent_reader' },
    });
    expect(a.ok && b.ok && b.context.context_id).toBe(a.ok && a.context.context_id);
    const reuse = await ensureSelfContext(deps, {
      authSubject: s,
      idempotencyKey: 'self-key-004',
      body: check([false, false, false]),
    });
    expect(reuse).toEqual({ ok: false, code: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD' });
  });

  it('concurrent requests → one Self context, one pair of events', async () => {
    const s = await user();
    const rs = await Promise.all(
      [1, 2, 3].map((i) =>
        ensureSelfContext(deps, {
          authSubject: s,
          idempotencyKey: `self-conc-${i}0`,
          body: check([false, false, false]),
        }),
      ),
    );
    expect(new Set(rs.map((r) => r.ok && r.context.context_id)).size).toBe(1);
    expect(
      await n(
        `SELECT count(*) AS n FROM domain_events e JOIN user_profiles u ON u.user_id = e.actor_user_id WHERE u.auth_subject = $1`,
        [s],
      ),
    ).toBe(2);
  });

  it('teacher → FORBIDDEN; no profile → RESOURCE_NOT_FOUND; bad body → VALIDATION_ERROR', async () => {
    const t = await user('teacher');
    expect(
      await ensureSelfContext(deps, {
        authSubject: t,
        idempotencyKey: 'self-key-006',
        body: check([true, true, true], [true, true, true]),
      }),
    ).toEqual({ ok: false, code: 'FORBIDDEN' });
    expect(
      await ensureSelfContext(deps, {
        authSubject: 'user_none',
        idempotencyKey: 'self-key-007',
        body: {},
      }),
    ).toEqual({ ok: false, code: 'RESOURCE_NOT_FOUND' });
    const s = await user();
    expect(
      await ensureSelfContext(deps, {
        authSubject: s,
        idempotencyKey: 'self-key-008',
        body: check([true, true]),
      }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' });
  });
});
