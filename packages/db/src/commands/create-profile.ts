import type { SqlClient } from '../sql';

export interface CreateProfileCommand {
  readonly userId: string;
  readonly authSubject: string;
  readonly username: string;
  readonly displayName: string | null;
  readonly birthYear: number | null;
  readonly role: 'student' | 'teacher';
  readonly profileTimezone: string;
  /** ТЗ v1.2 §3.2: викладач після самореєстрації — Pending + заявка для адміністратора. */
  readonly teacherApplicationId: string;
  readonly teacherPolicyVersion: string;
  readonly now: string;
  readonly idempotency: {
    readonly key: string;
    readonly routeFingerprint: string;
    readonly requestHash: string;
    readonly expiresAt: string;
    /** Тіло відповіді, яке поверне повтор з тим самим ключем. */
    readonly responseBody: unknown;
  };
}

/**
 * Один атомарний оператор (ADR-0003): профіль → (заявка викладача) → idempotency-запис.
 * `ON CONFLICT DO NOTHING` на `user_profiles` (UNIQUE auth_subject / username_norm): профіль не створено —
 * викликач перечитує стан. Повертає `true`, якщо профіль створено цим викликом.
 */
export async function insertProfile(sql: SqlClient, c: CreateProfileCommand): Promise<boolean> {
  const rows = await sql.query<{ created: number }>(
    `WITH p AS (
       INSERT INTO user_profiles (user_id, auth_subject, username, username_norm, display_name, birth_year, role,
         teacher_status, profile_timezone, created_at, updated_at)
       VALUES ($1, $2, $3, lower($3), $4, $5, $6, CASE WHEN $6 = 'teacher' THEN 'pending' END, $7, $8, $8)
       ON CONFLICT DO NOTHING
       RETURNING user_id),
     ta AS (
       INSERT INTO teacher_applications (teacher_application_id, user_id, state, policy_version, submitted_at)
       SELECT $9, user_id, 'pending', $10, $8 FROM p WHERE $6 = 'teacher'
       RETURNING 1),
     i AS (
       INSERT INTO idempotency_records (actor_subject, idempotency_key, route_fingerprint, request_hash, response_status,
         response_body, created_at, expires_at)
       SELECT $2, $11, $12, $13, 201, $14::jsonb, $8, $15 FROM p
       ON CONFLICT (actor_subject, idempotency_key) DO UPDATE SET route_fingerprint = EXCLUDED.route_fingerprint,
         request_hash = EXCLUDED.request_hash, response_status = EXCLUDED.response_status,
         response_body = EXCLUDED.response_body, created_at = EXCLUDED.created_at, expires_at = EXCLUDED.expires_at
         WHERE idempotency_records.expires_at <= $8::timestamptz
       RETURNING 1)
     SELECT (SELECT count(*) FROM p)::int AS created`,
    [
      c.userId,
      c.authSubject,
      c.username,
      c.displayName,
      c.birthYear,
      c.role,
      c.profileTimezone,
      c.now,
      c.teacherApplicationId,
      c.teacherPolicyVersion,
      c.idempotency.key,
      c.idempotency.routeFingerprint,
      c.idempotency.requestHash,
      JSON.stringify(c.idempotency.responseBody),
      c.idempotency.expiresAt,
    ],
  );
  return Number(rows[0]?.created ?? 0) === 1;
}
