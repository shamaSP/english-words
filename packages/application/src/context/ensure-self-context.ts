/**
 * ensureSelfContext — Arch v1.4 F.1 `POST /api/v1/contexts/self` (student, Idempotency-Key, 200/201 LearningContext).
 * ТЗ v1.2 §5: один Self-контекст на учня; повернення до наявного — без нового вхідного контролю.
 * ТЗ §7.6.1: literacy_mode Self Mode — з capability check (`placeLiteracy`); контекст створюється разом із результатом
 * (CONFLICTS N-18). Події CONTEXT_CREATED і LITERACY_MODE_SET — Arch App G.
 */
import { EnsureSelfContextRequest, type LearningContext } from '@ew/contracts/contexts';
import { readIdempotency } from '@ew/db/commands/practice-answer';
import {
  insertSelfContext,
  type LearningContextRow,
  readSelfContext,
} from '@ew/db/commands/self-context';
import { readUserProfileBySubject } from '@ew/db/queries/user-profile';
import type { SqlClient } from '@ew/db/sql';
import { placeLiteracy } from '@ew/domain';
import { IDEMPOTENCY_RETENTION_DAYS, requestHash } from '../idempotency';

export const ENSURE_SELF_CONTEXT_ROUTE = 'POST /api/v1/contexts/self';

export interface EnsureSelfContextDeps {
  readonly sql: SqlClient;
  readonly now: () => number;
  readonly newId: () => string;
}

export type EnsureSelfContextResult =
  | { ok: true; status: 201 | 200; context: LearningContext; replayed: boolean }
  | {
      ok: false;
      code:
        | 'VALIDATION_ERROR'
        | 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD'
        | 'FORBIDDEN'
        | 'RESOURCE_NOT_FOUND';
      details?: Record<string, unknown>;
    };

export function toLearningContext(r: LearningContextRow): LearningContext {
  return {
    context_id: r.context_id,
    context_type: r.context_type,
    class_id: r.class_id,
    status: r.status,
    literacy_mode: r.literacy_mode,
    placement_difficulty: Number(r.placement_difficulty),
    opened_stage: Number(r.opened_stage),
    state_version: Number(r.state_version),
  };
}

export async function ensureSelfContext(
  deps: EnsureSelfContextDeps,
  input: { authSubject: string; idempotencyKey: string; body: unknown },
): Promise<EnsureSelfContextResult> {
  // Хто питає — лише з БД (Arch §11.2). Self Mode — лише для учня (ТЗ §2, F.1 `auth: student`).
  const profile = await readUserProfileBySubject(deps.sql, input.authSubject);
  if (!profile || profile.deleted_at != null || profile.anonymized_at != null) {
    return { ok: false, code: 'RESOURCE_NOT_FOUND' };
  }
  if (profile.account_status !== 'active' || profile.role !== 'student')
    return { ok: false, code: 'FORBIDDEN' };

  const parsed = EnsureSelfContextRequest.safeParse(input.body);
  if (!parsed.success) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      details: { fields: parsed.error.issues.map((i) => i.path.join('.')) },
    };
  }
  const nowMs = deps.now();
  const now = new Date(nowMs).toISOString();
  const hash = await requestHash(ENSURE_SELF_CONTEXT_ROUTE, parsed.data);
  const rec = await readIdempotency(deps.sql, input.authSubject, input.idempotencyKey, now);
  if (rec) {
    if (rec.route_fingerprint !== ENSURE_SELF_CONTEXT_ROUTE || rec.request_hash !== hash) {
      return { ok: false, code: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD' };
    }
    return { ok: true, status: 201, context: rec.response_body as LearningContext, replayed: true };
  }

  // ТЗ §5: повернення до наявного контексту — прогрес з останнього стану, без нового placement.
  const existing = await readSelfContext(deps.sql, profile.user_id);
  if (existing)
    return { ok: true, status: 200, context: toLearningContext(existing), replayed: false };

  const check = parsed.data.literacy_check;
  const placement = placeLiteracy(check.step_a, check.step_b);
  if (placement.kind === 'need_step_b') {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      details: { fields: ['literacy_check.step_b'], reason: 'step_b_required' },
    };
  }

  const contextId = deps.newId();
  const context: LearningContext = {
    context_id: contextId,
    context_type: 'self',
    class_id: null,
    status: 'active',
    literacy_mode: placement.literacyMode,
    placement_difficulty: 1,
    opened_stage: 1,
    state_version: 1,
  };
  const created = await insertSelfContext(deps.sql, {
    contextId,
    studentId: profile.user_id,
    literacyMode: placement.literacyMode,
    now,
    contextEventId: deps.newId(),
    literacyEventId: deps.newId(),
    literacyPayload: {
      context_id: contextId,
      mode: placement.literacyMode,
      source: 'self_capability_check',
      method: placement.method,
      version: placement.version,
      completed_at: now,
      evidence: placement.evidence,
    },
    idempotency: {
      actorSubject: input.authSubject,
      key: input.idempotencyKey,
      routeFingerprint: ENSURE_SELF_CONTEXT_ROUTE,
      requestHash: hash,
      expiresAt: new Date(nowMs + IDEMPOTENCY_RETENTION_DAYS * 86_400_000).toISOString(),
      responseBody: context,
    },
  });
  if (created) return { ok: true, status: 201, context, replayed: false };
  const after = await readSelfContext(deps.sql, profile.user_id);
  return after
    ? { ok: true, status: 200, context: toLearningContext(after), replayed: false }
    : { ok: false, code: 'RESOURCE_NOT_FOUND' };
}
