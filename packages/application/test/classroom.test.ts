/**
 * Класи (ADR-0014, D-40, ТЗ §4–5) на PGlite: службове створення класу «Дизайнери Д-21» (class-setup), вступ учня
 * за посиланням без вибору ролі, класний контекст лише зі словами категорії класу, кабінет викладача, ротація
 * посилання. Лише синтетичні акаунти.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PGlite } from '@electric-sql/pglite';
import {
  type ClassConfig,
  classIdFor,
  classSetupSql,
  joinCredentialSeed,
  loadClassConfig,
} from '@ew/content-tools/class-setup';
import type { EnrichedItem, Taxonomy } from '@ew/content-tools/enrich';
import { seedStatements } from '@ew/content-tools/seed-stage1';
import {
  ClassWordList,
  ClassWordsChange,
  ContextSummaryList,
  JoinOutcome,
  TeacherClassList,
  WordListCheck,
} from '@ew/contracts/classes';
import { createBaselineDb } from '@ew/db';
import { readGameInput, readQueueCandidates } from '@ew/db/queries/learning';
import type { SqlClient } from '@ew/db/sql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createProfile,
  ensureSelfContext,
  generateJoinToken,
  getMe,
  checkTeacherWordList,
  getTeacherClassAnalytics,
  getTeacherClassWords,
  changeTeacherClassWords,
  createLearningBlock,
  joinClass,
  listContexts,
  listTeacherClasses,
  rotateClassJoinCredential,
  uuidv7,
} from '../src';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const T0 = Date.UTC(2026, 10, 26, 12);
const KEY = { version: 'v1', keyB64: Buffer.alloc(32, 7).toString('base64') };
let pg: PGlite;
let sql: SqlClient;
const cfg = JSON.parse(read('content/classes/d21-designers.json')) as ClassConfig;
const design = JSON.parse(
  read('content/enrichment/stage1/batch-design-001.enriched.json'),
) as EnrichedItem[];

beforeAll(async () => {
  pg = await createBaselineDb();
  sql = { query: async (text, params) => (await pg.query(text, params)).rows as never[] };
  const taxonomy = JSON.parse(read('content/taxonomy/categories.v2.json')) as Taxonomy;
  const at = new Date(T0).toISOString();
  // Основна база (частина) + новий пакет термінів класу.
  const base = ['006', '007'].flatMap(
    (b) => JSON.parse(read(`content/enrichment/stage1/batch-${b}.enriched.json`)) as EnrichedItem[],
  );
  for (const items of [base, design])
    for (const s of seedStatements(items, taxonomy, { publishedAt: at, reason: 't', target: 't' }))
      await pg.exec(s);
}, 300_000);
afterAll(() => pg.close());

const deps = {
  get sql() {
    return sql;
  },
  now: () => T0,
  newId: () => uuidv7(T0),
  joinKeys: () => ({ current: KEY, byVersion: (v: string) => (v === 'v1' ? KEY : null) }),
};
let seq = 0;
async function profile(role: 'student' | 'teacher', username: string, displayName?: string) {
  const s = `cls_subject_${++seq}`;
  const r = await createProfile(
    { ...deps, providerUsername: async () => username },
    {
      authSubject: s,
      idempotencyKey: `cls-prof-${seq}`,
      body:
        role === 'student'
          ? { role, birth_year: 2005, profile_timezone: 'Europe/Kyiv' }
          : { role, profile_timezone: 'Europe/Kyiv', display_name: displayName ?? null },
    },
  );
  if (!r.ok) throw new Error(r.code);
  return s;
}

let teacher = '';
let token = '';
const classId = classIdFor(cfg);

describe('class setup (ops, D-40)', () => {
  it('fails while the teacher has not registered', async () => {
    const sqlText = classSetupSql(cfg, {
      teacherUsername: 'shama_s',
      reason: 'test',
      now: new Date(T0).toISOString(),
      credential: null,
    });
    await expect(pg.exec(sqlText)).rejects.toThrow(/teacher shama_s not found/);
    await pg.exec('ROLLBACK');
  });

  it('pending teacher has no cabinet; setup activates him and creates the class with a link', async () => {
    teacher = await profile('teacher', 'shama_s', 'Шама Сергій');
    expect(await listTeacherClasses(deps, teacher)).toEqual({ ok: false, code: 'FORBIDDEN' });

    token = generateJoinToken();
    const sqlText = classSetupSql(cfg, {
      teacherUsername: 'Shama_S',
      reason: 'test: owner 26.11',
      now: new Date(T0).toISOString(),
      credential: joinCredentialSeed(KEY.keyB64, token, uuidv7(T0)),
    });
    await pg.exec(sqlText);
    await pg.exec(sqlText); // ідемпотентно: другий запуск нічого не дублює

    const me = await getMe({ sql }, teacher);
    expect(me.ok && me.profile.teacher_status).toBe('active');
    const r = await listTeacherClasses(deps, teacher);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    TeacherClassList.parse(r.body);
    expect(r.body).toHaveLength(1);
    const c = r.body[0];
    expect(c).toMatchObject({
      class_id: classId,
      name: 'Д-21',
      status: 'active',
      student_count: 0,
      categories: [{ slug: 'design', name_uk: 'Дизайн' }],
    });
    // Новий пакет + слова основної бази з пакетів 006–007, що є у списку класу.
    expect(c.word_count).toBeGreaterThan(design.length);
    expect(c.join_credential?.join_token).toBe(token);
    const n = await pg.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM class_join_credentials WHERE class_id = $1`,
      [classId],
    );
    expect(n.rows[0].n).toBe(1);
    const ev = await pg.query<{ event_type: string }>(
      `SELECT event_type FROM domain_events WHERE system_actor = 'ops:class-setup' ORDER BY event_type`,
    );
    expect(ev.rows.map((e) => e.event_type)).toEqual([
      'CLASS_CREATED',
      'JOIN_CREDENTIAL_ROTATED',
      'TEACHER_APPLICATION_DECIDED',
    ]);
  });
});

describe('second group with the same words and teacher (Д-11)', () => {
  it('words_from reuses the word list; both classes are in the cabinet with equal word counts', async () => {
    const d11 = await loadClassConfig(root, 'content/classes/d11-designers.json');
    expect(d11.existing_words).toEqual(cfg.existing_words);
    await pg.exec(
      classSetupSql(d11, {
        teacherUsername: 'shama_s',
        reason: 'test: owner 26.11 20:35',
        now: new Date(T0).toISOString(),
        credential: joinCredentialSeed(KEY.keyB64, generateJoinToken(), uuidv7(T0)),
      }),
    );
    const r = await listTeacherClasses(deps, teacher);
    if (!r.ok) throw new Error(r.code);
    expect(r.body.map((c) => c.name).sort()).toEqual(['Д-11', 'Д-21']);
    expect(r.body[0].word_count).toBe(r.body[1].word_count);
    expect(r.body.every((c) => c.join_credential?.join_token)).toBe(true);
    expect(new Set(r.body.map((c) => c.join_credential?.join_token)).size).toBe(2);
  });
});

describe('teacher bootstrap (owner 26.11 20:54)', () => {
  it('creates an active teacher profile for an existing Clerk account; rerun is a no-op', async () => {
    const other = { ...cfg, class_key: 'bootstrap-test', name: 'Тест bootstrap' };
    const sqlText = classSetupSql(other, {
      teacherUsername: 'owner_teacher',
      bootstrap: {
        userId: uuidv7(T0),
        authSubject: 'user_2bootstrapTestSubject',
        timezone: 'Europe/Kyiv',
      },
      reason: 'test',
      now: new Date(T0).toISOString(),
      credential: null,
    });
    await pg.exec(sqlText);
    await pg.exec(sqlText);
    const me = await getMe({ sql }, 'user_2bootstrapTestSubject');
    expect(me.ok && me.profile).toMatchObject({
      username: 'owner_teacher',
      role: 'teacher',
      teacher_status: 'active',
      display_name: 'Шама Сергій',
    });
    const r = await listTeacherClasses(deps, 'user_2bootstrapTestSubject');
    expect(r.ok && r.body.map((c) => c.name)).toEqual(['Тест bootstrap']);
  });
});

describe('joinClass (ТЗ §4.3, §5)', () => {
  let student = '';
  let contextId = '';

  it('student joins by link → active membership, class context with class words only, last_active', async () => {
    student = await profile('student', 'designer_1');
    const r = await joinClass(deps, {
      authSubject: student,
      idempotencyKey: 'join-key-0001',
      body: { join_token: token },
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    JoinOutcome.parse(r.body);
    expect(r.body).toMatchObject({
      outcome: 'active',
      class: { class_id: classId, name: 'Д-21', teacher_name: 'Шама Сергій' },
      context: { context_type: 'class', class_id: classId, literacy_mode: 'independent_reader' },
    });
    contextId = r.body.context!.context_id;
    const me = await getMe({ sql }, student);
    expect(me.ok && me.profile.last_active_context_id).toBe(contextId);

    const list = await listContexts({ sql }, student);
    expect(list.ok).toBe(true);
    if (!list.ok) return;
    ContextSummaryList.parse(list.body);
    expect(list.body).toEqual([
      expect.objectContaining({
        last_active: true,
        class: { class_id: classId, name: 'Д-21', teacher_name: 'Шама Сергій' },
      }),
    ]);

    // Окрема база: кандидати нових слів класу — лише з категорії design.
    const designCat = (
      await pg.query<{ category_id: string }>(
        `SELECT category_id FROM categories WHERE slug = 'design'`,
      )
    ).rows[0].category_id;
    const cands = await readQueueCandidates(sql, 1, contextId);
    expect(cands.length).toBe(
      (await listTeacherClasses(deps, teacher)).ok
        ? ((await listTeacherClasses(deps, teacher)) as { body: { word_count: number }[] }).body[0]
            .word_count
        : -1,
    );
    expect(cands.every((c) => c.category_ids.includes(designCat))).toBe(true);
    const extra = await readGameInput(sql, {
      contextId,
      blockId: null,
      openedStage: 1,
      knownLimit: 0,
      extraLimit: 500,
      timezone: 'Europe/Kyiv',
      now: new Date(T0).toISOString(),
    });
    const ids = new Set(cands.map((c) => c.learning_item_id));
    expect(extra.length).toBeGreaterThan(0);
    expect(extra.every((g) => ids.has(g.learning_item_id))).toBe(true);
  });

  it('Self context of another student still sees the whole dictionary', async () => {
    const s = await profile('student', 'self_kid');
    const ctx = await ensureSelfContext(deps, {
      authSubject: s,
      idempotencyKey: 'self-ctx-0001',
      body: { literacy_check: { step_a: [true, true, true], step_b: [true, true, true] } },
    });
    if (!ctx.ok) throw new Error(ctx.code);
    const all = await readQueueCandidates(sql, 1, ctx.context.context_id);
    const cls = await readQueueCandidates(sql, 1, contextId);
    expect(all.length).toBeGreaterThan(cls.length);
  });

  it('replay with the same key returns the same outcome; rejoin with a new key keeps one context', async () => {
    const a = await joinClass(deps, {
      authSubject: student,
      idempotencyKey: 'join-key-0001',
      body: { join_token: token },
    });
    expect(a).toMatchObject({ ok: true, replayed: true });
    const b = await joinClass(deps, {
      authSubject: student,
      idempotencyKey: 'join-key-0002',
      body: { join_token: token },
    });
    expect(b.ok && b.body.context?.context_id).toBe(contextId);
    const n = await pg.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM learning_contexts WHERE student_id = (SELECT user_id FROM user_profiles WHERE username = 'designer_1')`,
    );
    expect(n.rows[0].n).toBe(1);
  });

  it('unknown token → JOIN_CREDENTIAL_REVOKED; teacher cannot join as a student', async () => {
    const s = await profile('student', 'designer_2');
    expect(
      await joinClass(deps, {
        authSubject: s,
        idempotencyKey: 'join-key-0003',
        body: { join_token: generateJoinToken() },
      }),
    ).toMatchObject({ ok: false, code: 'JOIN_CREDENTIAL_REVOKED' });
    expect(
      await joinClass(deps, {
        authSubject: teacher,
        idempotencyKey: 'join-key-0004',
        body: { join_token: token },
      }),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN' });
  });

  it('rotation: new link works, the old one stops creating joins (ТЗ §4.2); analytics shows the class', async () => {
    const before = await listTeacherClasses(deps, teacher);
    if (!before.ok) throw new Error('teacher');
    const d21 = before.body.find((c) => c.class_id === classId)!;
    const r = await rotateClassJoinCredential(deps, {
      authSubject: teacher,
      classId,
      idempotencyKey: 'rotate-0001',
      body: { expected_state_version: d21.state_version },
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.body.join_token).not.toBe(token);
    const stale = await rotateClassJoinCredential(deps, {
      authSubject: teacher,
      classId,
      idempotencyKey: 'rotate-0002',
      body: { expected_state_version: d21.state_version },
    });
    expect(stale).toMatchObject({ ok: false, code: 'STATE_VERSION_CONFLICT' });

    const late = await profile('student', 'designer_3');
    expect(
      await joinClass(deps, {
        authSubject: late,
        idempotencyKey: 'join-key-0005',
        body: { join_token: token },
      }),
    ).toMatchObject({ ok: false, code: 'JOIN_CREDENTIAL_REVOKED' });
    expect(
      await joinClass(deps, {
        authSubject: late,
        idempotencyKey: 'join-key-0006',
        body: { join_token: r.body.join_token },
      }),
    ).toMatchObject({ ok: true });

    const after = await listTeacherClasses(deps, teacher);
    expect(
      after.ok && after.body.find((c) => c.class_id === classId)?.join_credential?.join_token,
    ).toBe(r.body.join_token);
    const cred = await pg.query<{ status: string; has_ct: boolean }>(
      `SELECT status, token_ciphertext IS NOT NULL AS has_ct FROM class_join_credentials WHERE class_id = $1 ORDER BY created_at, status`,
      [classId],
    );
    expect(cred.rows.filter((c) => c.status === 'active')).toHaveLength(1);
    expect(cred.rows.filter((c) => c.status === 'revoked').every((c) => !c.has_ct)).toBe(true);

    const a = await getTeacherClassAnalytics({ sql }, teacher, classId);
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    expect(a.body.students.map((s) => s.username)).toEqual(['designer_1', 'designer_3']);
    // Інший викладач не бачить чужого класу.
    const other = await profile('teacher', 'other_t');
    expect(await getTeacherClassAnalytics({ sql }, other, classId)).toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    });
  });
});

// ТЗ v1.2 §20.20 TV-15, TV-20: в учня не більше одного Active членства в реальному класі (ТЗ §4.4).
describe('one active class membership (TV-15, TV-20)', () => {
  async function tokens() {
    const r = await listTeacherClasses(deps, teacher);
    if (!r.ok) throw new Error(r.code);
    const by = (name: string) => r.body.find((c) => c.name === name)!;
    return {
      d21: { id: by('Д-21').class_id, token: by('Д-21').join_credential!.join_token },
      d11: { id: by('Д-11').class_id, token: by('Д-11').join_credential!.join_token },
    };
  }
  const active = async (subject: string) =>
    (
      await pg.query<{ class_id: string }>(
        `SELECT m.class_id FROM class_memberships m JOIN user_profiles u ON u.user_id = m.student_id
          WHERE u.auth_subject = $1 AND m.state = 'active'`,
        [subject],
      )
    ).rows.map((r) => r.class_id);

  it('a student of Д-21 cannot silently join Д-11: 409, still one active membership', async () => {
    const t = await tokens();
    const s = await profile('student', 'one_class_1');
    expect(
      await joinClass(deps, {
        authSubject: s,
        idempotencyKey: 'one-1a',
        body: { join_token: t.d21.token },
      }),
    ).toMatchObject({ ok: true });
    expect(
      await joinClass(deps, {
        authSubject: s,
        idempotencyKey: 'one-1b',
        body: { join_token: t.d11.token },
      }),
    ).toMatchObject({ ok: false, code: 'DUPLICATE_ACTIVE_MEMBERSHIP' });
    expect(await active(s)).toEqual([t.d21.id]);
  });

  it('two simultaneous joins to different classes: exactly one wins, the other gets a conflict', async () => {
    const t = await tokens();
    const s = await profile('student', 'one_class_2');
    const results = await Promise.all([
      joinClass(deps, {
        authSubject: s,
        idempotencyKey: 'one-2a',
        body: { join_token: t.d21.token },
      }),
      joinClass(deps, {
        authSubject: s,
        idempotencyKey: 'one-2b',
        body: { join_token: t.d11.token },
      }),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toMatchObject({ ok: false });
    expect(await active(s)).toHaveLength(1);
  });
});

// ERRATA E-29 (docs/CLASS_WORD_LISTS_PLAN.md, PR-1): викладач бачить слова класу й звіряє свій список. Лише читання.
describe('class words and list check (E-29, read only)', () => {
  const count = async (table: string) =>
    (await pg.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n;

  it('lists the class words with media flags; the count equals the cabinet word count', async () => {
    const r = await getTeacherClassWords({ sql }, teacher, classId);
    if (!r.ok) throw new Error(r.code);
    ClassWordList.parse(r.body);
    const cls = await listTeacherClasses(deps, teacher);
    const d21 = cls.ok ? cls.body.find((c) => c.class_id === classId) : undefined;
    expect(r.body.words).toHaveLength(d21!.word_count);
    expect(r.body.words.find((w) => w.english_form === 'graphic designer')).toMatchObject({
      ukrainian_meaning: 'графічний дизайнер',
      part_of_speech: 'noun',
      has_image: false,
    });
  });

  it('checks a pasted list against the base without writing anything', async () => {
    const outside = (
      await pg.query<{ english_form: string }>(
        `SELECT v.english_form FROM learning_item_versions v
          WHERE v.content_status = 'published'
            AND NOT EXISTS (SELECT 1 FROM learning_item_categories lc JOIN categories c ON c.category_id = lc.category_id
                             WHERE lc.content_version_id = v.content_version_id AND c.slug = 'design')
            AND v.english_form ~ '^[a-z]{5,}$'
            AND (SELECT count(*) FROM learning_item_versions w
                  WHERE w.content_status = 'published' AND lower(w.english_form) = lower(v.english_form)) = 1
          ORDER BY v.english_form LIMIT 1`,
      )
    ).rows[0].english_form;
    const before = await Promise.all(
      ['domain_events', 'idempotency_records', 'learning_item_categories'].map(count),
    );
    const r = await checkTeacherWordList({ sql }, teacher, classId, {
      text: `Graphic designer — графічна дизайнерка\n${outside.toUpperCase()}\nкіт\n\ngraphic designer\nzzqx`,
    });
    if (!r.ok) throw new Error(r.code);
    WordListCheck.parse(r.body);
    expect(r.body.lines.map((l) => [l.line_no, l.status])).toEqual([
      [1, 'in_class'],
      [2, 'found'],
      [3, 'invalid'],
      [5, 'duplicate'],
      [6, 'not_found'],
    ]);
    expect(r.body.lines[1].matches[0]).toMatchObject({ english_form: outside, in_class: false });
    expect(
      await Promise.all(
        ['domain_events', 'idempotency_records', 'learning_item_categories'].map(count),
      ),
    ).toEqual(before);
  });

  it('only the class teacher; limits on the list size', async () => {
    expect(await getTeacherClassWords({ sql }, 'user_2bootstrapTestSubject', classId)).toEqual({
      ok: false,
      code: 'RESOURCE_NOT_FOUND',
    });
    expect(await getTeacherClassWords({ sql }, teacher, 'nope')).toEqual({
      ok: false,
      code: 'RESOURCE_NOT_FOUND',
    });
    const student = await profile('student', 'words_student');
    expect(await checkTeacherWordList({ sql }, student, classId, { text: 'cat' })).toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    });
    const long = Array.from({ length: 301 }, (_, i) => `word${i}`).join('\n');
    expect(await checkTeacherWordList({ sql }, teacher, classId, { text: long })).toMatchObject({
      ok: false,
      code: 'VALIDATION_ERROR',
    });
    expect(await checkTeacherWordList({ sql }, teacher, classId, { text: 5 })).toMatchObject({
      ok: false,
      code: 'VALIDATION_ERROR',
    });
  });
});

describe('class list: every word is taught, whatever the student level (ERRATA E-31)', () => {
  it('level 1 student gets the harder list words once the near ones are learned; Self Mode does not', async () => {
    const key = { ...cfg, class_key: 'all-levels-test', name: 'Тест рівнів' };
    const link = generateJoinToken();
    await pg.exec(
      classSetupSql(key, {
        teacherUsername: 'shama_s',
        reason: 'test',
        now: new Date(T0).toISOString(),
        credential: joinCredentialSeed(KEY.keyB64, link, uuidv7(T0)),
      }),
    );
    const subject = await profile('student', 'levels_1');
    const joined = await joinClass(deps, {
      authSubject: subject,
      idempotencyKey: 'join-levels-1',
      body: { join_token: link },
    });
    if (!joined.ok || !joined.body.context) throw new Error('join');
    const self = await ensureSelfContext(deps, {
      authSubject: subject,
      idempotencyKey: 'levels-self',
      body: { literacy_check: { step_a: [true, true, true], step_b: [true, true, true] } },
    });
    if (!self.ok) throw new Error(self.code);

    const levelsOfNextBlock = async (contextId: string) => {
      // Усе близьке до рівня 1 (складність 1–2) уже вивчено.
      await pg.query(
        `INSERT INTO student_word_states (context_id, learning_item_id, current_state, introduced_at, learned_at)
         SELECT $1, v.learning_item_id, 'green', $2, $2 FROM learning_item_versions v
          WHERE v.content_status = 'published' AND v.difficulty_level <= 2`,
        [contextId, new Date(T0 - 86_400_000).toISOString()],
      );
      const ctx = await pg.query<{ v: number; d: number }>(
        `SELECT state_version::int AS v, placement_difficulty::int AS d FROM learning_contexts WHERE context_id = $1`,
        [contextId],
      );
      expect(ctx.rows[0].d).toBe(1);
      const b = await createLearningBlock(deps, {
        authSubject: subject,
        contextId,
        idempotencyKey: `levels-${contextId}`,
        body: { expected_state_version: ctx.rows[0].v },
      });
      if (!b.ok) return b.code;
      const rows = await pg.query<{ d: number }>(
        `SELECT v.difficulty_level::int AS d FROM student_word_states s
           JOIN learning_item_versions v ON v.learning_item_id = s.learning_item_id AND v.content_status = 'published'
          WHERE s.context_id = $1 AND s.current_state = 'learning'`,
        [contextId],
      );
      return rows.rows.map((r) => r.d);
    };

    const inClass = await levelsOfNextBlock(joined.body.context.context_id);
    expect(Array.isArray(inClass) && inClass.length > 0).toBe(true);
    expect((inClass as number[]).every((d) => d >= 3)).toBe(true);
    expect(await levelsOfNextBlock(self.context.context_id)).toBe('ITEM_NOT_ELIGIBLE');
  });

  it('designer terms fill a whole block: their shared topic group is not a limit (ERRATA E-32)', async () => {
    const link = generateJoinToken();
    await pg.exec(
      classSetupSql(
        { ...cfg, class_key: 'topic-group-test', name: 'Тест термінів' },
        {
          teacherUsername: 'shama_s',
          reason: 'test',
          now: new Date(T0).toISOString(),
          credential: joinCredentialSeed(KEY.keyB64, link, uuidv7(T0)),
        },
      ),
    );
    const subject = await profile('student', 'terms_1');
    const joined = await joinClass(deps, {
      authSubject: subject,
      idempotencyKey: 'join-terms-1',
      body: { join_token: link },
    });
    if (!joined.ok || !joined.body.context) throw new Error('join');
    const context = joined.body.context;
    // Лишилися самі терміни дизайну.
    await pg.query(
      `INSERT INTO student_word_states (context_id, learning_item_id, current_state, introduced_at, learned_at)
       SELECT $1, v.learning_item_id, 'green', $2, $2 FROM learning_item_versions v
         LEFT JOIN semantic_groups g ON g.semantic_group_id = v.semantic_group_id
        WHERE v.content_status = 'published' AND g.code IS DISTINCT FROM 'design-terms'`,
      [context.context_id, new Date(T0 - 86_400_000).toISOString()],
    );
    const b = await createLearningBlock(deps, {
      authSubject: subject,
      contextId: context.context_id,
      idempotencyKey: 'terms-block',
      body: { expected_state_version: context.state_version },
    });
    if (!b.ok) throw new Error(b.code);
    const fresh = await pg.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM student_word_states
        WHERE context_id = $1 AND current_state = 'learning'`,
      [context.context_id],
    );
    expect(fresh.rows[0].n).toBe(5);
  });
});

describe('teacher adds and removes class words (ERRATA E-33)', () => {
  let ownClass = '';
  let link = '';
  let outside: { id: string; en: string }[] = [];
  const change = (body: unknown, key: string, o: { subject?: string; cls?: string } = {}) =>
    changeTeacherClassWords(deps, {
      authSubject: o.subject ?? teacher,
      classId: o.cls ?? ownClass,
      idempotencyKey: key,
      body,
    });
  const words = async (cls: string) => {
    const r = await getTeacherClassWords({ sql }, teacher, cls);
    if (!r.ok) throw new Error(r.code);
    return ClassWordList.parse(r.body);
  };
  const candidates = async (contextId: string) =>
    (await readQueueCandidates(sql, 1, contextId)).map((c) => c.learning_item_id).sort();
  const events = async (cls: string) =>
    (
      await pg.query<{ payload: Record<string, unknown> }>(
        `SELECT payload FROM domain_events WHERE event_type = 'CLASS_LEARNING_SETTINGS_CHANGED' AND aggregate_id = $1
          ORDER BY state_version_after`,
        [cls],
      )
    ).rows.map((r) => r.payload);

  it('setup: a new class of the same teacher without any word list', async () => {
    const own = { ...cfg, class_key: 'own-list-test', name: 'Новий клас' };
    link = generateJoinToken();
    await pg.exec(
      classSetupSql(own, {
        teacherUsername: 'shama_s',
        reason: 'test',
        now: new Date(T0).toISOString(),
        credential: joinCredentialSeed(KEY.keyB64, link, uuidv7(T0)),
      }),
    );
    ownClass = classIdFor(own);
    await pg.query('DELETE FROM class_category_selections WHERE class_id = $1', [ownClass]);
    outside = (
      await pg.query<{ id: string; en: string }>(
        `SELECT v.learning_item_id AS id, v.english_form AS en FROM learning_item_versions v
          WHERE v.content_status = 'published'
            AND NOT EXISTS (SELECT 1 FROM learning_item_categories lc JOIN categories c ON c.category_id = lc.category_id
                             WHERE lc.content_version_id = v.content_version_id AND c.slug = 'design')
          ORDER BY v.learning_item_id LIMIT 4`,
      )
    ).rows;
    expect(outside).toHaveLength(4);
    expect(await words(ownClass)).toMatchObject({ uses_whole_base: true, words: [] });
  });

  it('adds base words to this class only; the shared list and other classes stay the same', async () => {
    const before = await words(classId);
    const add = outside.map((w) => w.id);
    const r = await change({ add }, 'words-add-1');
    if (!r.ok) throw new Error(r.code);
    expect(ClassWordsChange.parse(r.body).added).toEqual(add);
    const own = await words(ownClass);
    expect(own.uses_whole_base).toBe(false);
    expect(own.words.map((w) => w.learning_item_id).sort()).toEqual([...add].sort());
    expect(own.words.every((w) => w.removable)).toBe(true);
    expect(await words(classId)).toEqual(before);
    expect(before.words.some((w) => w.removable)).toBe(false);
    expect(await events(ownClass)).toEqual([
      expect.objectContaining({ class_id: ownClass, changed_fields: ['words'] }),
    ]);

    // Той самий ключ — та сама відповідь; інше тіло з тим самим ключем — відмова; повтор слів нічого не змінює.
    expect(await change({ add }, 'words-add-1')).toMatchObject({
      ok: true,
      replayed: true,
      body: r.body,
    });
    expect(await change({ add: [add[0]] }, 'words-add-1')).toMatchObject({
      ok: false,
      code: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD',
    });
    expect(await change({ add }, 'words-add-2')).toMatchObject({
      ok: true,
      body: { added: [], removed: [] },
    });
    expect(await events(ownClass)).toHaveLength(1);
  });

  it('students get exactly the list; a removed word leaves new words, a started one keeps its state', async () => {
    const subject = await profile('student', 'own_list_1');
    const joined = await joinClass(deps, {
      authSubject: subject,
      idempotencyKey: 'join-own-list',
      body: { join_token: link },
    });
    if (!joined.ok || !joined.body.context) throw new Error('join');
    const ctx = joined.body.context.context_id;
    expect(await candidates(ctx)).toEqual(outside.map((w) => w.id).sort());

    const [started, untouched] = outside;
    await pg.query(
      `INSERT INTO student_word_states (context_id, learning_item_id, current_state, introduced_at)
       VALUES ($1, $2, 'learning', $3)`,
      [ctx, started.id, new Date(T0).toISOString()],
    );
    const r = await change({ remove: [started.id, untouched.id] }, 'words-remove-1');
    if (!r.ok) throw new Error(r.code);
    expect([...r.body.removed].sort()).toEqual([started.id, untouched.id].sort());
    expect(await candidates(ctx)).toEqual(
      outside
        .slice(2)
        .map((w) => w.id)
        .sort(),
    );
    const st = await pg.query<{ current_state: string }>(
      'SELECT current_state FROM student_word_states WHERE context_id = $1 AND learning_item_id = $2',
      [ctx, started.id],
    );
    expect(st.rows).toEqual([{ current_state: 'learning' }]);
    const game = await readGameInput(sql, {
      contextId: ctx,
      blockId: null,
      openedStage: 1,
      knownLimit: 40,
      extraLimit: 40,
      timezone: 'Europe/Kyiv',
      now: new Date(T0).toISOString(),
    });
    expect(JSON.stringify(game)).toContain(started.id);

    // E-35: у списку лишилося 2 слова — неправильні варіанти добираються поза ним, але вчити їх учень не буде.
    const fill = async (fillTo: number) =>
      (
        await readGameInput(sql, {
          contextId: ctx,
          blockId: null,
          openedStage: 1,
          knownLimit: 40,
          extraLimit: 40,
          fillTo,
          timezone: 'Europe/Kyiv',
          now: new Date(T0).toISOString(),
        })
      ).filter((g) => g.bucket !== 'known' && g.bucket !== 'new_today');
    const filled = await fill(20);
    expect(filled.filter((g) => g.bucket === 'extra')).toHaveLength(2);
    const filler = filled.filter((g) => g.bucket === 'filler').map((g) => g.learning_item_id);
    expect(filler).toHaveLength(18);
    expect(filler).not.toContain(started.id);
    expect((await candidates(ctx)).some((c) => filler.includes(c))).toBe(false);
    expect((await fill(2)).some((g) => g.bucket === 'filler')).toBe(false);

    // Повернути й прибрати все: порожній список — це не «вся база».
    expect(await change({ add: [untouched.id] }, 'words-back-1')).toMatchObject({
      ok: true,
      body: { added: [untouched.id] },
    });
    await change({ remove: outside.map((w) => w.id) }, 'words-remove-all');
    expect(await words(ownClass)).toMatchObject({ uses_whole_base: false, words: [] });
    expect(await candidates(ctx)).toEqual([]);
  });

  it('own words next to a shared list: shared words are not removable; other classes do not see the own set', async () => {
    const shared = (await words(classId)).words;
    const d11Id = classIdFor(await loadClassConfig(root, 'content/classes/d11-designers.json'));
    const d11 = await words(d11Id);
    const r = await change(
      { add: [outside[0].id, shared[0].learning_item_id], remove: [shared[1].learning_item_id] },
      'words-mixed-1',
      { cls: classId },
    );
    expect(r).toMatchObject({ ok: true, body: { added: [outside[0].id], removed: [] } });
    const now = (await words(classId)).words;
    expect(now).toHaveLength(shared.length + 1);
    expect(now.filter((w) => w.removable).map((w) => w.learning_item_id)).toEqual([outside[0].id]);
    expect(await words(d11Id)).toEqual(d11);
    // Чужий набір не потрапляє в категорії кандидатів (порядок черги інших учнів той самий).
    const other = await pg.query<{ context_id: string }>(
      `SELECT context_id FROM learning_contexts WHERE class_id IS NULL LIMIT 1`,
    );
    const cat = await pg.query<{ category_id: string }>(
      `SELECT category_id FROM categories WHERE slug = 'class-' || $1`,
      [classId],
    );
    expect(cat.rows).toHaveLength(1);
    const seen = await readQueueCandidates(sql, 1, other.rows[0].context_id);
    expect(seen.some((c) => c.category_ids.includes(cat.rows[0].category_id))).toBe(false);
    await change({ remove: [outside[0].id] }, 'words-mixed-2', { cls: classId });
    expect((await words(classId)).words).toEqual(shared);
  });

  it('refuses: another teacher, a student, an archived class, an empty or contradictory body; unknown ids are ignored', async () => {
    const add = [outside[0].id];
    const denied = { ok: false, code: 'RESOURCE_NOT_FOUND' };
    expect(
      await change({ add }, 'words-x1', { subject: 'user_2bootstrapTestSubject' }),
    ).toMatchObject(denied);
    const student2 = await profile('student', 'own_list_2');
    expect(await change({ add }, 'words-x2', { subject: student2 })).toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    });
    for (const body of [{}, { add, remove: add }, { add: ['x'] }, null])
      expect(await change(body, 'words-x3')).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' });
    expect(await change({ add: [uuidv7(T0)] }, 'words-x4')).toMatchObject({
      ok: true,
      body: { added: [], removed: [] },
    });
    await pg.query(`UPDATE classes SET status = 'archived' WHERE class_id = $1`, [ownClass]);
    expect(await change({ add }, 'words-x5')).toMatchObject({
      ok: false,
      code: 'STATE_TRANSITION_NOT_ALLOWED',
    });
    expect((await words(ownClass)).words).toEqual([]);
  });
});
