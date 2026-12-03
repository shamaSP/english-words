import { z } from 'zod';
import { StateVersion, Uuid } from './common.ts';

/**
 * TEST — Arch v1.4 F.1 (startTestCycle, answerTestQuestion), F.2 FormalQuestion; ТЗ v1.2 §9.4–9.8, §9.10, §20.11.
 * F.2 не задає полів TestCycle / TestStepResult — форма тут (CONFLICTS N-39, ADR-0011).
 * Правильна відповідь до відповіді учня не видається; клієнт ніколи не надсилає correctness (Arch App H).
 */
const ContentId = z.uuid();
/** UUIDv8 з SHA-256 (детермінований, ADR-0011), тому не `Uuid` (v7). */
const QuestionToken = z.uuid();
const MediaUrl = z.string().startsWith('/media/');

export const TestChannel = z.enum(['EN_TO_UA', 'UA_TO_EN', 'IMAGE_OR_AUDIO']);
export type TestChannel = z.infer<typeof TestChannel>;

export const TestExercise = z.enum([
  'EX-01',
  'EX-02',
  'EX-03',
  'EX-06',
  'AUDIO-UA',
  'AUDIO-IMAGE',
  'UA-AUDIO-EN-AUDIO',
  'IMAGE-EN-AUDIO',
  // D-39 «Перевірка 2.0»: «Склади з букв» і «Правильне написання» (канал B).
  'LETTERS',
  'SPELLING',
]);

export const TestOption = z
  .object({
    option_id: ContentId,
    text: z.string().min(1).nullable(),
    image_url: MediaUrl.nullable(),
    audio_url: MediaUrl.nullable(),
  })
  .strict();

/** Arch F.2 FormalQuestion: question_token, exercise_type, evidence_channel, stimulus, timer_mode/time_limit_ms. */
export const FormalQuestion = z
  .object({
    question_token: QuestionToken,
    test_cycle_id: Uuid,
    evidence_channel: TestChannel,
    exercise_type: TestExercise,
    /** `letters` — плитки (D-39 «Склади з букв»): відповідь — складене слово в `typed_text`. */
    input: z.enum(['choice', 'typed', 'letters']),
    timer_mode: z.enum(['adaptive', 'extended_x2', 'untimed']),
    time_limit_ms: z.int().min(1000).nullable(),
    prompt_text: z.string().min(1).nullable(),
    /** Мова підказки для `lang` і озвучки. */
    prompt_lang: z.enum(['en', 'uk']).nullable(),
    prompt_image_url: MediaUrl.nullable(),
    prompt_audio_url: MediaUrl.nullable(),
    /** `null` для typed (EX-06) і letters. */
    options: z.array(TestOption).length(4).nullable(),
    /** Плитки для `letters`: букви слова + 2 зайві (D-39); для інших вправ — null або відсутнє. */
    letters: z.array(z.string().length(1)).nullable().optional(),
  })
  .strict();
export type FormalQuestion = z.infer<typeof FormalQuestion>;

export const TestCycle = z
  .object({
    test_cycle_id: Uuid,
    context_id: Uuid,
    learning_item_id: ContentId,
    cycle_kind: z.enum(['first_test', 'retest', 'recovery_retest']),
    state: z.enum(['active', 'passed', 'needs_relearn', 'expired', 'cancelled']),
    state_version: StateVersion,
    expires_at: z.iso.datetime({ offset: true }),
    required_channels: z.array(TestChannel),
    /** Питання ще не відповіданих каналів цього циклу (порядок — A, B, C). */
    questions: z.array(FormalQuestion),
  })
  .strict();
export type TestCycle = z.infer<typeof TestCycle>;

/** `200 TestStepResult`. */
export const TestStepResult = z
  .object({
    test_cycle_id: Uuid,
    state: TestCycle.shape.state,
    state_version: StateVersion,
    answer: z
      .object({
        evidence_channel: TestChannel,
        correctness: z.enum(['correct', 'incorrect', 'timeout']),
      })
      .strict(),
    /** Є, коли ця відповідь завершила цикл. */
    cycle_result: z
      .object({
        result: z.enum(['passed', 'needs_relearn']),
        weak_channels: z.array(TestChannel),
        word_state: z.enum(['green', 'learning', 'ready_for_test']),
        /** Листок з'явився на дереві (ТЗ §9.8: лише після TEST). */
        leaf_appeared: z.boolean(),
        english_form: z.string(),
        ukrainian_meaning: z.string(),
      })
      .strict()
      .nullable(),
  })
  .strict();
export type TestStepResult = z.infer<typeof TestStepResult>;

export const StartTestCycleRequest = z.object({ learning_item_id: ContentId }).strict();

export const AnswerTestRequest = z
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
export type AnswerTestRequest = z.infer<typeof AnswerTestRequest>;
