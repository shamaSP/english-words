/**
 * createProfile — `POST /api/v1/me` (ERRATA E-09, D-14, ADR-0007; CONFLICTS N-16).
 * Створює продуктовий профіль для автентифікованого subject провайдера:
 * - username — з провайдера, не з клієнта (Arch v1.4 §11.1: lowercase Latin, цифри, underscore);
 * - учень: рік народження обов'язковий (ТЗ §3.1); викладач → Pending + заявка (ТЗ §3.2);
 * - ідемпотентність: той самий Idempotency-Key + той самий payload → та сама відповідь (ТЗ §20.15);
 *   профіль на subject один (UNIQUE auth_subject): повторна реєстрація повертає наявний профіль 200.
 */
import { CreateProfileRequest, type UserProfile } from '@ew/contracts/identity';
import { insertProfile } from '@ew/db/commands/create-profile';
import { readIdempotency } from '@ew/db/commands/practice-answer';
import { readUserProfileBySubject } from '@ew/db/queries/user-profile';
import type { SqlClient } from '@ew/db/sql';
import { IDEMPOTENCY_RETENTION_DAYS, requestHash } from '../idempotency';
import { toUserProfile } from './get-me';

export const CREATE_PROFILE_ROUTE = 'POST /api/v1/me';
export const TEACHER_APPLICATION_POLICY_VERSION = 'teacher-application-v1';
/** Arch v1.4 §11.1. */
const USERNAME = /^[a-z0-9_]+$/;

export interface CreateProfileDeps {
  readonly sql: SqlClient;
  readonly now: () => number;
  readonly newId: () => string;
  /** Username акаунта в провайдері (Clerk Backend API); `null` — акаунта немає. */
  readonly providerUsername: (authSubject: string) => Promise<string | null>;
}

export interface CreateProfileInput {
  readonly authSubject: string;
  readonly idempotencyKey: string;
  readonly body: unknown;
}

export type CreateProfileResult =
  | { ok: true; status: 201 | 200; profile: UserProfile; replayed: boolean }
  | {
      ok: false;
      code:
        | 'VALIDATION_ERROR'
        | 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD'
        | 'FORBIDDEN'
        | 'RESOURCE_NOT_FOUND';
      details?: Record<string, unknown>;
    };

function validTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export async function createProfile(
  deps: CreateProfileDeps,
  input: CreateProfileInput,
): Promise<CreateProfileResult> {
  const parsed = CreateProfileRequest.safeParse(input.body);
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
  if (!validTimezone(b.profile_timezone)) {
    return { ok: false, code: 'VALIDATION_ERROR', details: { fields: ['profile_timezone'] } };
  }
  // ТЗ §3.1: лише рік; майбутній рік — помилка введення.
  if (b.birth_year != null && b.birth_year > new Date(nowMs).getUTCFullYear()) {
    return { ok: false, code: 'VALIDATION_ERROR', details: { fields: ['birth_year'] } };
  }

  const hash = await requestHash(CREATE_PROFILE_ROUTE, b);
  const rec = await readIdempotency(deps.sql, input.authSubject, input.idempotencyKey, now);
  if (rec) {
    if (rec.route_fingerprint !== CREATE_PROFILE_ROUTE || rec.request_hash !== hash) {
      return { ok: false, code: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD' };
    }
    return { ok: true, status: 201, profile: rec.response_body as UserProfile, replayed: true };
  }

  const existing = async (): Promise<CreateProfileResult | null> => {
    const row = await readUserProfileBySubject(deps.sql, input.authSubject);
    if (!row) return null;
    if (row.deleted_at != null || row.anonymized_at != null)
      return { ok: false, code: 'RESOURCE_NOT_FOUND' };
    if (row.account_status !== 'active') return { ok: false, code: 'FORBIDDEN' };
    return { ok: true, status: 200, profile: toUserProfile(row), replayed: false };
  };
  const before = await existing();
  if (before) return before;

  const username = await deps.providerUsername(input.authSubject);
  if (!username || !USERNAME.test(username)) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      details: { fields: ['username'], reason: 'provider_username_invalid' },
    };
  }

  const userId = deps.newId();
  const profile: UserProfile = {
    user_id: userId,
    username,
    display_name: b.display_name ?? null,
    birth_year: b.birth_year ?? null,
    role: b.role,
    account_status: 'active',
    teacher_status: b.role === 'teacher' ? 'pending' : null,
    profile_timezone: b.profile_timezone,
    email: null,
    email_verified: false,
    last_active_context_id: null,
    state_version: 1,
  };
  const created = await insertProfile(deps.sql, {
    userId,
    authSubject: input.authSubject,
    username,
    displayName: profile.display_name,
    birthYear: profile.birth_year,
    role: b.role,
    profileTimezone: b.profile_timezone,
    teacherApplicationId: deps.newId(),
    teacherPolicyVersion: TEACHER_APPLICATION_POLICY_VERSION,
    now,
    idempotency: {
      key: input.idempotencyKey,
      routeFingerprint: CREATE_PROFILE_ROUTE,
      requestHash: hash,
      expiresAt: new Date(nowMs + IDEMPOTENCY_RETENTION_DAYS * 86_400_000).toISOString(),
      responseBody: profile,
    },
  });
  if (created) return { ok: true, status: 201, profile, replayed: false };

  // Паралельний запит того самого subject встиг першим — повертаємо його профіль.
  const after = await existing();
  if (after) return after;
  // Інакше username_norm уже зайнятий іншим акаунтом (UNIQUE) — не підміняємо мовчки.
  return {
    ok: false,
    code: 'VALIDATION_ERROR',
    details: { fields: ['username'], reason: 'username_taken' },
  };
}
