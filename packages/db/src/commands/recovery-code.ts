import type { SqlClient } from '../sql';

/**
 * Recovery-код учня (ТЗ v1.2 §3.1, INV-039; ADR-0004 п. 2, ADR-0008). У БД — лише hash; відкритий код сюди не потрапляє.
 * Довговічний життєвий цикл тримає partial UNIQUE `uq_user_active_recovery_code` (Arch App E): на учня — щонайбільше один
 * невикористаний невідкликаний код.
 */

/** Дії в `audit_events.action` (ТЗ §3.1: «recovery action audit-ується без логування plaintext secret»). */
export const RECOVERY_AUDIT = {
  issued: 'recovery_code.issued',
  redeemed: 'recovery_code.redeemed',
  rejected: 'recovery_code.redeem_rejected',
} as const;

export interface IssueRecoveryCodeCommand {
  readonly userId: string;
  readonly recoveryMethodId: string;
  readonly secretHash: string;
  readonly auditEventId: string;
  readonly requestId: string | null;
  readonly now: string;
  readonly idempotency: {
    readonly actorSubject: string;
    readonly key: string;
    readonly routeFingerprint: string;
    readonly requestHash: string;
    readonly expiresAt: string;
    /** Тіло для повтору — без відкритого коду. */
    readonly replayBody: unknown;
  };
}

/**
 * Один атомарний оператор (ADR-0003): відкликати чинний код → створити новий → audit → idempotency-запис.
 * Порядок гарантовано: `n` читає `r` у WHERE, тож відкликання завершується до вставки (інакше partial UNIQUE спрацював би).
 * Захисна умова в SQL (активний невидалений учень) — щоб перевірка й запис не розходилися в часі.
 * Повертає `issued = false`, якщо умову не виконано.
 */
export async function issueRecoveryCode(
  sql: SqlClient,
  c: IssueRecoveryCodeCommand,
): Promise<{ issued: boolean; revoked: number }> {
  const rows = await sql.query<{ issued: number; revoked: number }>(
    `WITH u AS (
       SELECT user_id FROM user_profiles
        WHERE user_id = $1 AND role = 'student' AND account_status = 'active'
          AND deleted_at IS NULL AND anonymized_at IS NULL),
     r AS (
       UPDATE recovery_methods SET revoked_at = $4
        WHERE user_id IN (SELECT user_id FROM u) AND method_type = 'recovery_code'
          AND used_at IS NULL AND revoked_at IS NULL
       RETURNING recovery_method_id),
     n AS (
       INSERT INTO recovery_methods (recovery_method_id, user_id, method_type, secret_hash, created_at)
       SELECT $2, user_id, 'recovery_code', $3, $4 FROM u WHERE (SELECT count(*) FROM r) >= 0
       RETURNING recovery_method_id),
     a AS (
       INSERT INTO audit_events (audit_event_id, actor_user_id, action, target_type, target_id, request_id,
         occurred_at, metadata)
       SELECT $5, $1, '${RECOVERY_AUDIT.issued}', 'recovery_method', recovery_method_id, $6, $4,
              jsonb_build_object('revoked_count', (SELECT count(*) FROM r))
         FROM n
       RETURNING 1),
     i AS (
       INSERT INTO idempotency_records (actor_subject, idempotency_key, route_fingerprint, request_hash, response_status,
         response_body, created_at, expires_at)
       SELECT $7, $8, $9, $10, 201, $11::jsonb, $4, $12 FROM n
       ON CONFLICT (actor_subject, idempotency_key) DO UPDATE SET route_fingerprint = EXCLUDED.route_fingerprint,
         request_hash = EXCLUDED.request_hash, response_status = EXCLUDED.response_status,
         response_body = EXCLUDED.response_body, created_at = EXCLUDED.created_at, expires_at = EXCLUDED.expires_at
         WHERE idempotency_records.expires_at <= $4::timestamptz
       RETURNING 1)
     SELECT (SELECT count(*) FROM n)::int AS issued, (SELECT count(*) FROM r)::int AS revoked,
            (SELECT count(*) FROM a)::int AS audited, (SELECT count(*) FROM i)::int AS stored`,
    [
      c.userId,
      c.recoveryMethodId,
      c.secretHash,
      c.now,
      c.auditEventId,
      c.requestId,
      c.idempotency.actorSubject,
      c.idempotency.key,
      c.idempotency.routeFingerprint,
      c.idempotency.requestHash,
      JSON.stringify(c.idempotency.replayBody),
      c.idempotency.expiresAt,
    ],
  );
  return { issued: Number(rows[0]?.issued ?? 0) === 1, revoked: Number(rows[0]?.revoked ?? 0) };
}

export interface ClaimedRecoveryCode {
  recovery_method_id: string;
  user_id: string;
  auth_subject: string;
}

/**
 * Атомарно позначити код використаним (одноразовість — INV-039). Лише для активного невидаленого учня.
 * `null` — немає такого користувача, код невірний / використаний / відкликаний (викликач не розрізняє — анти-енумерація).
 */
export async function claimRecoveryCode(
  sql: SqlClient,
  usernameNorm: string,
  secretHash: string,
  now: string,
): Promise<ClaimedRecoveryCode | null> {
  const rows = await sql.query<ClaimedRecoveryCode>(
    `UPDATE recovery_methods rm SET used_at = $3
       FROM user_profiles u
      WHERE rm.user_id = u.user_id AND u.username_norm = $1 AND u.role = 'student'
        AND u.account_status = 'active' AND u.deleted_at IS NULL AND u.anonymized_at IS NULL
        AND rm.method_type = 'recovery_code' AND rm.secret_hash = $2
        AND rm.used_at IS NULL AND rm.revoked_at IS NULL
    RETURNING rm.recovery_method_id, u.user_id, u.auth_subject`,
    [usernameNorm, secretHash, now],
  );
  return rows[0] ?? null;
}

/**
 * Компенсація, якщо провайдер відхилив новий пароль (слабкий/скомпрометований): код повертається в обіг, щоб дитина
 * могла спробувати інший пароль. Лише якщо його не чіпали після нашого claim і немає іншого активного коду.
 */
export async function releaseRecoveryCode(
  sql: SqlClient,
  recoveryMethodId: string,
  usedAt: string,
): Promise<boolean> {
  const rows = await sql.query<{ recovery_method_id: string }>(
    `UPDATE recovery_methods rm SET used_at = NULL
      WHERE rm.recovery_method_id = $1 AND rm.used_at = $2::timestamptz AND rm.revoked_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM recovery_methods o
                         WHERE o.user_id = rm.user_id AND o.method_type = 'recovery_code'
                           AND o.used_at IS NULL AND o.revoked_at IS NULL)
    RETURNING rm.recovery_method_id`,
    [recoveryMethodId, usedAt],
  );
  return rows.length === 1;
}

export interface CompleteRecoveryCommand {
  readonly userId: string;
  readonly usedRecoveryMethodId: string;
  readonly newRecoveryMethodId: string;
  readonly newSecretHash: string;
  readonly auditEventId: string;
  readonly requestId: string | null;
  readonly now: string;
}

/** Після зміни пароля: новий код замість використаного + audit — один оператор. */
export async function completeRecovery(
  sql: SqlClient,
  c: CompleteRecoveryCommand,
): Promise<boolean> {
  const rows = await sql.query<{ issued: number }>(
    `WITH n AS (
       INSERT INTO recovery_methods (recovery_method_id, user_id, method_type, secret_hash, created_at)
       VALUES ($1, $2, 'recovery_code', $3, $4)
       ON CONFLICT DO NOTHING
       RETURNING recovery_method_id),
     a AS (
       INSERT INTO audit_events (audit_event_id, actor_user_id, action, target_type, target_id, request_id,
         occurred_at, metadata)
       VALUES ($5, $2, '${RECOVERY_AUDIT.redeemed}', 'recovery_method', $6, $7, $4,
               jsonb_build_object('new_code_issued', (SELECT count(*) FROM n) = 1))
       RETURNING 1)
     SELECT (SELECT count(*) FROM n)::int AS issued, (SELECT count(*) FROM a)::int AS audited`,
    [
      c.newRecoveryMethodId,
      c.userId,
      c.newSecretHash,
      c.now,
      c.auditEventId,
      c.usedRecoveryMethodId,
      c.requestId,
    ],
  );
  return Number(rows[0]?.issued ?? 0) === 1;
}

/**
 * Невдала спроба — для rate limit (ТЗ §20.24/Arch §17: login/recovery fail closed). Ключ облікового запису — hash
 * нормалізованого username (не сам username): журнал не стає списком «хто кого намагався відновити».
 */
export async function recordRejectedRecovery(
  sql: SqlClient,
  a: { auditEventId: string; accountKey: string; requestId: string | null; now: string },
): Promise<void> {
  await sql.query(
    `INSERT INTO audit_events (audit_event_id, action, target_type, request_id, occurred_at, metadata)
     VALUES ($1, '${RECOVERY_AUDIT.rejected}', 'recovery_attempt', $2, $3, jsonb_build_object('account_key', $4::text))`,
    [a.auditEventId, a.requestId, a.now, a.accountKey],
  );
}

/** Кількість відхилених спроб з `since`: для облікового запису та загалом. */
export async function countRejectedRecoveries(
  sql: SqlClient,
  accountKey: string,
  since: string,
): Promise<{ account: number; total: number }> {
  const rows = await sql.query<{ account: number; total: number }>(
    `SELECT count(*) FILTER (WHERE metadata->>'account_key' = $1)::int AS account, count(*)::int AS total
       FROM audit_events WHERE action = '${RECOVERY_AUDIT.rejected}' AND occurred_at > $2::timestamptz`,
    [accountKey, since],
  );
  return { account: Number(rows[0]?.account ?? 0), total: Number(rows[0]?.total ?? 0) };
}
