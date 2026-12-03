/**
 * Перевірка baseline DDL (Architecture v1.4 Appendix E) на справжньому PostgreSQL (PGlite).
 * Перелік інваріантів — Arch v1.4 §29 acceptance (рядок «DB»): join credentials, state versions,
 * permanent question/interaction tokens, same-stage ContextStagePin FK, active TestCycle partial UNIQUE,
 * effective ConsentRecord partial UNIQUE, recovery-code lifecycle; плюс ТЗ v1.2 §4–5 (контексти, класи).
 */
import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createBaselineDb } from '../src/baseline';

let db: PGlite;
const now = new Date().toISOString();

beforeAll(async () => {
  db = await createBaselineDb();
});

afterAll(async () => {
  await db.close();
});

async function rejects(sql: string, params: unknown[] = []): Promise<string> {
  try {
    await db.query(sql, params);
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error(`Expected statement to be rejected: ${sql}`);
}

async function user(role: 'student' | 'teacher' | 'admin' = 'student'): Promise<string> {
  const id = randomUUID();
  await db.query(
    `INSERT INTO user_profiles (user_id, auth_subject, username, username_norm, role, teacher_status,
       profile_timezone, created_at, updated_at)
     VALUES ($1, $2, $3, $3, $4, $5, 'Europe/Kyiv', $6, $6)`,
    [id, `auth|${id}`, `u_${id.slice(0, 8)}`, role, role === 'teacher' ? 'active' : null, now],
  );
  return id;
}

async function klass(): Promise<string> {
  const id = randomUUID();
  await db.query(
    `INSERT INTO classes (class_id, teacher_id, name, class_timezone, enrollment_mode, status, created_at, updated_at)
     VALUES ($1, $2, 'Test class', 'Europe/Kyiv', 'approval', 'active', $3, $3)`,
    [id, await user('teacher'), now],
  );
  return id;
}

async function selfContext(studentId: string): Promise<string> {
  const id = randomUUID();
  await db.query(
    `INSERT INTO learning_contexts (context_id, student_id, context_type, literacy_mode, created_at, updated_at)
     VALUES ($1, $2, 'self', 'independent_reader', $3, $3)`,
    [id, studentId, now],
  );
  return id;
}

async function indexDef(name: string): Promise<string> {
  const r = await db.query<{ indexdef: string }>(
    `SELECT indexdef FROM pg_indexes WHERE indexname = $1`,
    [name],
  );
  expect(r.rows, `index ${name} exists`).toHaveLength(1);
  return r.rows[0].indexdef;
}

describe('baseline DDL applies', () => {
  it('creates all 64 tables on real PostgreSQL', async () => {
    const r = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'`,
    );
    expect(r.rows[0].n).toBe(64);
  });
});

describe('learning contexts and classes (ТЗ v1.2 §4–5)', () => {
  it('allows exactly one Self context per student', async () => {
    const s = await user();
    await selfContext(s);
    expect(
      await rejects(
        `INSERT INTO learning_contexts (context_id, student_id, context_type, literacy_mode, created_at, updated_at)
       VALUES ($1, $2, 'self', 'independent_reader', $3, $3)`,
        [randomUUID(), s, now],
      ),
    ).toMatch(/uq_student_self_context/);
  });

  it('forbids a Self context bound to a class', async () => {
    expect(
      await rejects(
        `INSERT INTO learning_contexts (context_id, student_id, context_type, class_id, literacy_mode, created_at, updated_at)
       VALUES ($1, $2, 'self', $3, 'independent_reader', $4, $4)`,
        [randomUUID(), await user(), await klass(), now],
      ),
    ).toMatch(/check/i);
  });

  it('allows at most one active real class membership per student', async () => {
    const s = await user();
    const insert = (classId: string) =>
      db.query(
        `INSERT INTO class_memberships (membership_id, class_id, student_id, state, joined_at)
         VALUES ($1, $2, $3, 'active', $4)`,
        [randomUUID(), classId, s, now],
      );
    await insert(await klass());
    await expect(insert(await klass())).rejects.toThrow(/uq_student_active_real_class/);
  });
});

describe('class join credentials (ТЗ v1.2 §4.2, Arch v1.4 App E)', () => {
  const insertCredential = (
    classId: string,
    status: string,
    ciphertext: Buffer | null,
    keyVersion: string | null,
  ) =>
    db.query(
      `INSERT INTO class_join_credentials (credential_id, class_id, token_hash, token_fingerprint, token_ciphertext,
         encryption_key_version, status, created_by, created_at)
       SELECT $1, $2, $3, $4, $5, $6, $7, teacher_id, $8 FROM classes WHERE class_id = $2`,
      [randomUUID(), classId, randomUUID(), randomUUID(), ciphertext, keyVersion, status, now],
    );

  it('requires ciphertext for an active credential', async () => {
    await expect(insertCredential(await klass(), 'active', null, null)).rejects.toThrow(/check/i);
  });

  it('requires ciphertext to be wiped once revoked', async () => {
    await expect(
      insertCredential(await klass(), 'revoked', Buffer.from('secret'), 'k1'),
    ).rejects.toThrow(/check/i);
  });

  it('allows only one active credential per class', async () => {
    const c = await klass();
    await insertCredential(c, 'active', Buffer.from('a'), 'k1');
    await expect(insertCredential(c, 'active', Buffer.from('b'), 'k1')).rejects.toThrow(
      /uq_class_active_join_credential/,
    );
  });
});

describe('recovery codes and consent (ТЗ v1.2 §3.1, §28)', () => {
  const insertCode = (userId: string, usedAt: string | null) =>
    db.query(
      `INSERT INTO recovery_methods (recovery_method_id, user_id, method_type, secret_hash, used_at, created_at)
       VALUES ($1, $2, 'recovery_code', 'hash', $3, $4)`,
      [randomUUID(), userId, usedAt, now],
    );

  it('keeps at most one unused recovery code, and a used one does not block regeneration', async () => {
    const u = await user();
    await insertCode(u, now); // already used
    await insertCode(u, null);
    await expect(insertCode(u, null)).rejects.toThrow(/uq_user_active_recovery_code/);
  });

  it('stores only a hash for a recovery code', async () => {
    expect(
      await rejects(
        `INSERT INTO recovery_methods (recovery_method_id, user_id, method_type, created_at)
       VALUES ($1, $2, 'recovery_code', $3)`,
        [randomUUID(), await user(), now],
      ),
    ).toMatch(/check/i);
  });

  it('allows one effective consent grant per user, policy version and scope', async () => {
    const u = await user();
    const grant = () =>
      db.query(
        `INSERT INTO consent_records (consent_record_id, user_id, policy_profile_version, consent_scope, status, recorded_at)
         VALUES ($1, $2, 'ua-2026-1', 'ordinary_learning', 'granted', $3)`,
        [randomUUID(), u, now],
      );
    await grant();
    await expect(grant()).rejects.toThrow(/uq_effective_consent_grant/);
  });
});

describe('Stage pins (ТЗ v1.2 §7.4: Stage 6 is final, pins only for Stage 1–5)', () => {
  async function coreSet(stage: number): Promise<string> {
    const id = randomUUID();
    await db.query(
      `INSERT INTO stage_core_set_versions (core_set_version_id, stage, version_no, status)
       VALUES ($1, $2, (SELECT coalesce(max(version_no), 0) + 1 FROM stage_core_set_versions WHERE stage = $2), 'published')`,
      [id, stage],
    );
    return id;
  }

  const pin = (contextId: string, stage: number, coreSetId: string) =>
    db.query(
      `INSERT INTO context_stage_pins (context_id, stage, stage_core_set_version_id, pinned_at) VALUES ($1, $2, $3, $4)`,
      [contextId, stage, coreSetId, now],
    );

  it('accepts a pin to a core set of the same stage', async () => {
    const ctx = await selfContext(await user());
    await pin(ctx, 1, await coreSet(1));
  });

  it('rejects a pin to a core set of another stage (composite FK)', async () => {
    const ctx = await selfContext(await user());
    await expect(pin(ctx, 2, await coreSet(1))).rejects.toThrow(/foreign key/i);
  });

  it('has no core sets and no pins for Stage 6', async () => {
    await expect(coreSet(6)).rejects.toThrow(/check/i);
    const ctx = await selfContext(await user());
    await expect(pin(ctx, 6, await coreSet(5))).rejects.toThrow(/check|foreign key/i);
  });
});

describe('formal evidence and progress keys (ТЗ v1.2 §20.15, §20.22)', () => {
  it('keeps question_token and interaction_token permanently unique', async () => {
    expect(await indexDef('answer_events_question_token_key')).toMatch(
      /UNIQUE.*\(question_token\)/,
    );
    expect(await indexDef('exposure_events_interaction_token_key')).toMatch(
      /UNIQUE.*\(interaction_token\)/,
    );
  });

  it('keys word state and FSRS memory by (context_id, learning_item_id)', async () => {
    expect(await indexDef('student_word_states_pkey')).toMatch(/\(context_id, learning_item_id\)/);
    expect(await indexDef('memory_states_pkey')).toMatch(/\(context_id, learning_item_id\)/);
  });

  it('allows one active TestCycle per item in a context and one published content version per item', async () => {
    expect(await indexDef('uq_active_test_cycle')).toMatch(
      /\(context_id, learning_item_id\) WHERE \(state = 'active'/,
    );
    expect(await indexDef('uq_learning_item_one_published')).toMatch(
      /WHERE \(content_status = 'published'/,
    );
  });

  it('carries optimistic state_version on mutable aggregates', async () => {
    const r = await db.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.columns
       WHERE table_schema = 'public' AND column_name = 'state_version' ORDER BY table_name`,
    );
    const tables = r.rows.map((x) => x.table_name);
    for (const t of [
      'student_word_states',
      'memory_states',
      'test_cycles',
      'learning_contexts',
      'classes',
      'class_memberships',
    ]) {
      expect(tables).toContain(t);
    }
  });
});
