/**
 * Класи Stage 1 (ТЗ v1.2 §4–5, §12–14; Arch v1.4 F.1 Class/Join/Teacher; ADR-0014, D-40).
 * - joinClass — `POST /api/v1/class-joins` (student): автоматичний вступ за посиланням → класний контекст;
 * - listContexts — `GET /api/v1/contexts` (session): контексти учня з назвою класу й викладачем;
 * - listTeacherClasses — `GET /api/v1/teacher/classes` (active teacher, ERRATA E-20);
 * - createTeacherClass — `POST /api/v1/classes` (active teacher, ERRATA E-38);
 * - rotateJoinCredential — `POST /api/v1/classes/{id}/join-credential/rotate` (class teacher);
 * - getTeacherClassAnalytics — `GET /api/v1/teacher/classes/{id}/analytics` (class teacher);
 * - getTeacherClassWords — `GET /api/v1/teacher/classes/{id}/words` (class teacher, ERRATA E-29);
 * - checkTeacherWordList — `POST /api/v1/teacher/classes/{id}/word-list-check` (class teacher, E-29, лише читання).
 * - changeTeacherClassWords — `POST /api/v1/teacher/classes/{id}/word-changes` (class teacher, ERRATA E-33).
 *   `create` — власні слова класу (E-36).
 * Хто питає й з якою роллю — лише з БД (Arch §11.2).
 */
import {
  type ClassAnalytics,
  type ClassWord,
  type ClassWordList,
  type ClassWordsChange,
  ClassWordsChangeRequest,
  type ContextSummary,
  CreateClassRequest,
  JoinClassRequest,
  type NewClassWord,
  type JoinCredentialDisplay,
  type JoinOutcome,
  RotateJoinCredentialRequest,
  type TeacherClass,
  WORD_LIST_MAX_LINES,
  type WordListCheck,
  WordListCheckRequest,
} from '@ew/contracts/classes';
import {
  changeClassWords,
  createClass,
  joinClassActive,
  readClassContext,
  readClassStudents,
  readJoinTarget,
  readStudentContexts,
  readStudentMemberships,
  readTeacherClasses,
  readTeacherWords,
  rotateJoinCredential as rotateCredentialRow,
  type TeacherClassRow,
  type TeacherWordRow,
} from '@ew/db/commands/classroom';
import { readIdempotency } from '@ew/db/commands/practice-answer';
import { readUserProfileBySubject, type UserProfileRow } from '@ew/db/queries/user-profile';
import type { SqlClient } from '@ew/db/sql';
import { toLearningContext } from '../context/ensure-self-context';
import { IDEMPOTENCY_RETENTION_DAYS, requestHash } from '../idempotency';
import { stableId } from '../stable-id';
import {
  decryptJoinToken,
  encryptJoinToken,
  fingerprintJoinToken,
  generateJoinToken,
  hashJoinToken,
  type JoinKey,
} from './join-token';
import { newOwnWord } from './own-word';
import { type BaseWord, checkWordList, meaningMatches, normalizeEnglish } from './word-list';

export const JOIN_CLASS_ROUTE = 'POST /api/v1/class-joins';
export const CREATE_CLASS_ROUTE = 'POST /api/v1/classes';
export const CHANGE_CLASS_WORDS_ROUTE = 'POST /api/v1/teacher/classes/{id}/word-changes';
export const ROTATE_JOIN_CREDENTIAL_ROUTE = 'POST /api/v1/classes/{id}/join-credential/rotate';

/**
 * Literacy mode класного контексту (ТЗ §7.6: визначає формати вправ). Capability check у класі ТЗ не описує;
 * перший клас — дорослі студенти (власник 26.11: «усі повнолітні»), тож `independent_reader` (D-40, CONFLICTS N-41).
 */
export const CLASS_DEFAULT_LITERACY = 'independent_reader' as const;

type Fail<C extends string> = { ok: false; code: C; details?: Record<string, unknown> };

export interface ClassroomDeps {
  readonly sql: SqlClient;
  readonly now: () => number;
  readonly newId: () => string;
}

async function activeProfile(sql: SqlClient, subject: string): Promise<UserProfileRow | null> {
  const p = await readUserProfileBySubject(sql, subject);
  if (!p || p.deleted_at != null || p.anonymized_at != null || p.account_status !== 'active')
    return null;
  return p;
}

const validation = (issues: readonly { path: readonly PropertyKey[] }[]) =>
  ({
    ok: false,
    code: 'VALIDATION_ERROR',
    details: { fields: issues.map((i) => i.path.map(String).join('.')) },
  }) as const;

// ---------------------------------------------------------------- joinClass

export type JoinClassResult =
  | { ok: true; status: 200; body: JoinOutcome; replayed: boolean }
  | Fail<
      | 'VALIDATION_ERROR'
      | 'RESOURCE_NOT_FOUND'
      | 'FORBIDDEN'
      | 'JOIN_CREDENTIAL_REVOKED'
      | 'DUPLICATE_ACTIVE_MEMBERSHIP'
      | 'STATE_TRANSITION_NOT_ALLOWED'
      | 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD'
    >;

export async function joinClass(
  deps: ClassroomDeps,
  input: { authSubject: string; idempotencyKey: string; body: unknown },
): Promise<JoinClassResult> {
  const profile = await readUserProfileBySubject(deps.sql, input.authSubject);
  if (!profile || profile.deleted_at != null || profile.anonymized_at != null)
    return { ok: false, code: 'RESOURCE_NOT_FOUND' };
  // F.1 `auth: student`; викладач не вступає до класів як учень (ТЗ §2).
  if (profile.account_status !== 'active' || profile.role !== 'student')
    return { ok: false, code: 'FORBIDDEN' };

  const parsed = JoinClassRequest.safeParse(input.body);
  if (!parsed.success) return validation(parsed.error.issues);

  const nowMs = deps.now();
  const now = new Date(nowMs).toISOString();
  const hash = await requestHash(JOIN_CLASS_ROUTE, parsed.data);
  const rec = await readIdempotency(deps.sql, input.authSubject, input.idempotencyKey, now);
  if (rec) {
    if (rec.route_fingerprint !== JOIN_CLASS_ROUTE || rec.request_hash !== hash)
      return { ok: false, code: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD' };
    return { ok: true, status: 200, body: rec.response_body as JoinOutcome, replayed: true };
  }

  // ТЗ §4.2: невідомий і відкликаний токен однаково не створюють вступу (не розкриваємо, чи існував клас).
  const target = await readJoinTarget(deps.sql, await hashJoinToken(parsed.data.join_token));
  if (!target) return { ok: false, code: 'JOIN_CREDENTIAL_REVOKED' };
  // ТЗ §4.2: Archived-клас і enrollment_open=false не приймають нових вступів.
  if (target.status !== 'active' || !target.enrollment_open)
    return {
      ok: false,
      code: 'STATE_TRANSITION_NOT_ALLOWED',
      details: { reason: target.status !== 'active' ? 'class_archived' : 'enrollment_closed' },
    };

  const classInfo = {
    class_id: target.class_id,
    name: target.name,
    teacher_name: target.teacher_name,
  };
  const memberships = await readStudentMemberships(deps.sql, profile.user_id);
  const here = memberships.find((m) => m.class_id === target.class_id);
  const elsewhere = memberships.find((m) => m.state === 'active' && m.class_id !== target.class_id);
  // ТЗ §4.4: перехід між класами — лише після підтвердження користувачем; у Stage 1 цього екрана ще немає (N-41).
  if (elsewhere) return { ok: false, code: 'DUPLICATE_ACTIVE_MEMBERSHIP' };
  // ТЗ §4.5: Removed — рішення викладача; повторний вступ за посиланням його не скасовує.
  if (here?.state === 'removed') return { ok: false, code: 'FORBIDDEN' };
  // JoinRequest для режиму «з підтвердженням» ще не реалізовано (N-41) — не вгадуємо.
  if (target.enrollment_mode !== 'automatic' && here?.state !== 'active')
    return {
      ok: false,
      code: 'STATE_TRANSITION_NOT_ALLOWED',
      details: { reason: 'approval_mode_not_supported' },
    };

  const existing = await readClassContext(deps.sql, profile.user_id, target.class_id);
  const contextId = existing?.context_id ?? deps.newId();
  const context = existing
    ? toLearningContext(existing)
    : {
        context_id: contextId,
        context_type: 'class' as const,
        class_id: target.class_id,
        status: 'active' as const,
        literacy_mode: CLASS_DEFAULT_LITERACY,
        placement_difficulty: 1,
        opened_stage: 1,
        state_version: 1,
      };
  const body: JoinOutcome = { outcome: 'active', class: classInfo, context };

  const r = await joinClassActive(deps.sql, {
    membershipId: deps.newId(),
    classId: target.class_id,
    studentId: profile.user_id,
    credentialId: target.credential_id,
    fromState: here?.state ?? null,
    contextId,
    literacyMode: CLASS_DEFAULT_LITERACY,
    now,
    membershipEventId: deps.newId(),
    contextEventId: deps.newId(),
    literacyEventId: deps.newId(),
    idempotency: {
      actorSubject: input.authSubject,
      key: input.idempotencyKey,
      routeFingerprint: JOIN_CLASS_ROUTE,
      requestHash: hash,
      expiresAt: new Date(nowMs + IDEMPOTENCY_RETENTION_DAYS * 86_400_000).toISOString(),
      responseBody: body,
    },
  });
  // Конкурентний вступ міг створити контекст раніше — повертаємо фактичний.
  if (r.context_id && r.context_id !== contextId) {
    const actual = await readClassContext(deps.sql, profile.user_id, target.class_id);
    if (actual)
      return {
        ok: true,
        status: 200,
        body: { ...body, context: toLearningContext(actual) },
        replayed: false,
      };
  }
  return { ok: true, status: 200, body, replayed: false };
}

// ---------------------------------------------------------------- listContexts

export type ListContextsResult =
  { ok: true; body: ContextSummary[] } | Fail<'RESOURCE_NOT_FOUND' | 'FORBIDDEN'>;

export async function listContexts(
  deps: { readonly sql: SqlClient },
  authSubject: string,
): Promise<ListContextsResult> {
  const profile = await readUserProfileBySubject(deps.sql, authSubject);
  if (!profile || profile.deleted_at != null || profile.anonymized_at != null)
    return { ok: false, code: 'RESOURCE_NOT_FOUND' };
  if (profile.account_status !== 'active') return { ok: false, code: 'FORBIDDEN' };
  if (profile.role !== 'student') return { ok: true, body: [] };
  const rows = await readStudentContexts(deps.sql, profile.user_id);
  return {
    ok: true,
    body: rows.map((r) => ({
      context: toLearningContext(r),
      class:
        r.class_id && r.class_name
          ? { class_id: r.class_id, name: r.class_name, teacher_name: r.teacher_name ?? '' }
          : null,
      last_active: Boolean(r.last_active),
    })),
  };
}

// ---------------------------------------------------------------- teacher

async function activeTeacher(sql: SqlClient, subject: string) {
  const p = await activeProfile(sql, subject);
  if (!p) return { ok: false as const, code: 'FORBIDDEN' as const };
  // ТЗ §3.2: лише підтверджений Active-викладач керує класами.
  if (p.role !== 'teacher' || p.teacher_status !== 'active')
    return { ok: false as const, code: 'FORBIDDEN' as const };
  return { ok: true as const, profile: p };
}

function categoriesOf(r: TeacherClassRow): { slug: string; name_uk: string }[] {
  return typeof r.categories === 'string' ? JSON.parse(r.categories) : r.categories;
}

export interface TeacherDeps {
  readonly sql: SqlClient;
  /** Ключі шифрування токенів за версією; null — секрет не задано (показ посилання недоступний). */
  readonly joinKeys: () => { current: JoinKey | null; byVersion(v: string): JoinKey | null };
}

async function toTeacherClass(deps: TeacherDeps, r: TeacherClassRow): Promise<TeacherClass> {
  let join: JoinCredentialDisplay | null = null;
  if (r.credential_id && r.token_ciphertext_b64 && r.encryption_key_version) {
    const key = deps.joinKeys().byVersion(r.encryption_key_version);
    if (key) {
      try {
        join = {
          class_id: r.class_id,
          credential_id: r.credential_id,
          join_token: await decryptJoinToken(key, r.token_ciphertext_b64),
          created_at: new Date(r.credential_created_at as string).toISOString(),
          class_state_version: Number(r.state_version),
        };
      } catch {
        join = null; // ключ змінено — викладач створює нове посилання (rotate)
      }
    }
  }
  return {
    class_id: r.class_id,
    name: r.name,
    description: r.description,
    academic_year: r.academic_year,
    status: r.status,
    enrollment_open: Boolean(r.enrollment_open),
    state_version: Number(r.state_version),
    student_count: Number(r.student_count),
    word_count: Number(r.word_count),
    categories: categoriesOf(r),
    join_credential: join,
  };
}

export type ListTeacherClassesResult = { ok: true; body: TeacherClass[] } | Fail<'FORBIDDEN'>;

export async function listTeacherClasses(
  deps: TeacherDeps,
  authSubject: string,
): Promise<ListTeacherClassesResult> {
  const t = await activeTeacher(deps.sql, authSubject);
  if (!t.ok) return t;
  const rows = await readTeacherClasses(deps.sql, t.profile.user_id);
  return { ok: true, body: await Promise.all(rows.map((r) => toTeacherClass(deps, r))) };
}

export type CreateClassResult =
  | { ok: true; status: 201; body: TeacherClass; replayed: boolean }
  | Fail<'FORBIDDEN' | 'VALIDATION_ERROR' | 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD'>;

/**
 * Клас створює лише підтверджений викладач (ТЗ §4.3, E-38). Посилання для учнів тут не створюється: його робить
 * наявна ротація, коли кабінет показує клас, тож токен не потрапляє в idempotency-запис (ТЗ §4.2).
 */
export async function createTeacherClass(
  deps: TeacherDeps & ClassroomDeps,
  input: { authSubject: string; idempotencyKey: string; body: unknown },
): Promise<CreateClassResult> {
  const t = await activeTeacher(deps.sql, input.authSubject);
  if (!t.ok) return t;
  const parsed = CreateClassRequest.safeParse(input.body);
  if (!parsed.success) return validation(parsed.error.issues);

  const nowMs = deps.now();
  const now = new Date(nowMs).toISOString();
  const route = CREATE_CLASS_ROUTE;
  const hash = await requestHash(route, parsed.data);
  const rec = await readIdempotency(deps.sql, input.authSubject, input.idempotencyKey, now);
  if (rec) {
    if (rec.route_fingerprint !== route || rec.request_hash !== hash)
      return { ok: false, code: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD' };
    return { ok: true, status: 201, body: rec.response_body as TeacherClass, replayed: true };
  }

  // Id — від команди: два одночасні запити з тим самим ключем створюють один клас, а не два.
  const classId = await stableId(
    `class:${JSON.stringify([input.authSubject, input.idempotencyKey, hash])}`,
  );
  const body: TeacherClass = {
    class_id: classId,
    name: parsed.data.name,
    description: null,
    academic_year: parsed.data.academic_year,
    status: 'active',
    enrollment_open: true,
    state_version: 1,
    student_count: 0,
    word_count: 0,
    categories: [{ slug: `class-${classId}`, name_uk: 'Список викладача' }],
    join_credential: null,
  };
  const created = await createClass(deps.sql, {
    classId,
    teacherId: t.profile.user_id,
    name: parsed.data.name,
    academicYear: parsed.data.academic_year,
    now,
    eventId: deps.newId(),
    auditId: deps.newId(),
    idempotency: {
      actorSubject: input.authSubject,
      key: input.idempotencyKey,
      routeFingerprint: route,
      requestHash: hash,
      expiresAt: new Date(nowMs + IDEMPOTENCY_RETENTION_DAYS * 86_400_000).toISOString(),
      responseBody: body,
    },
  });
  if (created) return { ok: true, status: 201, body, replayed: false };
  const [same] = await readTeacherClasses(deps.sql, t.profile.user_id, classId);
  if (same)
    return { ok: true, status: 201, body: await toTeacherClass(deps, same), replayed: true };
  return {
    ok: false,
    code: 'VALIDATION_ERROR',
    details: { fields: ['name'], reason: 'class_name_taken' },
  };
}

export type RotateJoinCredentialResult =
  | { ok: true; status: 200; body: JoinCredentialDisplay; replayed: boolean }
  | Fail<
      | 'VALIDATION_ERROR'
      | 'FORBIDDEN'
      | 'RESOURCE_NOT_FOUND'
      | 'STATE_VERSION_CONFLICT'
      | 'STATE_TRANSITION_NOT_ALLOWED'
      | 'DEPENDENCY_UNAVAILABLE'
      | 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD'
    >;

export async function rotateClassJoinCredential(
  deps: TeacherDeps & ClassroomDeps,
  input: { authSubject: string; classId: string; idempotencyKey: string; body: unknown },
): Promise<RotateJoinCredentialResult> {
  const t = await activeTeacher(deps.sql, input.authSubject);
  if (!t.ok) return t;
  const parsed = RotateJoinCredentialRequest.safeParse(input.body);
  if (!parsed.success) return validation(parsed.error.issues);

  const nowMs = deps.now();
  const now = new Date(nowMs).toISOString();
  const route = ROTATE_JOIN_CREDENTIAL_ROUTE;
  const hash = await requestHash(route, { class_id: input.classId, ...parsed.data });
  const rec = await readIdempotency(deps.sql, input.authSubject, input.idempotencyKey, now);
  if (rec) {
    if (rec.route_fingerprint !== route || rec.request_hash !== hash)
      return { ok: false, code: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD' };
    return {
      ok: true,
      status: 200,
      body: rec.response_body as JoinCredentialDisplay,
      replayed: true,
    };
  }

  // Клас — лише свій (F.1 «teacher/admin»; іншого викладача не розкриваємо).
  const [cls] = /^[0-9a-f-]{36}$/i.test(input.classId)
    ? await readTeacherClasses(deps.sql, t.profile.user_id, input.classId)
    : [];
  if (!cls) return { ok: false, code: 'RESOURCE_NOT_FOUND' };
  if (cls.status !== 'active')
    return {
      ok: false,
      code: 'STATE_TRANSITION_NOT_ALLOWED',
      details: { reason: 'class_archived' },
    };
  if (Number(cls.state_version) !== parsed.data.expected_state_version)
    return {
      ok: false,
      code: 'STATE_VERSION_CONFLICT',
      details: { current_state_version: Number(cls.state_version) },
    };
  const key = deps.joinKeys().current;
  if (!key) return { ok: false, code: 'DEPENDENCY_UNAVAILABLE' };

  const token = generateJoinToken();
  const credentialId = deps.newId();
  const body: JoinCredentialDisplay = {
    class_id: cls.class_id,
    credential_id: credentialId,
    join_token: token,
    created_at: now,
    class_state_version: parsed.data.expected_state_version + 1,
  };
  const r = await rotateCredentialRow(deps.sql, {
    classId: cls.class_id,
    teacherId: t.profile.user_id,
    expectedStateVersion: parsed.data.expected_state_version,
    credentialId,
    tokenHash: await hashJoinToken(token),
    tokenFingerprint: await fingerprintJoinToken(token),
    ciphertextB64: await encryptJoinToken(key, token),
    keyVersion: key.version,
    now,
    eventId: deps.newId(),
    auditId: deps.newId(),
    idempotency: {
      actorSubject: input.authSubject,
      key: input.idempotencyKey,
      routeFingerprint: route,
      requestHash: hash,
      expiresAt: new Date(nowMs + IDEMPOTENCY_RETENTION_DAYS * 86_400_000).toISOString(),
      // Plaintext токена в idempotency-запис не пишемо (ТЗ §4.2) — повтор повертає без токена й клієнт перечитує клас.
      responseBody: { ...body, join_token: null },
    },
  });
  if (r.created !== 1) {
    const [now2] = await readTeacherClasses(deps.sql, t.profile.user_id, input.classId);
    return {
      ok: false,
      code: 'STATE_VERSION_CONFLICT',
      details: { current_state_version: now2 ? Number(now2.state_version) : null },
    };
  }
  return { ok: true, status: 200, body, replayed: false };
}

export type ClassAnalyticsResult =
  { ok: true; body: ClassAnalytics } | Fail<'FORBIDDEN' | 'RESOURCE_NOT_FOUND'>;

export async function getTeacherClassAnalytics(
  deps: { readonly sql: SqlClient },
  authSubject: string,
  classId: string,
): Promise<ClassAnalyticsResult> {
  const t = await activeTeacher(deps.sql, authSubject);
  if (!t.ok) return t;
  const [cls] = /^[0-9a-f-]{36}$/i.test(classId)
    ? await readTeacherClasses(deps.sql, t.profile.user_id, classId)
    : [];
  if (!cls) return { ok: false, code: 'RESOURCE_NOT_FOUND' };
  const rows = await readClassStudents(deps.sql, cls.class_id);
  const iso = (v: string | Date | null) => (v == null ? null : new Date(v).toISOString());
  return {
    ok: true,
    body: {
      class_id: cls.class_id,
      name: cls.name,
      word_count: Number(cls.word_count),
      students: rows.map((r) => ({
        student_id: r.student_id,
        username: r.username,
        display_name: r.display_name,
        joined_at: iso(r.joined_at)!,
        last_seen_at: iso(r.last_seen_at),
        introduced: Number(r.introduced),
        learning: Number(r.learning),
        green: Number(r.green),
        needs_review: Number(r.needs_review),
      })),
    },
  };
}

// ---------------------------------------------------------------- слова класу (ERRATA E-29, лише читання)

/** Клас цього викладача (чужий або неіснуючий — однаково RESOURCE_NOT_FOUND, як analytics). */
async function teacherClass(sql: SqlClient, authSubject: string, classId: string) {
  const t = await activeTeacher(sql, authSubject);
  if (!t.ok) return t;
  const [cls] = /^[0-9a-f-]{36}$/i.test(classId)
    ? await readTeacherClasses(sql, t.profile.user_id, classId)
    : [];
  if (!cls) return { ok: false as const, code: 'RESOURCE_NOT_FOUND' as const };
  return { ok: true as const, cls };
}

function toClassWord(r: TeacherWordRow): ClassWord {
  return {
    learning_item_id: r.learning_item_id,
    english_form: r.english_form,
    ukrainian_meaning: r.ukrainian_meaning,
    part_of_speech: r.part_of_speech,
    transcription: r.transcription || null,
    has_audio: Boolean(r.has_audio),
    has_image: Boolean(r.has_image),
  };
}

function toBaseWord(r: TeacherWordRow): BaseWord {
  const answers =
    typeof r.accepted_answers === 'string' ? JSON.parse(r.accepted_answers) : r.accepted_answers;
  const values = (lang: string) =>
    (Array.isArray(answers) ? answers : [])
      .filter(
        (a: { lang?: string; value?: unknown }) => a.lang === lang && typeof a.value === 'string',
      )
      .map((a: { value: string }) => a.value);
  return {
    ...toClassWord(r),
    in_class: Boolean(r.in_class),
    english_variants: values('en'),
    ukrainian_variants: values('uk'),
  };
}

export type ClassWordsResult =
  { ok: true; body: ClassWordList } | Fail<'FORBIDDEN' | 'RESOURCE_NOT_FOUND'>;

/** Слова бази класу з ознаками «є звук / малюнок / транскрипція» (docs/CLASS_WORD_LISTS_PLAN.md, PR-1). */
export async function getTeacherClassWords(
  deps: { readonly sql: SqlClient },
  authSubject: string,
  classId: string,
): Promise<ClassWordsResult> {
  const c = await teacherClass(deps.sql, authSubject, classId);
  if (!c.ok) return c;
  const rows = await readTeacherWords(deps.sql, c.cls.class_id, true);
  return {
    ok: true,
    body: {
      class_id: c.cls.class_id,
      name: c.cls.name,
      uses_whole_base: categoriesOf(c.cls).length === 0,
      words: rows.map((r) => ({
        ...toClassWord(r),
        removable: Boolean(r.removable),
        own: Boolean(r.own),
      })),
    },
  };
}

export type WordListCheckResult =
  { ok: true; body: WordListCheck } | Fail<'FORBIDDEN' | 'RESOURCE_NOT_FOUND' | 'VALIDATION_ERROR'>;

/**
 * Звіряє вставлений викладачем список із базою. Нічого не записує (ні слів, ні подій, ні idempotency) — тому без
 * Idempotency-Key; повтор безпечний. Межі: WORD_LIST_MAX_LINES непорожніх рядків, WORD_LIST_MAX_CHARS символів.
 */
export async function checkTeacherWordList(
  deps: { readonly sql: SqlClient },
  authSubject: string,
  classId: string,
  body: unknown,
): Promise<WordListCheckResult> {
  const req = WordListCheckRequest.safeParse(body);
  const lines = req.success ? req.data.text.split(/\r\n|\r|\n/).filter((l) => l.trim()).length : 0;
  if (!req.success || lines > WORD_LIST_MAX_LINES)
    return { ok: false, code: 'VALIDATION_ERROR', details: { fields: ['text'] } };
  const c = await teacherClass(deps.sql, authSubject, classId);
  if (!c.ok) return c;
  const rows = await readTeacherWords(deps.sql, c.cls.class_id, false);
  return { ok: true, body: checkWordList(c.cls.class_id, req.data.text, rows.map(toBaseWord)) };
}

export type ChangeClassWordsResult =
  | { ok: true; status: 200; body: ClassWordsChange; replayed: boolean }
  | Fail<
      | 'FORBIDDEN'
      | 'RESOURCE_NOT_FOUND'
      | 'VALIDATION_ERROR'
      | 'STATE_TRANSITION_NOT_ALLOWED'
      | 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD'
    >;

/**
 * Власні слова (E-36): якщо таке слово з цим значенням уже є в базі або серед власних слів класу, береться воно
 * (з озвучкою й картинкою), а не дублікат; інакше — нове.
 */
async function resolveNewWords(sql: SqlClient, classId: string, items: readonly NewClassWord[]) {
  if (items.length === 0) return { existing: [], create: [] };
  const byForm = new Map<string, BaseWord[]>();
  for (const w of (await readTeacherWords(sql, classId, false)).map(toBaseWord)) {
    const k = normalizeEnglish(w.english_form);
    byForm.set(k, [...(byForm.get(k) ?? []), w]);
  }
  const existing: string[] = [];
  const create = new Map<string, Awaited<ReturnType<typeof newOwnWord>>>();
  for (const item of items) {
    const same = byForm
      .get(normalizeEnglish(item.english_form))
      ?.find((w) => meaningMatches(w, item.ukrainian_meaning));
    if (same) existing.push(same.learning_item_id);
    else {
      const w = await newOwnWord(classId, item);
      create.set(w.learning_item_id, w);
    }
  }
  return { existing, create: [...create.values()] };
}

/**
 * Додає слова бази до класу і/або прибирає додані (E-33). Команда описує зміну, а не весь список, тож порядок двох
 * команд не затирає чужих змін — expected_state_version не потрібен; повтор тієї самої команди безпечний.
 */
export async function changeTeacherClassWords(
  deps: ClassroomDeps,
  input: { authSubject: string; classId: string; idempotencyKey: string; body: unknown },
): Promise<ChangeClassWordsResult> {
  const t = await activeTeacher(deps.sql, input.authSubject);
  if (!t.ok) return t;
  const parsed = ClassWordsChangeRequest.safeParse(input.body);
  if (!parsed.success) return validation(parsed.error.issues);

  const nowMs = deps.now();
  const now = new Date(nowMs).toISOString();
  const route = CHANGE_CLASS_WORDS_ROUTE;
  const hash = await requestHash(route, { class_id: input.classId, ...parsed.data });
  const rec = await readIdempotency(deps.sql, input.authSubject, input.idempotencyKey, now);
  if (rec) {
    if (rec.route_fingerprint !== route || rec.request_hash !== hash)
      return { ok: false, code: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD' };
    return { ok: true, status: 200, body: rec.response_body as ClassWordsChange, replayed: true };
  }

  const c = await teacherClass(deps.sql, input.authSubject, input.classId);
  if (!c.ok) return c;
  const words = await resolveNewWords(deps.sql, c.cls.class_id, parsed.data.create);
  const body =
    c.cls.status === 'active'
      ? await changeClassWords(deps.sql, {
          classId: c.cls.class_id,
          teacherId: t.profile.user_id,
          add: [...parsed.data.add, ...words.existing],
          create: words.create,
          remove: parsed.data.remove,
          now,
          eventId: deps.newId(),
          auditId: deps.newId(),
          idempotency: {
            actorSubject: input.authSubject,
            key: input.idempotencyKey,
            routeFingerprint: route,
            requestHash: hash,
            expiresAt: new Date(nowMs + IDEMPOTENCY_RETENTION_DAYS * 86_400_000).toISOString(),
          },
        })
      : null;
  if (!body)
    return {
      ok: false,
      code: 'STATE_TRANSITION_NOT_ALLOWED',
      details: { reason: 'class_archived' },
    };
  return { ok: true, status: 200, body, replayed: false };
}
