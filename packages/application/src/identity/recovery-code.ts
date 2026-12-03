/**
 * Recovery-код учня — ERRATA E-10, ADR-0008 (ТЗ v1.2 §3.1, INV-039; ADR-0004 п. 2).
 *
 * issueRecoveryCode (`POST /api/v1/me/recovery-code`, auth: student): новий код, попередній невикористаний — revoke
 *   атомарно. Відкритий код повертається лише у першій відповіді; повтор з тим самим Idempotency-Key — `recovery_code: null`.
 * redeemRecoveryCode (`POST /api/v1/recovery/redeem`, public): username + код + новий пароль. Код одноразовий
 *   (атомарний claim); новий пароль ставить провайдер (Clerk) і завершує інші сесії; видається новий код.
 *   Відмова однакова для «немає користувача» і «невірний код» (анти-енумерація, ADR-0004 vector 5).
 *   Rate limit — у БД, fail closed (ТЗ §20.24 / Arch §17): недоступна БД → 503, а не «без обмежень».
 */
import {
  IssueRecoveryCodeRequest,
  type RecoveryCodeIssued,
  type RecoveryRedeemed,
  RedeemRecoveryCodeRequest,
} from '@ew/contracts/recovery';
import { readIdempotency } from '@ew/db/commands/practice-answer';
import {
  claimRecoveryCode,
  completeRecovery,
  countRejectedRecoveries,
  issueRecoveryCode as insertRecoveryCode,
  recordRejectedRecovery,
  releaseRecoveryCode,
} from '@ew/db/commands/recovery-code';
import { readUserProfileBySubject } from '@ew/db/queries/user-profile';
import type { SqlClient } from '@ew/db/sql';
import { IDEMPOTENCY_RETENTION_DAYS, requestHash } from '../idempotency';

export const ISSUE_RECOVERY_CODE_ROUTE = 'POST /api/v1/me/recovery-code';

/**
 * Технічні межі rate limit (ADR-0008; ТЗ §20.24 вимагає обмеження, числа не задає).
 * На обліковий запис — проти підбору; загальна межа — проти навантаження на БД.
 * Код має 128 біт ентропії, тож межі захищають ресурси, а не ентропію.
 */
export const RECOVERY_RATE_LIMIT = { windowMinutes: 15, perAccount: 5, total: 300 } as const;

/** Arch v1.4 §11.1: username — lowercase Latin, цифри, underscore. */
const USERNAME = /^[a-z0-9_]+$/;

export interface RecoveryCodes {
  /** Новий відкритий код (лише для відповіді; ніде не зберігається). */
  generate(): string;
  /** SHA-256 нормалізованого коду; `null` — введення не схоже на код. */
  hash(input: string): Promise<string | null>;
}

export interface IssueRecoveryCodeDeps {
  readonly sql: SqlClient;
  readonly now: () => number;
  readonly newId: () => string;
  readonly codes: RecoveryCodes;
}

export type IssueRecoveryCodeResult =
  | { ok: true; status: 201; body: RecoveryCodeIssued; replayed: boolean }
  | {
      ok: false;
      code:
        | 'VALIDATION_ERROR'
        | 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD'
        | 'FORBIDDEN'
        | 'RESOURCE_NOT_FOUND';
      details?: Record<string, unknown>;
    };

export async function issueRecoveryCode(
  deps: IssueRecoveryCodeDeps,
  input: { authSubject: string; idempotencyKey: string; body: unknown; requestId?: string | null },
): Promise<IssueRecoveryCodeResult> {
  const parsed = IssueRecoveryCodeRequest.safeParse(input.body ?? {});
  if (!parsed.success)
    return { ok: false, code: 'VALIDATION_ERROR', details: { fields: ['body'] } };
  const nowMs = deps.now();
  const now = new Date(nowMs).toISOString();

  const hash = await requestHash(ISSUE_RECOVERY_CODE_ROUTE, parsed.data);
  const rec = await readIdempotency(deps.sql, input.authSubject, input.idempotencyKey, now);
  if (rec) {
    if (rec.route_fingerprint !== ISSUE_RECOVERY_CODE_ROUTE || rec.request_hash !== hash) {
      return { ok: false, code: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD' };
    }
    return { ok: true, status: 201, body: rec.response_body as RecoveryCodeIssued, replayed: true };
  }

  const row = await readUserProfileBySubject(deps.sql, input.authSubject);
  if (!row || row.deleted_at != null || row.anonymized_at != null)
    return { ok: false, code: 'RESOURCE_NOT_FOUND' };
  // ТЗ §3.1: recovery-код — механізм учня; персонал відновлюється через адміністратора (§3.2, ADR-0006).
  if (row.account_status !== 'active' || row.role !== 'student')
    return { ok: false, code: 'FORBIDDEN' };

  const plain = deps.codes.generate();
  const secretHash = await deps.codes.hash(plain);
  if (!secretHash) throw new Error('generated recovery code failed normalization');
  const recoveryMethodId = deps.newId();
  const replayBody: RecoveryCodeIssued = {
    recovery_method_id: recoveryMethodId,
    created_at: now,
    recovery_code: null,
  };
  const r = await insertRecoveryCode(deps.sql, {
    userId: row.user_id,
    recoveryMethodId,
    secretHash,
    auditEventId: deps.newId(),
    requestId: input.requestId ?? null,
    now,
    idempotency: {
      actorSubject: input.authSubject,
      key: input.idempotencyKey,
      routeFingerprint: ISSUE_RECOVERY_CODE_ROUTE,
      requestHash: hash,
      expiresAt: new Date(nowMs + IDEMPOTENCY_RETENTION_DAYS * 86_400_000).toISOString(),
      replayBody,
    },
  });
  // Між читанням і записом статус змінився (suspend/delete) — захисна умова в SQL не дала видати код.
  if (!r.issued) return { ok: false, code: 'FORBIDDEN' };
  return { ok: true, status: 201, body: { ...replayBody, recovery_code: plain }, replayed: false };
}

export interface RedeemRecoveryCodeDeps {
  readonly sql: SqlClient;
  readonly now: () => number;
  readonly newId: () => string;
  readonly codes: RecoveryCodes;
  /** Новий пароль у провайдері; завершує інші сесії. */
  readonly setProviderPassword: (
    authSubject: string,
    password: string,
  ) => Promise<'ok' | 'rejected' | 'not_found'>;
}

export type RedeemRecoveryCodeResult =
  | { ok: true; body: RecoveryRedeemed }
  | {
      ok: false;
      code: 'VALIDATION_ERROR' | 'RATE_LIMITED';
      details?: Record<string, unknown>;
    };

/** Ключ rate limit облікового запису: hash, а не сам username (журнал без PII-списку спроб). */
async function accountKey(usernameNorm: string): Promise<string> {
  const d = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`ew-recovery-rl-v1:${usernameNorm}`),
  );
  return [...new Uint8Array(d)]
    .slice(0, 16)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Однакова відповідь для всіх причин відмови — не розкриває, чи існує username. */
const REJECTED: RedeemRecoveryCodeResult = {
  ok: false,
  code: 'VALIDATION_ERROR',
  details: { reason: 'recovery_rejected' },
};

export async function redeemRecoveryCode(
  deps: RedeemRecoveryCodeDeps,
  input: { body: unknown; requestId?: string | null },
): Promise<RedeemRecoveryCodeResult> {
  const parsed = RedeemRecoveryCodeRequest.safeParse(input.body);
  if (!parsed.success) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      details: { fields: parsed.error.issues.map((i) => i.path.join('.')) },
    };
  }
  const b = parsed.data;
  const nowMs = deps.now();
  const now = new Date(nowMs).toISOString();
  const usernameNorm = b.username.toLowerCase();
  const key = await accountKey(usernameNorm);

  // Межа перевіряється до будь-якої роботи з кодом; БД недоступна → виняток → 503 (fail closed).
  const since = new Date(nowMs - RECOVERY_RATE_LIMIT.windowMinutes * 60_000).toISOString();
  const recent = await countRejectedRecoveries(deps.sql, key, since);
  if (
    recent.account >= RECOVERY_RATE_LIMIT.perAccount ||
    recent.total >= RECOVERY_RATE_LIMIT.total
  ) {
    return {
      ok: false,
      code: 'RATE_LIMITED',
      details: { retry_after_seconds: RECOVERY_RATE_LIMIT.windowMinutes * 60 },
    };
  }

  const reject = async () => {
    await recordRejectedRecovery(deps.sql, {
      auditEventId: deps.newId(),
      accountKey: key,
      requestId: input.requestId ?? null,
      now,
    });
    return REJECTED;
  };

  const secretHash = USERNAME.test(usernameNorm) ? await deps.codes.hash(b.recovery_code) : null;
  if (!secretHash) return reject();
  const claimed = await claimRecoveryCode(deps.sql, usernameNorm, secretHash, now);
  if (!claimed) return reject();

  let outcome: 'ok' | 'rejected' | 'not_found';
  try {
    outcome = await deps.setProviderPassword(claimed.auth_subject, b.new_password);
  } catch (e) {
    // Провайдер недоступний — пароль не змінено; повертаємо код, щоб спробувати пізніше.
    await releaseRecoveryCode(deps.sql, claimed.recovery_method_id, now);
    throw e;
  }
  if (outcome === 'rejected') {
    await releaseRecoveryCode(deps.sql, claimed.recovery_method_id, now);
    // Не рахується як невдала спроба коду: код правильний, пароль не пройшов політику провайдера.
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      details: { fields: ['new_password'], reason: 'password_rejected' },
    };
  }
  // Акаунт провайдера зник: код уже використано, але пароль не змінено — для клієнта це звичайна відмова.
  if (outcome === 'not_found') return reject();

  const plain = deps.codes.generate();
  const newHash = await deps.codes.hash(plain);
  if (!newHash) throw new Error('generated recovery code failed normalization');
  const issued = await completeRecovery(deps.sql, {
    userId: claimed.user_id,
    usedRecoveryMethodId: claimed.recovery_method_id,
    newRecoveryMethodId: deps.newId(),
    newSecretHash: newHash,
    auditEventId: deps.newId(),
    requestId: input.requestId ?? null,
    now,
  });
  // Паралельно видано інший код (рідкісна гонка) — цей не збережено, тож і не показуємо.
  return { ok: true, body: { recovery_code: issued ? plain : null } };
}
