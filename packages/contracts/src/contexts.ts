import { z } from 'zod';
import { Enums, StateVersion, Uuid } from './common.ts';

/**
 * Arch v1.4 F.1 `200/201 LearningContext`: поля — з `learning_contexts` (Arch App E), без службових міток.
 */
export const LearningContext = z
  .object({
    context_id: Uuid,
    context_type: z.enum(['self', 'class']),
    // Клас створює і API (UUIDv7), і службова процедура (UUID v5, ADR-0014) — тому будь-який UUID.
    class_id: z.uuid().nullable(),
    status: z.enum(['active', 'archived', 'consent_limited']),
    literacy_mode: Enums.literacy_mode,
    placement_difficulty: z.int().min(1).max(4),
    opened_stage: z.int().min(1).max(6),
    state_version: StateVersion,
  })
  .strict();
export type LearningContext = z.infer<typeof LearningContext>;

const Trials = z.array(z.boolean()).length(3);

/**
 * `POST /api/v1/contexts/self` (ensureSelfContext). Self Mode визначає literacy_mode коротким capability check
 * (ТЗ v1.2 §7.6.1: Step A — 3 visual matching, Step B — 3 controlled reproduction). Контекст створюється разом
 * із результатом перевірки (CONFLICTS N-18). Сирі тестові рядки не передаються й не зберігаються — лише успіх спроби.
 */
export const EnsureSelfContextRequest = z
  .object({
    literacy_check: z.object({ step_a: Trials, step_b: Trials.optional() }).strict(),
  })
  .strict();
export type EnsureSelfContextRequest = z.infer<typeof EnsureSelfContextRequest>;
