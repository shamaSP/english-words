import { z } from 'zod';
import { StateVersion, Uuid } from './common.ts';
import { ItemMedia } from './learning.ts';

/**
 * Вхідний контроль — Arch v1.4 F.1 (Assessment: startAssessment, answerAssessment, abortAssessment), ТЗ v1.2 §10,
 * алгоритм — D-02 / ADR-0010. F.2 не задає полів AssessmentSession / AssessmentStep: форма тут — мінімальна для
 * екрана контролю (тлумачення агента, CONFLICTS N-38).
 *
 * Правильна відповідь клієнту не видається до відповіді учня; правило зупинки й кількість помилок не показуються
 * (ТЗ §10.2 п. 6).
 */
const ContentId = z.uuid();

export const AssessmentExerciseType = z.enum(['EX-01', 'EX-02', 'AUDIO-IMAGE']);
export type AssessmentExerciseType = z.infer<typeof AssessmentExerciseType>;

/** Варіант відповіді: для EX-01 — англійське слово, EX-02 — українське, AUDIO-IMAGE — лише зображення. */
export const AssessmentOption = z
  .object({
    option_id: ContentId,
    text: z.string().min(1).nullable(),
    image_url: z.string().startsWith('/media/').nullable(),
  })
  .strict();
export type AssessmentOption = z.infer<typeof AssessmentOption>;

export const AssessmentQuestion = z
  .object({
    /** Одноразовий токен питання (`assessment_answers.question_token` UNIQUE). */
    question_token: Uuid,
    /** 1-based номер показаного питання. */
    index: z.int().min(1).max(30),
    exercise_type: AssessmentExerciseType,
    /** Текст підказки: EX-01 — українське значення, EX-02 — англійське слово, AUDIO-IMAGE — null (без читання). */
    prompt_text: z.string().min(1).nullable(),
    /** Озвучка підказки: EX-02 і AUDIO-IMAGE — англійська, EX-01 — українська (якщо є). */
    prompt_audio_url: z.string().startsWith('/media/').nullable(),
    options: z.array(AssessmentOption).length(4),
  })
  .strict();
export type AssessmentQuestion = z.infer<typeof AssessmentQuestion>;

export const AssessmentResultView = z
  .object({
    /** Стартова band для Vocabulary Queue (ТЗ §10.2 п. 7). */
    placement_difficulty: z.int().min(1).max(4),
    /** Скільки слів стали GREEN (ТЗ §10.2 п. 8). */
    green_count: z.int().min(0),
    green_items: z.array(
      z
        .object({
          learning_item_id: ContentId,
          english_form: z.string(),
          ukrainian_meaning: z.string(),
          media: ItemMedia,
        })
        .strict(),
    ),
  })
  .strict();
export type AssessmentResultView = z.infer<typeof AssessmentResultView>;

/** `201 AssessmentSession` / `200 AssessmentSession` (abort). */
export const AssessmentSession = z
  .object({
    assessment_session_id: Uuid,
    context_id: Uuid,
    state: z.enum(['active', 'completed', 'aborted', 'expired']),
    state_version: StateVersion,
    algorithm_version: z.string(),
    question: AssessmentQuestion.nullable(),
    result: AssessmentResultView.nullable(),
  })
  .strict();
export type AssessmentSession = z.infer<typeof AssessmentSession>;

/** `200 AssessmentStep`: підсумок відповіді + наступне питання або результат. */
export const AssessmentStep = AssessmentSession.extend({
  answer: z.object({ correct: z.boolean() }).strict(),
}).strict();
export type AssessmentStep = z.infer<typeof AssessmentStep>;

export const StartAssessmentRequest = z.object({}).strict();

export const AnswerAssessmentRequest = z
  .object({
    question_token: Uuid,
    expected_state_version: StateVersion,
    /** `option_id` обраного варіанта; `null` разом із `timeout: true` — час вийшов (ТЗ §9.11). */
    selected_option_id: ContentId.nullable(),
    timeout: z.boolean().default(false),
    response_time_ms: z.int().min(0).max(600_000).nullable().default(null),
  })
  .strict()
  .refine((b) => (b.timeout ? b.selected_option_id === null : b.selected_option_id !== null), {
    message: 'selected_option_id XOR timeout',
  });
export type AnswerAssessmentRequest = z.infer<typeof AnswerAssessmentRequest>;

export const AbortAssessmentRequest = z
  .object({
    expected_state_version: StateVersion,
    /** EC-ASMT-008/009: закриття вкладки, оновлення сторінки, вихід. */
    reason: z.enum(['user_exit', 'page_reload', 'navigation']).default('user_exit'),
  })
  .strict();
export type AbortAssessmentRequest = z.infer<typeof AbortAssessmentRequest>;
