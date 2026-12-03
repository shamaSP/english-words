import { z } from 'zod';
import { StateVersion, Uuid } from './common.ts';

/**
 * Arch v1.4 F.1: `GET /api/v1/me` → `200 UserProfile`. Appendix F називає лише тип, тож поля взято з
 * `user_profiles` (Arch App E) — без жодного нового стану. Внутрішній `auth_subject` і службові мітки
 * (`deleted_at`, `anonymized_at`, `created_at`) не віддаються: провайдер — деталь `packages/auth` (Arch §11),
 * видалений профіль не існує для API. ТЗ v1.2 §3.1: повна дата народження не збирається — лише рік.
 */
export const UserProfile = z
  .object({
    user_id: Uuid,
    username: z.string().min(1),
    display_name: z.string().nullable(),
    birth_year: z.int().min(1900).max(2100).nullable(),
    role: z.enum(['student', 'teacher', 'admin']),
    account_status: z.enum(['active', 'suspended']),
    teacher_status: z.enum(['pending', 'active', 'rejected', 'suspended']).nullable(),
    profile_timezone: z.string().min(1),
    email: z.string().nullable(),
    email_verified: z.boolean(),
    last_active_context_id: Uuid.nullable(),
    state_version: StateVersion,
  })
  .strict();
export type UserProfile = z.infer<typeof UserProfile>;

/**
 * ERRATA E-09 / ADR-0007: тіло `POST /api/v1/me` (createProfile). ТЗ v1.2 §3.1: учень — рік народження обов'язковий,
 * повна дата не збирається; §3.2: викладач реєструється сам → Pending. `admin` самостійно не реєструється (ТЗ §2).
 * Username — не з клієнта: сервер бере його з провайдера (Arch §11.1).
 */
export const CreateProfileRequest = z
  .object({
    role: z.enum(['student', 'teacher']),
    birth_year: z.int().min(1900).max(2100).nullable().optional(),
    profile_timezone: z.string().min(1).max(64),
    // Технічна межа довжини (захист від зловживань), не продуктове правило.
    display_name: z.string().trim().min(1).max(100).nullable().optional(),
  })
  .strict()
  .refine((b) => b.role !== 'student' || b.birth_year != null, {
    message: 'birth_year is required for students (ТЗ §3.1)',
    path: ['birth_year'],
  });
export type CreateProfileRequest = z.infer<typeof CreateProfileRequest>;
