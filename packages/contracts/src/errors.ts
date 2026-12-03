/**
 * Каталог помилок. Об'єднання ТЗ v1.2 §20.18 і Architecture v1.4 App F.3.
 * Де джерела розходяться, перемагає ТЗ (SOURCE_OF_TRUTH: рівень 2 > рівень 3); коди, що є лише в
 * Arch F.3, додано без змін. Розбіжності й відкрите питання — CONFLICTS N-13.
 */
export interface ErrorSpec {
  readonly status: 400 | 401 | 403 | 404 | 409 | 410 | 422 | 429 | 503;
  /** Типова повторюваність; конкретна відповідь несе власне `retryable`. */
  readonly retryable: boolean;
  readonly source: 'ТЗ §20.18' | 'Arch F.3' | 'ТЗ §20.18 = Arch F.3';
}

export const ERRORS = {
  VALIDATION_ERROR: { status: 400, retryable: false, source: 'ТЗ §20.18 = Arch F.3' },
  // Arch F.3: AUTHENTICATION_REQUIRED → назва з ТЗ
  UNAUTHENTICATED: { status: 401, retryable: false, source: 'ТЗ §20.18' },
  FORBIDDEN: { status: 403, retryable: false, source: 'ТЗ §20.18 = Arch F.3' },
  CAPABILITY_REQUIRED: { status: 403, retryable: false, source: 'Arch F.3' },
  RESOURCE_NOT_FOUND: { status: 404, retryable: false, source: 'ТЗ §20.18 = Arch F.3' },
  STATE_VERSION_CONFLICT: { status: 409, retryable: false, source: 'ТЗ §20.18 = Arch F.3' },
  DUPLICATE_ACTIVE_MEMBERSHIP: { status: 409, retryable: false, source: 'ТЗ §20.18' },
  // Arch F.3: ACTIVE_SESSION_EXISTS (assessment/alphabet) → для assessment назва з ТЗ
  ACTIVE_ASSESSMENT_EXISTS: { status: 409, retryable: false, source: 'ТЗ §20.18' },
  ACTIVE_PRACTICE_REVIEW_EXISTS: { status: 409, retryable: false, source: 'Arch F.3' },
  ACTIVE_ALPHABET_CHECK_EXISTS: { status: 409, retryable: false, source: 'Arch F.3' },
  JOIN_CREDENTIAL_REVOKED: { status: 409, retryable: false, source: 'ТЗ §20.18' },
  // Arch F.3: IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_REQUEST → назва з ТЗ (також TV-18)
  IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD: {
    status: 409,
    retryable: false,
    source: 'ТЗ §20.18',
  },
  ACTIVITY_EXPIRED: { status: 410, retryable: false, source: 'ТЗ §20.18 = Arch F.3' },
  COMMAND_STALE_OR_EXPIRED: { status: 410, retryable: false, source: 'ТЗ §20.18' },
  // Arch F.3 дає 409 → HTTP з ТЗ
  STATE_TRANSITION_NOT_ALLOWED: { status: 422, retryable: false, source: 'ТЗ §20.18' },
  ITEM_NOT_ELIGIBLE: { status: 422, retryable: false, source: 'ТЗ §20.18' },
  SNAPSHOT_INVALIDATED: { status: 422, retryable: false, source: 'ТЗ §20.18' },
  CONTENT_NOT_TESTABLE: { status: 422, retryable: false, source: 'Arch F.3' },
  RATE_LIMITED: { status: 429, retryable: true, source: 'ТЗ §20.18 = Arch F.3' },
  DEPENDENCY_UNAVAILABLE: { status: 503, retryable: true, source: 'Arch F.3' },
} as const satisfies Record<string, ErrorSpec>;

export type ErrorCode = keyof typeof ERRORS;
export const ERROR_CODES = Object.keys(ERRORS) as ErrorCode[];
