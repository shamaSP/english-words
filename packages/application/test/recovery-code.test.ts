/** Recovery-код на PGlite з baseline-схемою (ERRATA E-10, ADR-0008; ТЗ §3.1, INV-039). Лише синтетичні дані. */
import type { PGlite } from '@electric-sql/pglite';
import { RecoveryCodeIssued, RecoveryRedeemed } from '@ew/contracts/recovery';
import { createBaselineDb } from '@ew/db';
import type { SqlClient } from '@ew/db/sql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createProfile,
  type IssueRecoveryCodeDeps,
  issueRecoveryCode,
  RECOVERY_RATE_LIMIT,
  type RecoveryCodes,
  type RedeemRecoveryCodeDeps,
  redeemRecoveryCode,
  uuidv7,
} from '../src';

const T0 = Date.UTC(2026, 10, 5, 12);
let pg: PGlite;
let sql: SqlClient;
beforeAll(async () => {
  pg = await createBaselineDb();
  sql = { query: async (text, params) => (await pg.query(text, params)).rows as never[] };
});
afterAll(() => pg.close());

// Детерміновані «коди» у форматі Crockford Base32 (26 символів), hash — як у @ew/auth (префікс + SHA-256).
let codeSeq = 0;
const ALPH = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const codes: RecoveryCodes = {
  generate() {
    let n = ++codeSeq;
    let raw = '';
    for (let i = 0; i < 26; i++) {
      raw = ALPH[n % 32] + raw;
      n = Math.floor(n / 32);
    }
    return raw.match(/.{1,4}/g)!.join('-');
  },
  async hash(input) {
    const s = input.toUpperCase().replace(/[\s-]/g, '');
    if (s.length !== 26) return null;
    const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`t:${s}`));
    return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
  },
};

let now = T0;
const issueDeps = (): IssueRecoveryCodeDeps => ({
  sql,
  now: () => now,
  newId: () => uuidv7(now),
  codes,
});
const setPw: { calls: string[]; next: 'ok' | 'rejected' | 'not_found' | 'throw' } = {
  calls: [],
  next: 'ok',
};
const redeemDeps = (): RedeemRecoveryCodeDeps => ({
  sql,
  now: () => now,
  newId: () => uuidv7(now),
  codes,
  setProviderPassword: async (subject) => {
    setPw.calls.push(subject);
    if (setPw.next === 'throw') throw new Error('provider down');
    return setPw.next;
  },
});

let seq = 0;
async function newStudent(role: 'student' | 'teacher' = 'student') {
  const s = `user_rc_${++seq}`;
  const r = await createProfile(
    {
      sql,
      now: () => now,
      newId: () => uuidv7(now),
      providerUsername: async () => `rc_kid_${seq}`,
    },
    {
      authSubject: s,
      idempotencyKey: `create-${seq}-key`,
      body: { role, birth_year: 2015, profile_timezone: 'Europe/Kyiv' },
    },
  );
  if (!r.ok) throw new Error('profile');
  return { subject: s, username: r.profile.username, userId: r.profile.user_id };
}
const issue = (subject: string, key: string) =>
  issueRecoveryCode(issueDeps(), { authSubject: subject, idempotencyKey: key, body: {} });
const redeem = (username: string, code: string, pw = 'n3w-Pass-word') =>
  redeemRecoveryCode(redeemDeps(), {
    body: { username, recovery_code: code, new_password: pw },
  });
const activeCodes = async (userId: string) =>
  Number(
    (
      await pg.query<{ n: number }>(
        `SELECT count(*)::int n FROM recovery_methods WHERE user_id=$1 AND used_at IS NULL AND revoked_at IS NULL`,
        [userId],
      )
    ).rows[0].n,
  );

describe('issueRecoveryCode (ТЗ §3.1, INV-039)', () => {
  it('returns the plaintext once; DB stores only the hash; audit has no secret', async () => {
    const u = await newStudent();
    const r = await issue(u.subject, 'issue-key-0001');
    expect(r).toMatchObject({ ok: true, status: 201, replayed: false });
    if (!r.ok) return;
    const body = RecoveryCodeIssued.parse(r.body);
    expect(body.recovery_code).toMatch(/^[0-9A-Z]{4}-/);
    const all = JSON.stringify([
      (await pg.query('SELECT * FROM recovery_methods')).rows,
      (await pg.query('SELECT * FROM audit_events')).rows,
      (await pg.query('SELECT * FROM idempotency_records')).rows,
    ]);
    expect(all).not.toContain(body.recovery_code!);
    expect(all).not.toContain(body.recovery_code!.replace(/-/g, ''));
    expect(await activeCodes(u.userId)).toBe(1);
  });

  it('replay with the same key → same id, recovery_code null (secret is never stored)', async () => {
    const u = await newStudent();
    const a = await issue(u.subject, 'issue-key-0002');
    const b = await issue(u.subject, 'issue-key-0002');
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(b.replayed).toBe(true);
    expect(b.body.recovery_method_id).toBe(a.body.recovery_method_id);
    expect(b.body.recovery_code).toBeNull();
    expect(await activeCodes(u.userId)).toBe(1);
  });

  it('regeneration atomically revokes the previous unused code', async () => {
    const u = await newStudent();
    const a = await issue(u.subject, 'issue-key-0003');
    now += 1000;
    const b = await issue(u.subject, 'issue-key-0004');
    expect(await activeCodes(u.userId)).toBe(1);
    if (!a.ok || !b.ok) throw new Error('issue');
    // Старий код більше не працює, новий — працює.
    expect(await redeem(u.username, a.body.recovery_code!)).toMatchObject({ ok: false });
    expect(await redeem(u.username, b.body.recovery_code!)).toMatchObject({ ok: true });
  });

  it('teacher → FORBIDDEN; no profile → RESOURCE_NOT_FOUND', async () => {
    const t = await newStudent('teacher');
    expect(await issue(t.subject, 'issue-key-0005')).toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    });
    expect(await issue('user_nobody', 'issue-key-0006')).toMatchObject({
      ok: false,
      code: 'RESOURCE_NOT_FOUND',
    });
  });
});

describe('redeemRecoveryCode (ТЗ §3.1, INV-039, ADR-0004 vectors 3 and 5)', () => {
  it('one-time: success sets the provider password and issues a new code; reuse → rejected', async () => {
    const u = await newStudent();
    const r = await issue(u.subject, 'issue-key-0101');
    if (!r.ok) throw new Error('issue');
    setPw.next = 'ok';
    setPw.calls = [];
    const ok = await redeem(u.username.toUpperCase(), r.body.recovery_code!.toLowerCase());
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(RecoveryRedeemed.parse(ok.body).recovery_code).not.toBe(r.body.recovery_code);
    expect(setPw.calls).toEqual([u.subject]);
    expect(await activeCodes(u.userId)).toBe(1);
    expect(await redeem(u.username, r.body.recovery_code!)).toEqual({
      ok: false,
      code: 'VALIDATION_ERROR',
      details: { reason: 'recovery_rejected' },
    });
    // Новий код працює.
    expect(await redeem(u.username, ok.body.recovery_code!)).toMatchObject({ ok: true });
  });

  it('unknown user and wrong code give the identical answer (no enumeration)', async () => {
    const u = await newStudent();
    await issue(u.subject, 'issue-key-0102');
    const wrong = await redeem(u.username, codes.generate());
    const nobody = await redeem('no_such_user', codes.generate());
    const garbage = await redeem(u.username, 'not a code');
    expect(wrong).toEqual(nobody);
    expect(garbage).toEqual(nobody);
  });

  it('weak password rejected by the provider → code is NOT spent, and not counted as a failure', async () => {
    const u = await newStudent();
    const r = await issue(u.subject, 'issue-key-0103');
    if (!r.ok) throw new Error('issue');
    setPw.next = 'rejected';
    expect(await redeem(u.username, r.body.recovery_code!, 'password')).toEqual({
      ok: false,
      code: 'VALIDATION_ERROR',
      details: { fields: ['new_password'], reason: 'password_rejected' },
    });
    expect(await activeCodes(u.userId)).toBe(1);
    setPw.next = 'ok';
    expect(await redeem(u.username, r.body.recovery_code!)).toMatchObject({ ok: true });
  });

  it('provider outage → code returned to circulation, error propagates (503)', async () => {
    const u = await newStudent();
    const r = await issue(u.subject, 'issue-key-0104');
    if (!r.ok) throw new Error('issue');
    setPw.next = 'throw';
    await expect(redeem(u.username, r.body.recovery_code!)).rejects.toThrow('provider down');
    expect(await activeCodes(u.userId)).toBe(1);
    setPw.next = 'ok';
  });

  it('rate limit: after N rejected attempts per account → RATE_LIMITED even with the right code', async () => {
    const u = await newStudent();
    const r = await issue(u.subject, 'issue-key-0105');
    if (!r.ok) throw new Error('issue');
    for (let i = 0; i < RECOVERY_RATE_LIMIT.perAccount; i++) {
      expect(await redeem(u.username, codes.generate())).toMatchObject({
        code: 'VALIDATION_ERROR',
      });
    }
    expect(await redeem(u.username, r.body.recovery_code!)).toMatchObject({
      ok: false,
      code: 'RATE_LIMITED',
    });
    // Ключ — hash username, не сам username.
    const meta = JSON.stringify(
      (
        await pg.query(
          `SELECT metadata FROM audit_events WHERE action LIKE 'recovery_code.redeem%'`,
        )
      ).rows,
    );
    expect(meta).not.toContain(u.username);
    // Після вікна — знову можна.
    now += RECOVERY_RATE_LIMIT.windowMinutes * 60_000 + 1000;
    expect(await redeem(u.username, r.body.recovery_code!)).toMatchObject({ ok: true });
  });

  it('suspended student cannot redeem (same generic answer)', async () => {
    const u = await newStudent();
    const r = await issue(u.subject, 'issue-key-0106');
    if (!r.ok) throw new Error('issue');
    await pg.query(`UPDATE user_profiles SET account_status='suspended' WHERE user_id=$1`, [
      u.userId,
    ]);
    expect(await redeem(u.username, r.body.recovery_code!)).toMatchObject({
      details: { reason: 'recovery_rejected' },
    });
  });
});
