/**
 * Класи Stage 1 (ТЗ v1.2 §4–5, §12–14; Arch v1.4 F.1 Class/Join/Teacher; ADR-0014, D-40).
 * - joinClass — `POST /api/v1/class-joins` (student): автоматичний вступ за посиланням → класний контекст;
 * - listContexts — `GET /api/v1/contexts` (session): контексти учня з назвою класу й викладачем;
 * - listTeacherClasses — `GET /api/v1/teacher/classes` (active teacher, ERRATA E-20);
 * - rotateJoinCredential — `POST /api/v1/classes/{id}/join-credential/rotate` (class teacher);
 * - getTeacherClassAnalytics — `GET /api/v1/teacher/classes/{id}/analytics` (class teacher).
 * Хто питає й з якою роллю — лише з БД (Arch §11.2).
 */
import {
  type ClassAnalytics,
  type ContextSummary,
  JoinClassRequest,
  type JoinCredentialDisplay,
  type JoinOutcome,
  RotateJoinCredentialRequest,
  type TeacherClass,
} from '@ew/contracts/classes';
import {
  joinClassActive,
  readClassContext,
  readClassStudents,
  readJoinTarget,
  readStudentContexts,
  readStudentMemberships,
  readTeacherClasses,
  rotateJoinCredential as rotateCredentialRow,
  type TeacherClassRow,
} from '@ew/db/commands/classroom';
import { readIdempotency } from '@ew/db/commands/practice-answer';
import { readUserProfileBySubject, type UserProfileRow } from '@ew/db/queries/user-profile';
import type { SqlClient } from '@ew/db/sql';
import { toLearningContext } from '../context/ensure-self-context';
import { IDEMPOTENCY_RETENTION_DAYS, requestHash } from '../idempotency';
import {
  decryptJoinToken,
  encryptJoinToken,
  fingerprintJoinToken,
  generateJoinToken,
  hashJoinToken,
  type JoinKey,
} from './join-token';

export const JOIN_CLASS_ROUTE = 'POST /api/v1/class-joins';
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
    categories: typeof r.categories === 'string' ? JSON.parse(r.categories) : r.categories,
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
