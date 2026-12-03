import { z } from 'zod';
import { ERROR_CODES } from './errors.ts';

/** ТЗ v1.2 §20.3 canonical enums. Невідоме значення не мапиться мовчки (§20.1). */
export const Enums = {
  student_word_state: z.enum([
    'new',
    'learning',
    'ready_for_test',
    'green',
    'suspect',
    'yellow',
    'fallen',
    'relearning',
    'ready_for_retest',
  ]),
  join_request_state: z.enum(['pending', 'approved', 'rejected', 'cancelled']),
  membership_state: z.enum(['active', 'left', 'removed', 'archived']),
  assessment_state: z.enum(['active', 'completed', 'aborted', 'expired']),
  test_cycle_state: z.enum(['active', 'passed', 'needs_relearn', 'expired', 'cancelled']),
  content_status: z.enum(['draft', 'in_review', 'published', 'deprecated']),
  literacy_mode: z.enum(['pre_reader', 'emerging_reader', 'independent_reader']),
  mastery_scope: z.enum(['oral', 'written', 'oral_written']),
  timer_mode: z.enum(['adaptive', 'extended_x2', 'untimed']),
  scheduler_grade: z.enum(['again', 'hard', 'good']),
  practice_review_state: z.enum(['active', 'completed', 'expired', 'cancelled']),
  alphabet_check_cycle_state: z.enum(['active', 'passed', 'needs_relearn', 'expired', 'cancelled']),
  staff_role: z.enum(['content_editor', 'content_reviewer', 'content_publisher', 'super_admin']),
  staff_role_assignment_state: z.enum(['active', 'revoked']),
} as const;

/** ТЗ v1.2 §20.1: UUIDv7, server-generated. */
export const Uuid = z.uuid({ version: 'v7' });
/** ТЗ v1.2 §20.1: UTC, RFC 3339. */
export const Timestamp = z.iso.datetime({ offset: true });
export const StateVersion = z.int().min(1);

/**
 * ТЗ v1.2 §20.18 error body {request_id, code, message_key, retryable, details?}
 * + Arch v1.4 F.2 current_state_version?, resource_versions?. Arch F.2 називає поле `machine_code` — CONFLICTS N-13.
 */
export const ErrorResponse = z
  .object({
    request_id: z.string().min(1),
    code: z.enum(ERROR_CODES as [string, ...string[]]),
    message_key: z.string().min(1),
    retryable: z.boolean(),
    details: z.record(z.string(), z.unknown()).optional(),
    current_state_version: StateVersion.optional(),
    resource_versions: z.record(z.string(), StateVersion).optional(),
  })
  .strict();

/** Arch v1.4 F.2 MutationMeta + ТЗ v1.2 §20.17 «Write response common fields». */
export const MutationMeta = z.object({
  request_id: z.string().min(1),
  state_version: StateVersion,
  resource_versions: z.record(z.string(), StateVersion),
  correlation_id: Uuid,
  server_time: Timestamp,
  domain_events: z.array(z.string()),
  next_action: z.string().optional(),
});

/** Arch v1.4 F.2 ExpectedVersion. */
export const ExpectedVersion = z.object({
  expected_state_version: StateVersion,
  expected_versions: z.record(z.string(), StateVersion).optional(),
});

/** Arch v1.4 F.2 Page<T>: cursor-пагінація, без offset. */
export const page = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), next_cursor: z.string().optional() });

/** Arch v1.4 F.2 IdempotentWrite: заголовок обов'язковий для write-команд. */
export const IdempotencyKey = z.string().min(8).max(200);
