import { z } from 'zod';
import { StateVersion, Uuid } from './common.ts';
import { LearningContext } from './contexts.ts';

/** Ідентифікатори класу й credential: службова процедура створює їх детерміновано (UUID v5), API — UUIDv7. */
const ClassId = z.uuid();
/** Контент завантажує службова процедура (UUID v5), тому будь-яка версія UUID. */
const ContentId = z.uuid();

/**
 * Класи (ТЗ v1.2 §4–5, Arch v1.4 F.1 Class/Join/Teacher, ADR-0014).
 * Поля — з таблиць Arch App E (`classes`, `class_join_credentials`, `class_memberships`), без нового стану.
 */

/**
 * Токен посилання-запрошення (ТЗ §4.2: «достатня ентропія для online credential»): 16 випадкових байтів у base64url
 * (22 символи). Межі 20–64 — технічні, щоб не приймати сміття.
 */
export const JoinToken = z.string().regex(/^[A-Za-z0-9_-]{20,64}$/);

/** `POST /api/v1/class-joins` (joinClass): учень надсилає лише токен; class_id визначає сервер (ТЗ §4.3). */
export const JoinClassRequest = z.object({ join_token: JoinToken }).strict();
export type JoinClassRequest = z.infer<typeof JoinClassRequest>;

/** Клас і викладач, як їх бачить учасник (вивіска класу на HOME, DS v1.4 §9B). Без коду приєднання (ТЗ §4.2). */
export const ClassInfo = z
  .object({
    class_id: ClassId,
    name: z.string().min(1),
    teacher_name: z.string().min(1),
  })
  .strict();
export type ClassInfo = z.infer<typeof ClassInfo>;

/**
 * `200 JoinOutcome(active|pending)`. `pending` (режим «з підтвердженням», JoinRequest) у Stage 1 ще не реалізовано
 * (CONFLICTS N-41) — клас «automatic» завжди дає `active` з класним контекстом.
 */
export const JoinOutcome = z
  .object({
    outcome: z.enum(['active', 'pending']),
    class: ClassInfo,
    context: LearningContext.nullable(),
  })
  .strict();
export type JoinOutcome = z.infer<typeof JoinOutcome>;

/** `200 ContextSummary[]` (listContexts): контексти учня; `class` — для класного контексту. */
export const ContextSummary = z
  .object({
    context: LearningContext,
    class: ClassInfo.nullable(),
    last_active: z.boolean(),
  })
  .strict();
export type ContextSummary = z.infer<typeof ContextSummary>;
export const ContextSummaryList = z.array(ContextSummary);

/** Поточне посилання-запрошення для повторного показу викладачу (ТЗ §4.2; Arch «JoinCredentialDisplay»). */
export const JoinCredentialDisplay = z
  .object({
    class_id: ClassId,
    credential_id: ClassId,
    /** null — повтор команди тим самим Idempotency-Key: plaintext не зберігається (ТЗ §4.2), клієнт перечитує клас. */
    join_token: JoinToken.nullable(),
    created_at: z.string(),
    class_state_version: StateVersion,
  })
  .strict();
export type JoinCredentialDisplay = z.infer<typeof JoinCredentialDisplay>;

/** `POST /api/v1/classes/{id}/join-credential/rotate`: Idempotency-Key + expected_state_version класу. */
export const RotateJoinCredentialRequest = z
  .object({ expected_state_version: StateVersion })
  .strict();
export type RotateJoinCredentialRequest = z.infer<typeof RotateJoinCredentialRequest>;

/** Клас у кабінеті викладача (`GET /api/v1/teacher/classes`, ERRATA E-20). */
export const TeacherClass = z
  .object({
    class_id: ClassId,
    name: z.string(),
    description: z.string().nullable(),
    academic_year: z.string().nullable(),
    status: z.enum(['active', 'archived']),
    enrollment_open: z.boolean(),
    state_version: StateVersion,
    student_count: z.int().min(0),
    word_count: z.int().min(0),
    categories: z.array(z.object({ slug: z.string(), name_uk: z.string() }).strict()),
    /** null — активного посилання немає (ще не створено або відкликано). */
    join_credential: JoinCredentialDisplay.nullable(),
  })
  .strict();
export type TeacherClass = z.infer<typeof TeacherClass>;
export const TeacherClassList = z.array(TeacherClass);

/** Назву бачать учні на вивісці класу; межа — щоб вона читалася на телефоні. */
export const CLASS_NAME_MAX = 40;

/**
 * `POST /api/v1/classes` (createClass, F.1; поля — ТЗ §4.1, ERRATA E-38). Решту задає сервер: викладач — із сесії,
 * часовий пояс — із його профілю, вступ автоматичний, список слів порожній. Відповідь — TeacherClass.
 */
export const CreateClassRequest = z
  .object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(CLASS_NAME_MAX)
      .regex(/^[^\p{C}]+$/u)
      .transform((s) => s.replace(/\s+/g, ' ')),
    academic_year: z
      .string()
      .regex(/^20\d{2}\/20\d{2}$/)
      .refine((y) => Number(y.slice(5)) === Number(y.slice(0, 4)) + 1)
      .nullable()
      .default(null),
  })
  .strict();
export type CreateClassRequest = z.infer<typeof CreateClassRequest>;

/** Рядок учня в `200 ClassAnalytics` (ТЗ §12–13: викладач бачить прогрес свого класу, без Self-контексту). */
export const ClassStudentProgress = z
  .object({
    student_id: Uuid,
    username: z.string(),
    display_name: z.string().nullable(),
    joined_at: z.string(),
    last_seen_at: z.string().nullable(),
    /** Введені в навчання (є стан у класному контексті). */
    introduced: z.int().min(0),
    /** У процесі: learning / ready_for_test / relearning / ready_for_retest. */
    learning: z.int().min(0),
    /** Підтверджені TEST або вхідним контролем (листки на дереві). */
    green: z.int().min(0),
    /** Потребують повторення: suspect / yellow / fallen. */
    needs_review: z.int().min(0),
  })
  .strict();
export type ClassStudentProgress = z.infer<typeof ClassStudentProgress>;

export const ClassAnalytics = z
  .object({
    class_id: ClassId,
    name: z.string(),
    word_count: z.int().min(0),
    students: z.array(ClassStudentProgress),
  })
  .strict();
export type ClassAnalytics = z.infer<typeof ClassAnalytics>;

/**
 * Слово бази класу в кабінеті викладача (`GET /api/v1/teacher/classes/{id}/words`, ERRATA E-29). Лише читання:
 * що вчить клас і чого бракує слову (озвучки, піктограми, транскрипції — B1 docs/CLASS_WORD_LISTS_PLAN.md).
 */
export const ClassWord = z
  .object({
    learning_item_id: ContentId,
    english_form: z.string(),
    ukrainian_meaning: z.string(),
    part_of_speech: z.string().nullable(),
    transcription: z.string().nullable(),
    has_audio: z.boolean(),
    has_image: z.boolean(),
  })
  .strict();
export type ClassWord = z.infer<typeof ClassWord>;

/** `removable` — слово додав викладач (власний набір класу); слова спільних наборів у кабінеті не прибираються (E-33). */
export const ClassListWord = ClassWord.extend({
  removable: z.boolean(),
  /** Слово створив викладач: його бачить лише цей клас (E-36). */
  own: z.boolean(),
}).strict();
export type ClassListWord = z.infer<typeof ClassListWord>;

export const ClassWordList = z
  .object({
    class_id: ClassId,
    name: z.string(),
    /** Клас без вибраного списку вчить усю базу; перше додане слово звужує його до списку (ADR-0014 п. 6). */
    uses_whole_base: z.boolean(),
    words: z.array(ClassListWord),
  })
  .strict();
export type ClassWordList = z.infer<typeof ClassWordList>;

/** Скільки слів можна змінити однією командою (стільки ж, скільки рядків у списку). */
export const CLASS_WORDS_MAX_CHANGE = 300;

/** Межі власного слова: найдовший переклад бази — до 40 символів; довший не вміститься на картці й у грі. */
export const OWN_WORD_MAX_ENGLISH = 60;
export const OWN_WORD_MAX_UKRAINIAN = 60;

/** Нове слово лише для цього класу (E-36): пише й підтверджує викладач. */
export const NewClassWord = z
  .object({
    english_form: z
      .string()
      .trim()
      .max(OWN_WORD_MAX_ENGLISH)
      .regex(/^[a-z0-9][a-z0-9' .-]*$/i)
      .regex(/[a-z]/i),
    ukrainian_meaning: z
      .string()
      .trim()
      .max(OWN_WORD_MAX_UKRAINIAN)
      .regex(/[\u0400-\u04ff]/),
  })
  .strict();
export type NewClassWord = z.infer<typeof NewClassWord>;

/**
 * `POST /api/v1/teacher/classes/{id}/word-changes` (E-33): додати слова бази до класу і/або прибрати додані;
 * `create` (E-36) — слова, яких у базі немає (або є з іншим значенням).
 */
export const ClassWordsChangeRequest = z
  .object({
    add: z.array(ContentId).max(CLASS_WORDS_MAX_CHANGE).default([]),
    remove: z.array(ContentId).max(CLASS_WORDS_MAX_CHANGE).default([]),
    create: z.array(NewClassWord).max(CLASS_WORDS_MAX_CHANGE).default([]),
  })
  .strict()
  .refine((r) => r.add.length + r.remove.length + r.create.length > 0, { path: ['add'] })
  .refine((r) => !r.add.some((id) => r.remove.includes(id)), { path: ['remove'] });
export type ClassWordsChangeRequest = z.infer<typeof ClassWordsChangeRequest>;

/** Що справді змінилося: слово, яке вже було в класі (чи не є доданим), до переліку не потрапляє. */
export const ClassWordsChange = z
  .object({
    class_id: ClassId,
    added: z.array(ContentId),
    removed: z.array(ContentId),
    /** Нові власні слова (E-36); вони є і в `added`. */
    created: z.array(ContentId),
  })
  .strict();
export type ClassWordsChange = z.infer<typeof ClassWordsChange>;

/** Межі перевірки списку: до 300 рядків, до 20 000 символів (захист Worker'а; звичайний список — 10–50 слів). */
export const WORD_LIST_MAX_LINES = 300;
export const WORD_LIST_MAX_CHARS = 20_000;

/** `POST /api/v1/teacher/classes/{id}/word-list-check` — лише читання, нічого не зберігає (E-29). */
export const WordListCheckRequest = z
  .object({ text: z.string().max(WORD_LIST_MAX_CHARS) })
  .strict();
export type WordListCheckRequest = z.infer<typeof WordListCheckRequest>;

/** Слово бази, знайдене для рядка списку; `in_class` — уже є в базі цього класу. */
export const WordListMatch = ClassWord.extend({ in_class: z.boolean() }).strict();
export type WordListMatch = z.infer<typeof WordListMatch>;

/**
 * Результат рядка:
 * - `in_class` — слово вже є в базі класу;
 * - `found` — одне слово бази (зі звуком чи без — `has_audio`);
 * - `choose` — кілька значень, обирає викладач;
 * - `not_found` — у базі немає (`suggestions` — можливі виправлення або початкова форма);
 * - `duplicate` — повтор попереднього рядка;
 * - `invalid` — не англійське слово чи фраза (латиниця, пробіл, дефіс, апостроф), або задовгий рядок.
 */
export const WordListLineStatus = z.enum([
  'in_class',
  'found',
  'choose',
  'not_found',
  'duplicate',
  'invalid',
]);
export type WordListLineStatus = z.infer<typeof WordListLineStatus>;

export const WordListLine = z
  .object({
    line_no: z.int().min(1),
    input: z.string(),
    /** Англійська частина рядка після нормалізації (без регістру, «to», зайвих пробілів). */
    english: z.string(),
    /** Те саме, як написав викладач (великі літери: «ID card») — так слово й додається (E-36). */
    english_as_written: z.string(),
    /** Переклад, якщо викладач указав його після слова (тире, двокрапка, кома, пробіл тощо). */
    translation: z.string().nullable(),
    status: WordListLineStatus,
    /** Знайдено через прийнятий варіант написання (напр. `color` → `colour`). */
    via_variant: z.boolean(),
    /** Переклад викладача не збігся з жодним значенням у базі. */
    translation_differs: z.boolean(),
    matches: z.array(WordListMatch),
    suggestions: z.array(z.string()),
  })
  .strict();
export type WordListLine = z.infer<typeof WordListLine>;

export const WordListCheck = z
  .object({
    class_id: ClassId,
    lines: z.array(WordListLine),
    summary: z
      .object({
        lines: z.int().min(0),
        in_class: z.int().min(0),
        found_with_audio: z.int().min(0),
        found_without_audio: z.int().min(0),
        choose: z.int().min(0),
        not_found: z.int().min(0),
        duplicate: z.int().min(0),
        invalid: z.int().min(0),
      })
      .strict(),
  })
  .strict();
export type WordListCheck = z.infer<typeof WordListCheck>;
