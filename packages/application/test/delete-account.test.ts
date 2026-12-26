/**
 * Видалення акаунта учня: `ops/privacy/delete-account.sql` на справжній схемі (PGlite) і справжніх командах
 * застосунку (ТЗ v1.2 §28.1–28.2). Лише синтетичні акаунти.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PGlite } from '@electric-sql/pglite';
import {
  type ClassConfig,
  classIdFor,
  classSetupSql,
  joinCredentialSeed,
} from '@ew/content-tools/class-setup';
import type { EnrichedItem, Taxonomy } from '@ew/content-tools/enrich';
import { seedStatements } from '@ew/content-tools/seed-stage1';
import { createBaselineDb } from '@ew/db';
import type { SqlClient } from '@ew/db/sql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createLearningBlock,
  createProfile,
  generateJoinToken,
  getMe,
  getTeacherClassAnalytics,
  issueRecoveryCode,
  joinClass,
  listTeacherClasses,
  type RecoveryCodes,
  redeemRecoveryCode,
  uuidv7,
} from '../src';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const T0 = Date.UTC(2026, 11, 25, 12);
const KEY = { version: 'v1', keyB64: Buffer.alloc(32, 7).toString('base64') };
const cfg = JSON.parse(read('content/classes/d21-designers.json')) as ClassConfig;
const classId = classIdFor(cfg);

let pg: PGlite;
let sql: SqlClient;
let teacher = '';
let token = '';
const deps = {
  get sql() {
    return sql;
  },
  now: () => T0,
  newId: () => uuidv7(T0),
  joinKeys: () => ({ current: KEY, byVersion: (v: string) => (v === 'v1' ? KEY : null) }),
};
const codes: RecoveryCodes = {
  generate: () => 'ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-23',
  hash: async (input) => `hash:${input}`,
};

let seq = 0;
async function profile(role: 'student' | 'teacher', username: string) {
  const authSubject = `user_del${String(++seq).padStart(4, '0')}x`;
  const r = await createProfile(
    { ...deps, providerUsername: async () => username },
    {
      authSubject,
      idempotencyKey: `del-prof-${seq}`,
      body:
        role === 'student'
          ? { role, birth_year: 1999, profile_timezone: 'Europe/Kyiv' }
          : { role, profile_timezone: 'Europe/Kyiv', display_name: 'Тест Викладач' },
    },
  );
  if (!r.ok) throw new Error(r.code);
  return { authSubject, userId: r.profile.user_id };
}

/** Учень у класі: вступ за посиланням, код відновлення, невдале відновлення, блок слів, відповідь із набраним текстом. */
async function activeStudent(username: string) {
  const s = await profile('student', username);
  const joined = await joinClass(deps, {
    authSubject: s.authSubject,
    idempotencyKey: `del-join-${seq}`,
    body: { join_token: token },
  });
  if (!joined.ok || !joined.body.context) throw new Error('join failed');
  const contextId = joined.body.context.context_id;
  const issued = await issueRecoveryCode(
    { ...deps, codes },
    { authSubject: s.authSubject, idempotencyKey: `del-code-${seq}`, body: {} },
  );
  if (!issued.ok) throw new Error(issued.code);
  await redeemRecoveryCode(
    { ...deps, codes, setProviderPassword: async () => 'ok' },
    { body: { username, recovery_code: 'WRONG-CODE', new_password: 'synthetic-pass-1' } },
  );
  const block = await createLearningBlock(deps, {
    authSubject: s.authSubject,
    contextId,
    idempotencyKey: `del-block-${seq}`,
    body: { expected_state_version: joined.body.context.state_version },
  });
  if (!block.ok) throw new Error(block.code);
  await pg.query(
    `WITH i AS (SELECT learning_item_id, content_version_id FROM learning_block_items b JOIN learning_blocks l USING (block_id)
                 WHERE l.context_id = $1 LIMIT 1),
      r AS (INSERT INTO practice_reviews (practice_review_id, context_id, learning_item_id, content_version_id, review_kind,
              state, activity_snapshot, started_at, expires_at)
            SELECT gen_random_uuid(), $1, i.*, 'due_review', 'completed', '{}', now(), now() FROM i RETURNING *)
     INSERT INTO answer_events (answer_event_id, context_id, learning_item_id, content_version_id, practice_review_id,
       source_kind, question_token, exercise_type, raw_answer, correctness, timer_mode, created_at)
     SELECT gen_random_uuid(), $1, learning_item_id, content_version_id, practice_review_id, 'practice', gen_random_uuid(),
       'typing', '{"typed_text":"my secret"}', 'incorrect', 'adaptive', now() FROM r`,
    [contextId],
  );
  return { ...s, username, contextId };
}

const script = read('ops/privacy/delete-account.sql');
/** Ті самі параметри, що передає delete-account.sh; psql підставляє :'x' як рядковий літерал. */
async function runDeletion(userId: string) {
  const vars: Record<string, string> = {
    user_id: userId,
    request_id: randomUUID(),
    audit_id: randomUUID(),
    hmac: `hmac-${userId}`,
    tombstone_ref: `owner-journal:hmac-${userId}`,
    policy_version: 'test-policy',
  };
  const text = script.replace(/:'(\w+)'/g, (_, k: string) => {
    const v = vars[k];
    if (v === undefined) throw new Error(`unknown psql variable ${k}`);
    return `'${v.replace(/'/g, "''")}'`;
  });
  try {
    const res = await pg.exec(text);
    return res.flatMap((r) => r.rows as Record<string, unknown>[]).find((r) => r.result === 'done');
  } catch (e) {
    await pg.exec('ROLLBACK');
    throw e;
  }
}
const one = async (q: string, params: unknown[] = []) =>
  (await pg.query<Record<string, unknown>>(q, params)).rows[0]!;

/** Увесь вміст бази як текст: чи лишилося десь значення. */
async function tablesContaining(needle: string): Promise<string[]> {
  const t = await pg.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
  );
  const hit: string[] = [];
  for (const { table_name } of t.rows) {
    const r = await one(
      `SELECT count(*)::int AS n FROM "${table_name}" x WHERE strpos(x::text, $1) > 0`,
      [needle],
    );
    if (Number(r.n) > 0) hit.push(table_name);
  }
  return hit.sort();
}

beforeAll(async () => {
  pg = await createBaselineDb();
  sql = { query: async (text, params) => (await pg.query(text, params)).rows as never[] };
  const taxonomy = JSON.parse(read('content/taxonomy/categories.v2.json')) as Taxonomy;
  const at = new Date(T0).toISOString();
  for (const b of ['006', '007', 'design-001']) {
    const items = JSON.parse(
      read(`content/enrichment/stage1/batch-${b}.enriched.json`),
    ) as EnrichedItem[];
    for (const s of seedStatements(items, taxonomy, { publishedAt: at, reason: 't', target: 't' }))
      await pg.exec(s);
  }
  teacher = (await profile('teacher', 'del_teacher')).authSubject;
  token = generateJoinToken();
  await pg.exec(
    classSetupSql(cfg, {
      teacherUsername: 'del_teacher',
      reason: 'test',
      now: at,
      credential: joinCredentialSeed(KEY.keyB64, token, randomUUID()),
    }),
  );
}, 300_000);
afterAll(() => pg.close());

describe('delete-account.sql (ТЗ §28.2 Deletion)', () => {
  it('removes everything that identifies the student and leaves the classmate untouched', async () => {
    const gone = await activeStudent('zoryana_test');
    const stays = await activeStudent('bohdan_test');
    // До видалення дані справді лежать у кількох місцях — інакше перевірка нижче нічого не доводить.
    expect(await tablesContaining(gone.username)).toEqual(['idempotency_records', 'user_profiles']);
    expect((await tablesContaining(gone.authSubject)).length).toBeGreaterThan(1);
    const key = await one(
      `SELECT count(*)::int AS n FROM audit_events WHERE metadata ? 'account_key'`,
    );
    expect(key.n).toBe(2);

    const before = await one(
      `SELECT row_to_json(p)::text AS j FROM user_profiles p WHERE user_id = $1`,
      [stays.userId],
    );
    expect(await runDeletion(gone.userId)).toMatchObject({ login_matches: '0' });

    for (const needle of [gone.username, gone.authSubject])
      expect(await tablesContaining(needle)).toEqual([]);
    expect(
      await one(
        `SELECT birth_year, display_name, email, profile_timezone, deleted_at IS NOT NULL AS deleted,
                anonymized_at IS NOT NULL AS anonymized FROM user_profiles WHERE user_id = $1`,
        [gone.userId],
      ),
    ).toEqual({
      birth_year: null,
      display_name: null,
      email: null,
      profile_timezone: 'UTC',
      deleted: true,
      anonymized: true,
    });
    expect(
      await one(
        `SELECT (SELECT count(*) FROM recovery_methods WHERE user_id = $1)::int AS codes,
                (SELECT count(*) FROM answer_events WHERE context_id = $2 AND raw_answer IS NOT NULL)::int AS typed,
                (SELECT count(*) FROM audit_events WHERE metadata ? 'account_key')::int AS keys,
                (SELECT status FROM learning_contexts WHERE context_id = $2) AS context,
                (SELECT state FROM class_memberships WHERE student_id = $1) AS membership,
                (SELECT status FROM privacy_deletion_requests WHERE user_id = $1) AS request`,
        [gone.userId, gone.contextId],
      ),
    ).toEqual({
      codes: 0,
      typed: 0,
      keys: 1,
      context: 'archived',
      membership: 'left',
      request: 'completed',
    });

    // Однокласник: профіль, код відновлення й відповідь ті самі.
    const after = await one(
      `SELECT row_to_json(p)::text AS j FROM user_profiles p WHERE user_id = $1`,
      [stays.userId],
    );
    expect(after).toEqual(before);
    expect(
      await one(
        `SELECT (SELECT count(*) FROM recovery_methods WHERE user_id = $1)::int AS codes,
                (SELECT count(*) FROM answer_events WHERE context_id = $2 AND raw_answer IS NOT NULL)::int AS typed`,
        [stays.userId, stays.contextId],
      ),
    ).toEqual({ codes: 1, typed: 1 });
  });

  it('the app treats the account as gone and the teacher no longer sees it', async () => {
    const s = await activeStudent('daryna_test');
    const seen = async () => {
      const r = await getTeacherClassAnalytics(deps, teacher, classId);
      if (!r.ok) throw new Error(r.code);
      return r.body.students.map((x) => x.username);
    };
    expect(await seen()).toContain('daryna_test');
    await runDeletion(s.userId);

    expect(await getMe(deps, s.authSubject)).toEqual({ ok: false, code: 'RESOURCE_NOT_FOUND' });
    expect(await seen()).toEqual(['bohdan_test']);
    const classes = await listTeacherClasses(deps, teacher);
    expect(classes.ok && classes.body.find((c) => c.class_id === classId)?.student_count).toBe(1);
  });

  it('the same login can register again as a new person without the old progress', async () => {
    const again = await profile('student', 'daryna_test');
    const r = await one(`SELECT count(*)::int AS n FROM learning_contexts WHERE student_id = $1`, [
      again.userId,
    ]);
    expect(r.n).toBe(0);
  });

  it('refuses a teacher, an unknown user and a second run, changing nothing', async () => {
    const t = await one(`SELECT user_id FROM user_profiles WHERE auth_subject = $1`, [teacher]);
    await expect(runDeletion(String(t.user_id))).rejects.toThrow(/only student accounts/);
    await expect(runDeletion(randomUUID())).rejects.toThrow(/not found/);
    const done = await one(`SELECT user_id FROM privacy_deletion_requests LIMIT 1`);
    await expect(runDeletion(String(done.user_id))).rejects.toThrow(/already anonymized/);
    expect(await tablesContaining('del_teacher')).toContain('user_profiles');
  });

  it('rolls back completely when the Clerk id is still stored somewhere', async () => {
    const s = await activeStudent('ostap_test');
    await pg.query(
      `INSERT INTO audit_events (audit_event_id, action, target_type, occurred_at, metadata)
       VALUES (gen_random_uuid(), 'test', 'user', now(), jsonb_build_object('subject', $1::text))`,
      [s.authSubject],
    );
    await expect(runDeletion(s.userId)).rejects.toThrow(
      /identity still present in audit_events.metadata/,
    );
    expect((await getMe(deps, s.authSubject)).ok).toBe(true);
  });
});
