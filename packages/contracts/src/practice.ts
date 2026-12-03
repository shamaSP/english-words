import { z } from 'zod';
import { StateVersion, Uuid } from './common.ts';
import { FormalQuestion } from './test.ts';

/**
 * PRACTICE — Arch v1.4 F.1 (startPracticeReview, answerPractice), F.2 FormalQuestion; ТЗ v1.2 §9.8–9.10, §20.12.
 * F.2 не задає полів PracticeReview / PracticeResult — форма тут (CONFLICTS N-40, ADR-0012).
 * Правильна відповідь до відповіді учня не видається; клієнт не надсилає correctness (Arch App H).
 */
const ContentId = z.uuid();
const QuestionToken = z.uuid();

export const PracticeReviewKind = z.enum(['due_review', 'suspect_confirmation', 'yellow_check']);

/** Питання PRACTICE — та сама форма F.2, що в TEST, без прив'язки до test_cycle. */
export const PracticeQuestion = FormalQuestion.omit({ test_cycle_id: true }).strict();
export type PracticeQuestion = z.infer<typeof PracticeQuestion>;

export const PracticeReview = z
  .object({
    practice_review_id: Uuid,
    context_id: Uuid,
    learning_item_id: ContentId,
    review_kind: PracticeReviewKind,
    state: z.enum(['active', 'completed', 'expired', 'cancelled']),
    /** Версія StudentWordState — `expected_state_version` для відповіді. */
    state_version: StateVersion,
    expires_at: z.iso.datetime({ offset: true }),
    question: PracticeQuestion,
  })
  .strict();
export type PracticeReview = z.infer<typeof PracticeReview>;

/**
 * Тіло старту: слово з next-activity (`payload.learningItemId`) або з плану перевірки (`in_check`, D-41); сервер
 * перевіряє, що слово зараз можна повторювати. `in_check` дозволяє ранню FSRS-review GREEN-слова, у якого due_at ще
 * не настав: «в перевірці крім нових слів мають попадатися ще старі» (власник 26.11, ADR-0015).
 */
export const StartPracticeReviewRequest = z
  .object({ learning_item_id: ContentId, in_check: z.boolean().default(false) })
  .strict();

export const AnswerPracticeRequest = z
  .object({
    question_token: QuestionToken,
    expected_state_version: StateVersion,
    selected_option_id: ContentId.nullable().default(null),
    typed_text: z.string().max(200).nullable().default(null),
    timeout: z.boolean().default(false),
    response_time_ms: z.int().min(0).max(600_000).nullable().default(null),
  })
  .strict()
  .refine(
    (b) =>
      [b.selected_option_id !== null, b.typed_text !== null, b.timeout].filter(Boolean).length ===
      1,
    { message: 'exactly one of selected_option_id, typed_text, timeout' },
  );
export type AnswerPracticeRequest = z.infer<typeof AnswerPracticeRequest>;

/** `200 PracticeResult + review_state` (Arch F.1). */
export const PracticeResult = z
  .object({
    practice_review_id: Uuid,
    review_state: z.literal('completed'),
    correctness: z.enum(['correct', 'incorrect', 'soft_error', 'timeout']),
    /** Правильний варіант — показується після відповіді (для choice); для typed — правильне написання. */
    correct_option_id: ContentId.nullable(),
    correct_text: z.string(),
    /** D-54 (ERRATA E-28): забуте слово одразу повертається до невивчених — `learning` (`fallen` — лише старі відповіді). */
    word_state: z.enum(['green', 'suspect', 'yellow', 'fallen', 'learning']),
    /** Листок на дереві після відповіді (ТЗ §9.8: SUSPECT ще зелений). */
    leaf: z.enum(['green', 'yellow', 'none']),
    due_at: z.iso.datetime({ offset: true }),
    state_version: StateVersion,
    english_form: z.string(),
    ukrainian_meaning: z.string(),
  })
  .strict();
export type PracticeResult = z.infer<typeof PracticeResult>;
