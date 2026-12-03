import { z } from 'zod';
import { StateVersion, Uuid } from './common.ts';
import { LearningContext } from './contexts.ts';

/** Ідентифікатори класу й credential: службова процедура створює їх детерміновано (UUID v5), API — UUIDv7. */
const ClassId = z.uuid();

/**
 * Класи (ТЗ v1.2 §4–5, Arch v1.4 F.1 Class/Join/Teacher, ADR-0014).
 * Поля — з таблиць Arch App E (`classes`, `class_join_credentials`, `class_memberships`), без нового стану.
 */

/**
 * Токен посилання-запрошення (ТЗ §4.2: «достатня ентропія для online credential»): 16 випадкових байтів у base64url
 * (22 символи). Межі 20–64 — технічні, щоб не приймати сміття.
 */
export const JoinToken = z.string().regex(/^[A-Za-z0-9_-]{20,64}$/);

/** `POST /api/v1/class-joins` (joinClass): учень надсилає лише токен; class_id визначає сервер (ТЗ §4.3). */
export const JoinClassRequest = z.object({ join_token: JoinToken }).strict();
export type JoinClassRequest = z.infer<typeof JoinClassRequest>;

/** Клас і викладач, як їх бачить учасник (вивіска класу на HOME, DS v1.4 §9B). Без коду приєднання (ТЗ §4.2). */
export const ClassInfo = z
  .object({
    class_id: ClassId,
    name: z.string().min(1),
    teacher_name: z.string().min(1),
  })
  .strict();
export type ClassInfo = z.infer<typeof ClassInfo>;

/**
 * `200 JoinOutcome(active|pending)`. `pending` (режим «з підтвердженням», JoinRequest) у Stage 1 ще не реалізовано
 * (CONFLICTS N-41) — клас «automatic» завжди дає `active` з класним контекстом.
 */
export const JoinOutcome = z
  .object({
    outcome: z.enum(['active', 'pending']),
    class: ClassInfo,
    context: LearningContext.nullable(),
  })
  .strict();
export type JoinOutcome = z.infer<typeof JoinOutcome>;

/** `200 ContextSummary[]` (listContexts): контексти учня; `class` — для класного контексту. */
export const ContextSummary = z
  .object({
    context: LearningContext,
    class: ClassInfo.nullable(),
    last_active: z.boolean(),
  })
  .strict();
export type ContextSummary = z.infer<typeof ContextSummary>;
export const ContextSummaryList = z.array(ContextSummary);

/** Поточне посилання-запрошення для повторного показу викладачу (ТЗ §4.2; Arch «JoinCredentialDisplay»). */
export const JoinCredentialDisplay = z
  .object({
    class_id: ClassId,
    credential_id: ClassId,
    /** null — повтор команди тим самим Idempotency-Key: plaintext не зберігається (ТЗ §4.2), клієнт перечитує клас. */
    join_token: JoinToken.nullable(),
    created_at: z.string(),
    class_state_version: StateVersion,
  })
  .strict();
export type JoinCredentialDisplay = z.infer<typeof JoinCredentialDisplay>;

/** `POST /api/v1/classes/{id}/join-credential/rotate`: Idempotency-Key + expected_state_version класу. */
export const RotateJoinCredentialRequest = z
  .object({ expected_state_version: StateVersion })
  .strict();
export type RotateJoinCredentialRequest = z.infer<typeof RotateJoinCredentialRequest>;

/** Клас у кабінеті викладача (`GET /api/v1/teacher/classes`, ERRATA E-20). */
export const TeacherClass = z
  .object({
    class_id: ClassId,
    name: z.string(),
    description: z.string().nullable(),
    academic_year: z.string().nullable(),
    status: z.enum(['active', 'archived']),
    enrollment_open: z.boolean(),
    state_version: StateVersion,
    student_count: z.int().min(0),
    word_count: z.int().min(0),
    categories: z.array(z.object({ slug: z.string(), name_uk: z.string() }).strict()),
    /** null — активного посилання немає (ще не створено або відкликано). */
    join_credential: JoinCredentialDisplay.nullable(),
  })
  .strict();
export type TeacherClass = z.infer<typeof TeacherClass>;
export const TeacherClassList = z.array(TeacherClass);

/** Рядок учня в `200 ClassAnalytics` (ТЗ §12–13: викладач бачить прогрес свого класу, без Self-контексту). */
export const ClassStudentProgress = z
  .object({
    student_id: Uuid,
    username: z.string(),
    display_name: z.string().nullable(),
    joined_at: z.string(),
    last_seen_at: z.string().nullable(),
    /** Введені в навчання (є стан у класному контексті). */
    introduced: z.int().min(0),
    /** У процесі: learning / ready_for_test / relearning / ready_for_retest. */
    learning: z.int().min(0),
    /** Підтверджені TEST або вхідним контролем (листки на дереві). */
    green: z.int().min(0),
    /** Потребують повторення: suspect / yellow / fallen. */
    needs_review: z.int().min(0),
  })
  .strict();
export type ClassStudentProgress = z.infer<typeof ClassStudentProgress>;

export const ClassAnalytics = z
  .object({
    class_id: ClassId,
    name: z.string(),
    word_count: z.int().min(0),
    students: z.array(ClassStudentProgress),
  })
  .strict();
export type ClassAnalytics = z.infer<typeof ClassAnalytics>;
