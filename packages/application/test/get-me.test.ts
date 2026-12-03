/** getMe на справжньому PostgreSQL (PGlite) з baseline-схемою. Лише синтетичні профілі. */
import type { PGlite } from '@electric-sql/pglite';
import { UserProfile } from '@ew/contracts';
import { createBaselineDb } from '@ew/db';
import type { SqlClient } from '@ew/db/sql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getMe } from '../src';

let pg: PGlite;
let sql: SqlClient;
beforeAll(async () => {
  pg = await createBaselineDb();
  sql = { query: async (text, params) => (await pg.query(text, params)).rows as never[] };
});
afterAll(() => pg.close());

/** UUIDv7 (ТЗ v1.2 §20.1) для фікстур. */
function uuidv7(ms = Date.now()): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  for (let i = 0; i < 6; i++) b[i] = Math.floor(ms / 2 ** (8 * (5 - i))) & 0xff;
  b[6] = (b[6] & 0x0f) | 0x70;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

async function profile(cols: Record<string, unknown> = {}) {
  const userId = uuidv7();
  const subject = `user_${userId.slice(-12)}`;
  const row = {
    user_id: userId,
    auth_subject: subject,
    username: `kid_${userId.slice(-6)}`,
    username_norm: `kid_${userId.slice(-6)}`,
    role: 'student',
    birth_year: 2016,
    profile_timezone: 'Europe/Kyiv',
    created_at: '2026-11-05T10:00:00Z',
    updated_at: '2026-11-05T10:00:00Z',
    ...cols,
  };
  const keys = Object.keys(row);
  await pg.query(
    `INSERT INTO user_profiles (${keys.join(',')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(',')})`,
    Object.values(row),
  );
  return { userId, subject };
}

describe('getMe (Arch v1.4 F.1, §11; ТЗ v1.2 §3)', () => {
  it('active student → UserProfile from DB, contract-valid, no auth_subject', async () => {
    const { userId, subject } = await profile();
    const r = await getMe({ sql }, subject);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(UserProfile.parse(r.profile)).toEqual(r.profile);
    expect(r.profile).toMatchObject({
      user_id: userId,
      role: 'student',
      birth_year: 2016,
      teacher_status: null,
      email: null,
      email_verified: false,
      state_version: 1,
    });
    expect(JSON.stringify(r.profile)).not.toContain(subject);
  });

  it('pending teacher is returned with its teacher_status (role from DB, not provider)', async () => {
    const { subject } = await profile({
      role: 'teacher',
      teacher_status: 'pending',
      birth_year: null,
    });
    const r = await getMe({ sql }, subject);
    expect(r.ok && r.profile.teacher_status).toBe('pending');
  });

  it('unknown subject → RESOURCE_NOT_FOUND', async () => {
    expect(await getMe({ sql }, 'user_nobody')).toEqual({ ok: false, code: 'RESOURCE_NOT_FOUND' });
  });

  it('suspended → FORBIDDEN (ТЗ §3.3)', async () => {
    const { subject } = await profile({ account_status: 'suspended' });
    expect(await getMe({ sql }, subject)).toEqual({ ok: false, code: 'FORBIDDEN' });
  });

  it('deleted or anonymized → RESOURCE_NOT_FOUND', async () => {
    const a = await profile({ deleted_at: '2026-11-05T11:00:00Z' });
    const b = await profile({ anonymized_at: '2026-11-05T11:00:00Z' });
    expect(await getMe({ sql }, a.subject)).toEqual({ ok: false, code: 'RESOURCE_NOT_FOUND' });
    expect(await getMe({ sql }, b.subject)).toEqual({ ok: false, code: 'RESOURCE_NOT_FOUND' });
  });
});
