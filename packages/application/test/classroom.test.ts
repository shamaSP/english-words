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
import { readTestItems } from '@ew/db/commands/test-cycle';
import {
  readArcadeInput,
  readGameDistractors,
  readGameInput,
  readQueueCandidates,
} from '@ew/db/queries/learning';
import type { SqlClient } from '@ew/db/sql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createProfile,
  createTeacherClass,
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
  startTest,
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
      body: { added: [untouched.id], created: [] },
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

describe('own words of a class (ERRATA E-36)', () => {
  let home = '';
  const contexts: Record<'home' | 'whole' | 'listed' | 'self', string> = {
    home: '',
    whole: '',
    listed: '',
    self: '',
  };
  let whole = '';
  let ownId = '';
  let student = { subject: '', version: 0 };
  /** Слово бази з одним значенням. */
  let baseWord = '';
  const change = (body: unknown, key: string, cls = home) =>
    changeTeacherClassWords(deps, {
      authSubject: teacher,
      classId: cls,
      idempotencyKey: key,
      body,
    });
  const words = async (cls: string) => {
    const r = await getTeacherClassWords({ sql }, teacher, cls);
    if (!r.ok) throw new Error(r.code);
    return ClassWordList.parse(r.body).words;
  };
  const checkLine = async (cls: string, text: string) => {
    const r = await checkTeacherWordList({ sql }, teacher, cls, { text });
    if (!r.ok) throw new Error(r.code);
    return WordListCheck.parse(r.body).lines[0];
  };
  /** Усі місця, де учень отримує слова не зі свого стану: черга, ігри, розділ «Ігри», перевірка, дистрактори блоку. */
  async function everywhere(contextId: string): Promise<Record<string, string[]>> {
    const now = new Date(T0).toISOString();
    const ids = (rows: { learning_item_id: string }[]) => rows.map((r) => r.learning_item_id);
    const blockId = uuidv7(T0);
    await pg.query(
      `INSERT INTO learning_blocks (block_id, context_id, block_type, state, algorithm_version, selection_snapshot, created_at)
       VALUES ($1, $2, 'new_items', 'cancelled', 't', '{}', $3)`,
      [blockId, contextId, now],
    );
    const some = await pg.query<{ id: string }>(
      `SELECT content_version_id AS id FROM learning_item_versions
        WHERE content_status = 'published' AND source_metadata->>'owner_class_id' IS NULL LIMIT 1`,
    );
    return {
      queue: ids(await readQueueCandidates(sql, 1, contextId)),
      game: ids(
        await readGameInput(sql, {
          contextId,
          blockId: null,
          openedStage: 1,
          knownLimit: 5000,
          extraLimit: 5000,
          fillTo: 5000,
          timezone: 'Europe/Kyiv',
          now,
        }),
      ),
      arcade: ids(
        await readArcadeInput(sql, {
          contextId,
          seed: 's',
          knownLimit: 5000,
          learningLimit: 5000,
          newLimit: 5000,
        }),
      ),
      test: ids(await readTestItems(sql, 1, contextId)),
      distractors: ids(await readGameDistractors(sql, blockId, [some.rows[0].id], 5000)),
    };
  }
  const placesWith = async (contextId: string, itemId: string) =>
    Object.entries(await everywhere(contextId))
      .filter(([, list]) => list.includes(itemId))
      .map(([place]) => place);

  it('setup: the home class, a class on the whole base, a class with its own list, a self learner', async () => {
    const make = async (key: string, name: string) => {
      const own = { ...cfg, class_key: key, name };
      const link = generateJoinToken();
      await pg.exec(
        classSetupSql(own, {
          teacherUsername: 'shama_s',
          reason: 'test',
          now: new Date(T0).toISOString(),
          credential: joinCredentialSeed(KEY.keyB64, link, uuidv7(T0)),
        }),
      );
      const cls = classIdFor(own);
      await pg.query('DELETE FROM class_category_selections WHERE class_id = $1', [cls]);
      const subject = await profile('student', `own_words_${key.replace('-', '_')}`);
      const joined = await joinClass(deps, {
        authSubject: subject,
        idempotencyKey: `join-${key}`,
        body: { join_token: link },
      });
      if (!joined.ok || !joined.body.context) throw new Error('join');
      const { context_id: ctx, state_version } = joined.body.context;
      return { cls, ctx, subject, version: state_version };
    };
    const a = await make('ow-home', 'Свої слова');
    const b = await make('ow-whole', 'Уся база');
    const c = await make('ow-listed', 'Свій список');
    home = a.cls;
    student = { subject: a.subject, version: a.version };
    whole = b.cls;
    contexts.home = a.ctx;
    contexts.whole = b.ctx;
    contexts.listed = c.ctx;
    baseWord = (
      await pg.query<{ en: string }>(
        `SELECT min(english_form) AS en FROM learning_item_versions
          WHERE content_status = 'published' AND english_form ~ '^[a-z]{4,}$'
          GROUP BY lower(english_form) HAVING count(*) = 1 ORDER BY 1 LIMIT 1`,
      )
    ).rows[0].en;
    const base = await checkLine(c.cls, baseWord);
    expect(await change({ add: [base.matches[0].learning_item_id] }, 'ow-c', c.cls)).toMatchObject({
      ok: true,
    });
    const self = await pg.query<{ context_id: string }>(
      'SELECT context_id FROM learning_contexts WHERE class_id IS NULL LIMIT 1',
    );
    contexts.self = self.rows[0].context_id;
  });

  it('creates a silent word for this class only, confirmed by the teacher', async () => {
    const r = await change(
      { create: [{ english_form: 'Moodboard', ukrainian_meaning: 'дошка настрою, мудборд' }] },
      'ow-1',
    );
    if (!r.ok) throw new Error(r.code);
    const body = ClassWordsChange.parse(r.body);
    expect(body.created).toHaveLength(1);
    expect(body.added).toEqual(body.created);
    ownId = body.created[0];
    expect(await words(home)).toEqual([
      expect.objectContaining({
        learning_item_id: ownId,
        english_form: 'Moodboard',
        ukrainian_meaning: 'дошка настрою, мудборд',
        has_audio: false,
        transcription: null,
        removable: true,
        own: true,
      }),
    ]);
    const v = await pg.query<Record<string, unknown>>(
      `SELECT v.created_by = k.teacher_id AS by_teacher, v.published_by = k.teacher_id AS published,
              v.publish_override_reason AS reason, v.assessment_eligible, v.accepted_answers
         FROM learning_item_versions v JOIN classes k ON k.class_id = $2 WHERE v.learning_item_id = $1`,
      [ownId, home],
    );
    expect(v.rows[0]).toMatchObject({
      by_teacher: true,
      published: true,
      reason: expect.stringContaining('E-36'),
      assessment_eligible: false,
      accepted_answers: [
        { lang: 'uk', value: 'дошка настрою' },
        { lang: 'uk', value: 'мудборд' },
      ],
    });
  });

  it('a spelling that is already voiced brings its sound at once; a heteronym waits for a person (E-37)', async () => {
    const voice = async (id: string, text: string, approval: string) =>
      pg.query(
        `INSERT INTO content_assets (asset_id, asset_type, storage_key, access_mode, locale, license_type, metadata, created_at)
         VALUES ($1, 'audio', $2, 'public', 'en-GB', 't', $3, now())`,
        [
          id,
          `media/audio/en-GB/${id}.mp3`,
          JSON.stringify({ input_text: text, approval_status: approval, provider: 'gemini' }),
        ],
      );
    await voice(uuidv7(T0 + 1), 'letterform', 'approved');
    await voice(uuidv7(T0 + 2), 'lead', 'approved');
    await voice(uuidv7(T0 + 3), 'serifa', 'qa_required');
    await voice(uuidv7(T0 + 4), 'us', 'approved');
    const texts = ['Letterform', 'lead', 'serifa', 'US'];
    const r = await change(
      { create: texts.map((t) => ({ english_form: t, ukrainian_meaning: 'проба звуку' })) },
      'ow-voice',
    );
    if (!r.ok) throw new Error(r.code);
    const got = (await words(home)).filter((w) => texts.includes(w.english_form));
    expect(Object.fromEntries(got.map((w) => [w.english_form, w.has_audio]))).toEqual({
      Letterform: true,
      lead: false,
      serifa: false,
      US: false,
    });
    expect(await change({ remove: r.body.created }, 'ow-voice-rm')).toMatchObject({ ok: true });
  });

  it('nobody outside the class ever gets the word — not even as a wrong answer', async () => {
    expect(await placesWith(contexts.home, ownId)).toEqual([
      'queue',
      'game',
      'arcade',
      'test',
      'distractors',
    ]);
    // Порожні списки не доводять ізоляції: кожен запит справді щось повертає.
    for (const who of ['whole', 'listed', 'self'] as const) {
      const lists = await everywhere(contexts[who]);
      for (const [place, list] of Object.entries(lists)) {
        expect(list.length, `${who}/${place}`).toBeGreaterThan(0);
        expect(list.includes(ownId), `${who}/${place}`).toBe(false);
      }
    }
    expect(await checkLine(whole, 'moodboard')).toMatchObject({ status: 'not_found', matches: [] });
    // Навіть знаючи id, інший клас чужого слова не додасть.
    expect(await change({ add: [ownId] }, 'ow-steal', whole)).toMatchObject({
      ok: true,
      body: { added: [], created: [] },
    });
    expect(await words(whole)).toEqual([]);
  });

  it('a removed word does not become a base word; it can be found and put back', async () => {
    expect(await change({ remove: [ownId] }, 'ow-rm')).toMatchObject({
      ok: true,
      body: { removed: [ownId] },
    });
    for (const who of ['whole', 'listed', 'self'] as const)
      expect(await placesWith(contexts[who], ownId), who).toEqual([]);
    expect((await readQueueCandidates(sql, 1, contexts.home)).length).toBe(0);
    expect(await checkLine(home, 'moodboard')).toMatchObject({
      status: 'found',
      matches: [{ learning_item_id: ownId }],
    });
    // Повторне «створення» того самого слова повертає старе, з його прогресом учнів.
    expect(
      await change(
        { create: [{ english_form: 'moodboard', ukrainian_meaning: 'мудборд' }] },
        'ow-back',
      ),
    ).toMatchObject({ ok: true, body: { added: [ownId], created: [] } });
  });

  it('a word the base already has with this meaning is reused; another meaning is a separate own word', async () => {
    const known = (await checkLine(home, baseWord)).matches[0];
    const r = await change(
      {
        create: [
          { english_form: baseWord.toUpperCase(), ukrainian_meaning: known.ukrainian_meaning },
          { english_form: baseWord, ukrainian_meaning: 'гусениця трактора' },
          { english_form: baseWord, ukrainian_meaning: 'Гусениця  трактора' },
        ],
      },
      'ow-dup',
    );
    if (!r.ok) throw new Error(r.code);
    expect(r.body.created).toHaveLength(1);
    expect([...r.body.added].sort()).toEqual([known.learning_item_id, r.body.created[0]].sort());
    expect(await checkLine(whole, baseWord)).toMatchObject({ status: 'found' });
  });

  it('a student of the class learns and is tested on the silent word', async () => {
    const b = await createLearningBlock(deps, {
      authSubject: student.subject,
      contextId: contexts.home,
      idempotencyKey: 'ow-block',
      body: { expected_state_version: student.version },
    });
    if (!b.ok) throw new Error(b.code);
    expect(b.body.items.map((i) => i.learning_item_id)).toContain(ownId);
    await pg.query(
      `UPDATE student_word_states SET current_state = 'ready_for_test' WHERE context_id = $1 AND learning_item_id = $2`,
      [contexts.home, ownId],
    );
    const t = await startTest(deps, {
      authSubject: student.subject,
      contextId: contexts.home,
      idempotencyKey: 'ow-test',
      body: { learning_item_id: ownId },
    });
    if (!t.ok) throw new Error(t.code);
    expect(t.body.questions.map((x) => x.evidence_channel).sort()).toEqual([
      'EN_TO_UA',
      'UA_TO_EN',
    ]);
  });

  it('the same word in another class is a different word', async () => {
    const r = await change(
      { create: [{ english_form: 'Moodboard', ukrainian_meaning: 'мудборд' }] },
      'ow-other',
      whole,
    );
    if (!r.ok) throw new Error(r.code);
    expect(r.body.created).toHaveLength(1);
    expect(r.body.created[0]).not.toBe(ownId);
    expect(await placesWith(contexts.home, r.body.created[0])).toEqual([]);
  });

  it('two commands at once create one word; a repeated key creates nothing', async () => {
    const body = {
      create: [{ english_form: 'kerning pair', ukrainian_meaning: 'кернінгова пара' }],
    };
    const [a, b] = await Promise.all([change(body, 'ow-r1'), change(body, 'ow-r2')]);
    if (!a.ok || !b.ok) throw new Error('create');
    expect(a.body.created.length + b.body.created.length).toBe(1);
    expect(await change(body, 'ow-r1')).toMatchObject({ ok: true, replayed: true, body: a.body });
    expect((await words(home)).filter((w) => w.english_form === 'kerning pair')).toHaveLength(1);
  });

  it('refuses a word without a Ukrainian translation, a non-English or a too long one', async () => {
    for (const w of [
      { english_form: 'grid', ukrainian_meaning: '' },
      { english_form: 'grid', ukrainian_meaning: 'grid' },
      { english_form: 'сітка', ukrainian_meaning: 'сітка' },
      { english_form: '12', ukrainian_meaning: 'дванадцять' },
      { english_form: 'x'.repeat(61), ukrainian_meaning: 'ікс' },
      { english_form: 'grid', ukrainian_meaning: 'с'.repeat(61) },
    ])
      expect(await change({ create: [w] }, 'ow-bad')).toMatchObject({
        ok: false,
        code: 'VALIDATION_ERROR',
      });
  });
});

describe('teacher creates a class (ERRATA E-38)', () => {
  const create = (body: unknown, key: string, who = teacher) =>
    createTeacherClass(deps, { authSubject: who, idempotencyKey: key, body });
  const mine = async (who = teacher) => {
    const r = await listTeacherClasses(deps, who);
    if (!r.ok) throw new Error(r.code);
    return TeacherClassList.parse(r.body);
  };
  const count = async (q: string, id: string) =>
    (await pg.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${q}`, [id])).rows[0].n;
  let id = '';

  it('creates an active class with the profile timezone, events and an empty list of its own', async () => {
    const before = await mine();
    const r = await create({ name: '  Група   А-1 ', academic_year: '2026/2027' }, 'cc-1');
    if (!r.ok) throw new Error(r.code);
    expect(r).toMatchObject({ status: 201, replayed: false });
    id = r.body.class_id;
    const after = await mine();
    expect(after).toHaveLength(before.length + 1);
    // Відповідь команди — те саме, що потім показує кабінет.
    expect(after.find((c) => c.class_id === id)).toEqual(r.body);
    expect(r.body).toMatchObject({ name: 'Група А-1', academic_year: '2026/2027', word_count: 0 });
    const words = await getTeacherClassWords({ sql }, teacher, id);
    // Порожній список, а не вся база.
    expect(words.ok && words.body).toMatchObject({ uses_whole_base: false, words: [] });
    const row = await pg.query(
      `SELECT class_timezone, enrollment_mode, enrollment_open FROM classes WHERE class_id = $1`,
      [id],
    );
    expect(row.rows[0]).toEqual({
      class_timezone: 'Europe/Kyiv',
      enrollment_mode: 'automatic',
      enrollment_open: true,
    });
    const ev = await pg.query<{ payload: { config_snapshot: unknown } }>(
      `SELECT payload FROM domain_events WHERE event_type = 'CLASS_CREATED' AND aggregate_id = $1`,
      [id],
    );
    expect(ev.rows.map((e) => e.payload.config_snapshot)).toEqual([
      {
        name: 'Група А-1',
        enrollment_mode: 'automatic',
        categories: [`class-${id}`],
        daily_target_new_items: 10,
        maximum_stage: 6,
      },
    ]);
    expect(await count(`audit_events WHERE action = 'class.created' AND target_id = $1`, id)).toBe(
      1,
    );
  });

  it('a repeat, also a simultaneous one, never makes a second class', async () => {
    const again = await create({ name: 'Група А-1', academic_year: '2026/2027' }, 'cc-1');
    expect(again).toMatchObject({ ok: true, replayed: true, body: { class_id: id } });
    expect(await create({ name: 'Інша' }, 'cc-1')).toMatchObject({
      code: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD',
    });
    const n = (await mine()).length;
    const [a, b] = await Promise.all([
      create({ name: 'Разом' }, 'cc-2'),
      create({ name: 'Разом' }, 'cc-2'),
    ]);
    if (!a.ok || !b.ok) throw new Error('both must succeed');
    expect(a.body.class_id).toBe(b.body.class_id);
    // Запис idempotency зник за строком: повтор усе одно знаходить свій клас.
    await pg.query(`DELETE FROM idempotency_records WHERE idempotency_key = 'cc-2'`);
    expect(await create({ name: 'Разом' }, 'cc-2')).toMatchObject({
      ok: true,
      replayed: true,
      body: { class_id: a.body.class_id },
    });
    expect(await mine()).toHaveLength(n + 1);
  });

  it('the same name is refused for this teacher only; bad input is refused', async () => {
    const n = (await mine()).length;
    expect(await create({ name: 'група а-1' }, 'cc-3')).toEqual({
      ok: false,
      code: 'VALIDATION_ERROR',
      details: { fields: ['name'], reason: 'class_name_taken' },
    });
    for (const [i, body] of [
      {},
      { name: '   ' },
      { name: 'а'.repeat(41) },
      { name: 'а\nб' },
      { name: 'Ок', academic_year: '2026/2028' },
      { name: 'Ок', teacher_id: id },
    ].entries())
      expect(await create(body, `cc-bad-${i}`)).toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(await mine()).toHaveLength(n);
  });

  it('only an active teacher creates classes; nobody else can open them', async () => {
    const student = await profile('student', 'cc_student');
    const other = await profile('teacher', 'cc_teacher', 'Інший Викладач');
    expect(await create({ name: 'Х' }, 'cc-4', student)).toEqual({ ok: false, code: 'FORBIDDEN' });
    expect(await create({ name: 'Х' }, 'cc-5', other)).toEqual({ ok: false, code: 'FORBIDDEN' });
    await pg.exec(
      `UPDATE user_profiles SET teacher_status = 'active' WHERE username_norm = 'cc_teacher'`,
    );
    expect(await create({ name: 'Група А-1' }, 'cc-6', other)).toMatchObject({ ok: true });
    expect(await mine(other)).toHaveLength(1);
    expect(await getTeacherClassWords({ sql }, other, id)).toEqual({
      ok: false,
      code: 'RESOURCE_NOT_FOUND',
    });
  });

  it('link → student joins → learns only the words the teacher added', async () => {
    const link = await rotateClassJoinCredential(deps, {
      authSubject: teacher,
      classId: id,
      idempotencyKey: 'cc-link',
      body: { expected_state_version: 1 },
    });
    if (!link.ok) throw new Error(link.code);
    const student = await profile('student', 'cc_joiner');
    const joined = await joinClass(deps, {
      authSubject: student,
      idempotencyKey: 'cc-join',
      body: { join_token: link.body.join_token },
    });
    if (!joined.ok) throw new Error(joined.code);
    expect(joined.body.class).toMatchObject({ class_id: id, name: 'Група А-1' });
    const ctx = joined.body.context!.context_id;
    expect(await readQueueCandidates(sql, 1, ctx)).toEqual([]);
    const added = await changeTeacherClassWords(deps, {
      authSubject: teacher,
      classId: id,
      idempotencyKey: 'cc-words',
      body: { create: [{ english_form: 'zzword', ukrainian_meaning: 'слово' }] },
    });
    if (!added.ok) throw new Error(added.code);
    expect((await readQueueCandidates(sql, 1, ctx)).map((w) => w.learning_item_id)).toEqual(
      added.body.created,
    );
  });
});
