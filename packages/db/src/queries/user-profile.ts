import type { SqlClient } from '../sql';

/** Рядок `user_profiles` (Arch App E), потрібний для ідентичності запиту. */
export interface UserProfileRow {
  user_id: string;
  username: string;
  display_name: string | null;
  birth_year: number | null;
  role: 'student' | 'teacher' | 'admin';
  account_status: 'active' | 'suspended';
  teacher_status: 'pending' | 'active' | 'rejected' | 'suspended' | null;
  profile_timezone: string;
  email: string | null;
  email_verified_at: string | Date | null;
  last_active_context_id: string | null;
  state_version: string | number;
  deleted_at: string | Date | null;
  anonymized_at: string | Date | null;
}

/** Профіль за subject провайдера (`auth_subject` UNIQUE). Один оператор, без транзакції (ADR-0003). */
export async function readUserProfileBySubject(
  sql: SqlClient,
  authSubject: string,
): Promise<UserProfileRow | null> {
  const rows = await sql.query<UserProfileRow>(
    `SELECT user_id, username, display_name, birth_year, role, account_status, teacher_status, profile_timezone,
            email, email_verified_at, last_active_context_id, state_version, deleted_at, anonymized_at
       FROM user_profiles WHERE auth_subject = $1`,
    [authSubject],
  );
  return rows[0] ?? null;
}
