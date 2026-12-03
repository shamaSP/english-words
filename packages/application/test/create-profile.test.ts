/** createProfile на PGlite з baseline-схемою (ERRATA E-09, D-14, ADR-0007). Лише синтетичні дані. */
import type { PGlite } from '@electric-sql/pglite';
import { Uuid, UserProfile } from '@ew/contracts';
import { createBaselineDb } from '@ew/db';
import type { SqlClient } from '@ew/db/sql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type CreateProfileDeps, createProfile, getMe, uuidv7 } from '../src';

const T0 = Date.UTC(2026, 10, 5, 12);
let pg: PGlite;
let sql: SqlClient;
beforeAll(async () => {
  pg = await createBaselineDb();
  sql = { query: async (text, params) => (await pg.query(text, params)).rows as never[] };
});
afterAll(() => pg.close());

let seq = 0;
const subject = () => `user_test_${++seq}`;
const deps = (usernames: Record<string, string | null> = {}): CreateProfileDeps => ({
  sql,
  now: () => T0,
  newId: () => uuidv7(T0),
  providerUsername: async (s) => (s in usernames ? usernames[s] : `kid_${s.split('_').pop()}`),
});
const student = { role: 'student', birth_year: 2016, profile_timezone: 'Europe/Kyiv' };
const count = async (q: string, p: unknown[]) =>
  Number((await pg.query<{ n: number }>(q, p)).rows[0].n);

describe('uuidv7', () => {
  it('is a valid UUIDv7 and time-ordered', () => {
    expect(Uuid.safeParse(uuidv7(T0)).success).toBe(true);
    expect(uuidv7(T0) < uuidv7(T0 + 1000)).toBe(true);
  });
});

describe('createProfile (ТЗ §3.1–3.2, Arch §11)', () => {
  it('student: 201, username from provider, profile readable via getMe', async () => {
    const s = subject();
    const r = await createProfile(deps(), {
      authSubject: s,
      idempotencyKey: 'key-00000001',
      body: student,
    });
    expect(r).toMatchObject({ ok: true, status: 201, replayed: false });
    if (!r.ok) return;
    expect(UserProfile.parse(r.profile)).toMatchObject({
      username: `kid_${seq}`,
      role: 'student',
      birth_year: 2016,
      teacher_status: null,
    });
    const me = await getMe({ sql }, s);
    expect(me.ok && me.profile).toEqual(r.profile);
  });

  it('teacher: Pending + one pending teacher application; birth year optional', async () => {
    const s = subject();
    const r = await createProfile(deps(), {
      authSubject: s,
      idempotencyKey: 'key-00000002',
      body: { role: 'teacher', profile_timezone: 'Europe/Kyiv', display_name: 'Олена Петрівна' },
    });
    expect(r).toMatchObject({
      ok: true,
      status: 201,
      profile: { role: 'teacher', teacher_status: 'pending', birth_year: null },
    });
    if (!r.ok) return;
    expect(
      await count(
        `SELECT count(*) AS n FROM teacher_applications WHERE user_id = $1 AND state = 'pending'`,
        [r.profile.user_id],
      ),
    ).toBe(1);
  });

  it('same key + same payload → replay of the first response; profile and application created once', async () => {
    const s = subject();
    const a = await createProfile(deps(), {
      authSubject: s,
      idempotencyKey: 'key-replay-1',
      body: student,
    });
    const b = await createProfile(deps(), {
      authSubject: s,
      idempotencyKey: 'key-replay-1',
      body: { ...student },
    });
    expect(b).toMatchObject({ ok: true, replayed: true });
    expect(a.ok && b.ok && b.profile.user_id).toBe(a.ok && a.profile.user_id);
    expect(
      await count(`SELECT count(*) AS n FROM user_profiles WHERE auth_subject = $1`, [s]),
    ).toBe(1);
  });

  it('same key + different payload → IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD', async () => {
    const s = subject();
    await createProfile(deps(), { authSubject: s, idempotencyKey: 'key-reuse-01', body: student });
    const r = await createProfile(deps(), {
      authSubject: s,
      idempotencyKey: 'key-reuse-01',
      body: { ...student, birth_year: 2015 },
    });
    expect(r).toEqual({ ok: false, code: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD' });
  });

  it('second registration with a new key returns the existing profile (200), never a second one', async () => {
    const s = subject();
    const a = await createProfile(deps(), {
      authSubject: s,
      idempotencyKey: 'key-first-01',
      body: student,
    });
    const b = await createProfile(deps(), {
      authSubject: s,
      idempotencyKey: 'key-second-1',
      body: { ...student, birth_year: 2012 },
    });
    expect(b).toMatchObject({ ok: true, status: 200, profile: { birth_year: 2016 } });
    expect(a.ok && b.ok && b.profile.user_id).toBe(a.ok && a.profile.user_id);
  });

  it('concurrent requests of one subject → exactly one profile', async () => {
    const s = subject();
    const rs = await Promise.all(
      [1, 2, 3].map((i) =>
        createProfile(deps(), { authSubject: s, idempotencyKey: `key-conc-${i}0`, body: student }),
      ),
    );
    expect(rs.every((r) => r.ok)).toBe(true);
    expect(new Set(rs.map((r) => r.ok && r.profile.user_id)).size).toBe(1);
    expect(
      await count(`SELECT count(*) AS n FROM user_profiles WHERE auth_subject = $1`, [s]),
    ).toBe(1);
  });

  it.each([
    [{ role: 'student', profile_timezone: 'Europe/Kyiv' }, 'birth_year'],
    [{ ...student, birth_year: 2031 }, 'birth_year'],
    [{ ...student, profile_timezone: 'Mars/Olympus' }, 'profile_timezone'],
    [{ ...student, role: 'admin' }, 'role'],
    [{ ...student, username: 'hacker' }, ''],
  ])('invalid body %j → VALIDATION_ERROR', async (body, field) => {
    const r = await createProfile(deps(), {
      authSubject: subject(),
      idempotencyKey: 'key-invalid',
      body,
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(r.details)).toContain(field);
  });

  it('provider username outside Arch §11.1 policy, or already taken → VALIDATION_ERROR, nothing written', async () => {
    const s1 = subject();
    const bad = await createProfile(deps({ [s1]: 'Оля' }), {
      authSubject: s1,
      idempotencyKey: 'key-badname',
      body: student,
    });
    expect(bad).toMatchObject({
      ok: false,
      code: 'VALIDATION_ERROR',
      details: { reason: 'provider_username_invalid' },
    });
    const s2 = subject();
    const s3 = subject();
    await createProfile(deps({ [s2]: 'same_name' }), {
      authSubject: s2,
      idempotencyKey: 'key-taken-1',
      body: student,
    });
    const taken = await createProfile(deps({ [s3]: 'same_name' }), {
      authSubject: s3,
      idempotencyKey: 'key-taken-2',
      body: student,
    });
    expect(taken).toMatchObject({ ok: false, details: { reason: 'username_taken' } });
    expect(
      await count(`SELECT count(*) AS n FROM user_profiles WHERE auth_subject = ANY($1)`, [
        [s1, s3],
      ]),
    ).toBe(0);
  });

  it('suspended existing profile → FORBIDDEN', async () => {
    const s = subject();
    await createProfile(deps(), { authSubject: s, idempotencyKey: 'key-susp-01', body: student });
    await pg.query(
      `UPDATE user_profiles SET account_status = 'suspended' WHERE auth_subject = $1`,
      [s],
    );
    expect(
      await createProfile(deps(), { authSubject: s, idempotencyKey: 'key-susp-02', body: student }),
    ).toEqual({ ok: false, code: 'FORBIDDEN' });
  });
});
