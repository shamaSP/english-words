/**
 * getMe — Arch v1.4 F.1 `GET /api/v1/me` (auth: session).
 * Ідентичність і статус — лише з PostgreSQL (Arch v1.4 §11: провайдер дає subject, не роль).
 * ТЗ v1.2 §3.3: Suspended блокує доступ, прогрес не стирається → FORBIDDEN.
 * Видалений/анонімізований профіль для API не існує → RESOURCE_NOT_FOUND.
 * Профілю ще немає (Clerk-акаунт без продуктового профілю) → RESOURCE_NOT_FOUND; як його створювати — CONFLICTS N-16.
 */
import type { UserProfile } from '@ew/contracts/identity';
import { readUserProfileBySubject, type UserProfileRow } from '@ew/db/queries/user-profile';
import type { SqlClient } from '@ew/db/sql';

export interface GetMeDeps {
  readonly sql: SqlClient;
}

export type GetMeResult =
  { ok: true; profile: UserProfile } | { ok: false; code: 'RESOURCE_NOT_FOUND' | 'FORBIDDEN' };

export function toUserProfile(r: UserProfileRow): UserProfile {
  return {
    user_id: r.user_id,
    username: r.username,
    display_name: r.display_name,
    birth_year: r.birth_year == null ? null : Number(r.birth_year),
    role: r.role,
    account_status: r.account_status,
    teacher_status: r.teacher_status,
    profile_timezone: r.profile_timezone,
    email: r.email,
    email_verified: r.email_verified_at != null,
    last_active_context_id: r.last_active_context_id,
    state_version: Number(r.state_version),
  };
}

export async function getMe(deps: GetMeDeps, authSubject: string): Promise<GetMeResult> {
  const row = await readUserProfileBySubject(deps.sql, authSubject);
  if (!row || row.deleted_at != null || row.anonymized_at != null)
    return { ok: false, code: 'RESOURCE_NOT_FOUND' };
  if (row.account_status !== 'active') return { ok: false, code: 'FORBIDDEN' };
  return { ok: true, profile: toUserProfile(row) };
}
