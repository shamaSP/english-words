import { z } from 'zod';
import { Enums, StateVersion, Timestamp, Uuid } from './common.ts';

/**
 * Навчальний цикл учня — Arch v1.4 F.1 (Learning / Progress), ТЗ v1.2 §8.2–§8.4, §20.8–§20.9.
 * F.2 задає для цих схем лише перелік полів; конкретна форма тут — мінімальна для екранів HOME і LEARN.
 * Ідентифікатори контенту можуть бути будь-якої версії UUID (службове завантаження дає v5): `ContentId`.
 */
const ContentId = z.uuid();
const Count = z.int().min(0);

/** `GET /api/v1/contexts/{id}/progress` → ProgressView. Листок — лише відображення стану з сервера (ТЗ §9.8). */
export const ProgressView = z
  .object({
    context_id: Uuid,
    state_version: StateVersion,
    opened_stage: z.int().min(1).max(6),
    /** Календарний день у profile_timezone (ТЗ §16: learning_day обчислює сервер). */
    learning_day: z.iso.date(),
    /** Self Mode — learning.default_daily_target (ТЗ §20.14). */
    daily_target: Count,
    new_items_today: Count,
    word_counts: z.record(Enums.student_word_state, Count),
    /**
     * `pending` — слова, зіграні й готові до перевірки (READY_FOR_TEST / READY_FOR_RETEST). З 27.11 (D-45, власник:
     * «появу листків, тільки після перевірки») це **не листки**: дерево малює лише `green`, а `pending` — лічильник
     * «N слів чекають перевірки» на HOME. Було (D-41, 26.11): тимчасові листки до перевірки.
     */
    leaves: z.object({ green: Count, yellow: Count, pending: Count.optional() }).strict(),
  })
  .strict();
export type ProgressView = z.infer<typeof ProgressView>;

/**
 * Медіа одиниці (ТЗ §6.5: image_assets, audio_assets, ukrainian_audio_asset_id). URL статики `/media/…` за точним
 * хешем (ADR-0005). `null` — медіа немає: залежний канал (IMAGE / AUDIO) для цієї одиниці недоступний (ТЗ §6.6).
 */
export const ItemMedia = z
  .object({
    image_url: z.string().startsWith('/media/').nullable(),
    audio_en_url: z.string().startsWith('/media/').nullable(),
    audio_uk_url: z.string().startsWith('/media/').nullable(),
  })
  .strict();
export type ItemMedia = z.infer<typeof ItemMedia>;
export const NO_MEDIA: ItemMedia = { image_url: null, audio_en_url: null, audio_uk_url: null };

export const LearningBlockItem = z
  .object({
    learning_item_id: ContentId,
    content_version_id: ContentId,
    position: z.int().min(1),
    english_form: z.string().min(1),
    ukrainian_meaning: z.string().min(1),
    gloss_uk: z.string().nullable(),
    /**
     * Транскрипція IPA en-GB для картки знайомства (02_LEARN; ТЗ EC-WORD-013: може бути відсутня).
     * У DDL App E колонки немає — `source_metadata.transcription` (D-42, CONFLICTS N-43).
     */
    transcription: z.string().nullable(),
    categories: z.array(z.string()),
    /**
     * Одноразовий interaction_token картки знайомства (INV-020), виданий сервером із блоком.
     * Картка дає ≤ 1 qualified exposure (ТЗ §8.5, ADR-0009 §3).
     */
    card_interaction_token: ContentId,
    media: ItemMedia,
  })
  .strict();
export type LearningBlockItem = z.infer<typeof LearningBlockItem>;

/** Блок нових слів (ТЗ §8.2): незмінний snapshot з вибору Vocabulary Queue. */
/**
 * Слово-дистрактор для LEARN-ігор блоку (Catch §2.2, Pop Rush §2, Shared §4): опубліковане слово поза блоком.
 * App F не задає, звідки гра бере дистрактори — тлумачення агента (CONFLICTS N-26): сервер видає пул разом із блоком,
 * детермінований від block_id, щоб гра не потребувала окремого запиту й повтор блоку давав той самий пул.
 */
export const GameDistractor = z
  .object({
    learning_item_id: ContentId,
    english_form: z.string().min(1),
    ukrainian_meaning: z.string().min(1),
    media: ItemMedia,
  })
  .strict();
export type GameDistractor = z.infer<typeof GameDistractor>;

export const LearningBlock = z
  .object({
    block_id: Uuid,
    context_id: Uuid,
    state: z.enum(['active', 'completed', 'cancelled']),
    algorithm_version: z.string(),
    created_at: Timestamp,
    items: z.array(LearningBlockItem),
    game_distractors: z.array(GameDistractor),
    /**
     * D-41 / ADR-0015: `new_items` — нові слова; `relearn` — слова, не вгадані в перевірці (картки + інша гра).
     * Відсутнє поле = `new_items`.
     */
    block_kind: z.enum(['new_items', 'relearn']).optional(),
    /**
     * D-41: ігри, у які з цими словами вже грали (qualified показ) — блок повторення бере іншу гру. D-52: разом з іграми,
     * зіграними в цьому блоці: якщо блок ще відкритий (гра не показала якесь слово), наступна гра — інша.
     */
    played_game_ids: z.array(z.string()).optional(),
  })
  .strict();
export type LearningBlock = z.infer<typeof LearningBlock>;

/** `POST /api/v1/contexts/{id}/learning-blocks` (Idempotency-Key + expected_state_version). */
export const CreateLearningBlockRequest = z
  .object({ expected_state_version: StateVersion })
  .strict();
export type CreateLearningBlockRequest = z.infer<typeof CreateLearningBlockRequest>;

export const CreateLearningBlockResponse = LearningBlock.extend({
  /** Нова версія контексту після створення блоку. */
  state_version: StateVersion,
  /** EC-VOC-002: менший блок — з причиною, без прихованої підміни. */
  shortfall: z.enum(['insufficient_candidates']).nullable(),
}).strict();
export type CreateLearningBlockResponse = z.infer<typeof CreateLearningBlockResponse>;

export const ActivityType = z.enum([
  'immediate_stop',
  /** ТЗ §10, EC-ASMT-001: контекст без завершеного вхідного контролю — словниковий прогрес закритий (ADR-0010). */
  'assessment',
  'test',
  'relearn',
  'confirm',
  'practice',
  'learn',
  'resume_block',
  'new_block',
  'done_for_now',
]);
export type ActivityType = z.infer<typeof ActivityType>;

/** `GET /api/v1/contexts/{id}/next-activity` → NextActivitySnapshot (F.2). */
export const NextActivitySnapshot = z
  .object({
    activity_type: ActivityType,
    context_id: Uuid,
    state_version: StateVersion,
    algorithm_version: z.string(),
    /**
     * Поля рішення scheduler'а (item, причина, розмір блоку, шлюз +5). Для підписів «скільки лишилося» (числа):
     * `new_words_left` — нові слова, що ще є для учня поза відкритим блоком; `block_words_left` — слова відкритого
     * блоку, які ще вчаться (без доповнення знайомими, ERRATA E-30); `carried_words` — невгадані з перевірки (D-52).
     */
    payload: z.record(z.string(), z.unknown()),
    /** Активний блок контексту, якщо є (LEARN показує його незмінним, TV-13). */
    active_block: LearningBlock.nullable(),
  })
  .strict();
export type NextActivitySnapshot = z.infer<typeof NextActivitySnapshot>;

// ---------------------------------------------------------------- game input (ЧЕРНЕТКА, CONFLICTS N-26)
/**
 * `GET /api/v1/contexts/{id}/game-input` — слова для LEARN-ігор (ADR-0009 §5 `game-input-v1`).
 * Операції в Arch v1.4 F.1 немає (N-26): read-only, без зміни схеми БД; навмисно НЕ в OPERATIONS/ERRATA_OPERATIONS,
 * доки власник не затвердить ERRATA. Сервер лише віддає контент — які ігри й скільки показів, вирішує оркестратор/сервер.
 */
export const GameInputItem = z
  .object({
    learning_item_id: ContentId,
    /** `learning_items.sense_id` (App E: nullable). */
    sense_id: ContentId.nullable(),
    content_version_id: ContentId,
    english_form: z.string().min(1),
    ukrainian_meaning: z.string().min(1),
    accepted_answers: z.array(z.object({ lang: z.enum(['en', 'uk']), value: z.string() }).strict()),
    /**
     * Пастки Lane Runner, які сервер перевірив англійським словником (GAME-03 §3, §13): лише не-слова за
     * `typo_ruleset_version`. Порожньо — форма не підходить для Lane Runner (§2.2) або безпечних пасток немає.
     */
    lane_runner_typos: z.array(z.string()),
    /** Піктограма й озвучка слова (ТЗ §6.5); `null` — каналу немає (ТЗ §6.6). */
    media: ItemMedia,
  })
  .strict();
export type GameInputItem = z.infer<typeof GameInputItem>;

export const GameInputPackage = z
  .object({
    input_version: z.literal('game-input-v1-draft'),
    typo_ruleset_version: z.literal('typo-ruleset-v1'),
    context_id: Uuid,
    /** Активний блок (нові за сьогодні); null — блоку немає (спершу «Вчити»). */
    block_id: Uuid.nullable(),
    block_items: z.array(GameInputItem),
    /** Інші слова, введені сьогодні (learning day у profile_timezone) поза активним блоком — GAME-03 §2.1 (B). */
    new_today_items: z.array(GameInputItem),
    /** Слова, введені до сьогодні — GAME-03 §2.1 (A) «відомі слова»; review-пул GAME-05 §2. Найновіші першими. */
    known_items: z.array(GameInputItem),
    /**
     * Опубліковані слова до відкритого Stage, яких учень ще не вводив — ЛИШЕ як дистрактори (Shared §4; Catch §10.1
     * recall «поза поточною сесією»). Цілями в іграх не бувають.
     */
    extra_items: z.array(GameInputItem),
    /**
     * ERRATA E-35: слова бази поза списком класу — ЛИШЕ неправильні варіанти, коли своїх (`extra_items`) бракує.
     * Учень їх не вчить: цілями вони не бувають у жодній грі.
     */
    filler_items: z.array(GameInputItem),
  })
  .strict();
export type GameInputPackage = z.infer<typeof GameInputPackage>;

// ---------------------------------------------------------------- arcade input (ЧЕРНЕТКА, D-43, N-44)
/**
 * `GET /api/v1/contexts/{id}/arcade-input?seed=…` — слова для розділу «Ігри» (D-43, власник 27.11.2026: «кнопка ігри
 * це окрема історія… працюємо на рекорди і використовуємо всі слова з бази»). Лише читання, як game-input (N-26):
 * операції в Arch v1.4 F.1 немає. Розділ «Ігри» не надсилає факти показів і не змінює стани слів (N-44 п. 2).
 * `familiarity`: known — слово з листком (GREEN, YELLOW, SUSPECT); learning — учень його вже вводив; new — ще ні.
 * Порядок: known → learning → new, усередині — детермінований від `seed` запуску (щоразу інші слова з бази).
 */
export const ArcadeFamiliarity = z.enum(['known', 'learning', 'new']);
export type ArcadeFamiliarity = z.infer<typeof ArcadeFamiliarity>;
export const ArcadeInputItem = GameInputItem.extend({ familiarity: ArcadeFamiliarity }).strict();
export type ArcadeInputItem = z.infer<typeof ArcadeInputItem>;
export const ArcadeSeed = z.string().regex(/^[A-Za-z0-9:_-]{1,64}$/);
/**
 * D-56: `?page=` — сторінка тієї самої вибірки (той самий seed): безкінечні Catch / Pop Rush довантажують слова
 * сторінками, доки не пройдуть усю базу. Без параметра — 0 (перша сторінка, як до D-56).
 */
export const ArcadePage = z.coerce.number().int().min(0).max(10_000);
export const ArcadeInputPackage = z
  .object({
    input_version: z.literal('arcade-input-v1-draft'),
    typo_ruleset_version: z.literal('typo-ruleset-v1'),
    context_id: Uuid,
    seed: ArcadeSeed,
    items: z.array(ArcadeInputItem),
  })
  .strict();
export type ArcadeInputPackage = z.infer<typeof ArcadeInputPackage>;
/**
 * `POST /api/v1/learning-blocks/{id}/exposures` — факт контакту (ТЗ §8.5, §9.2; ADR-0009 §1, §3; INV-022).
 * Клієнт надсилає факт, а не «exposure»: qualified вирішує сервер. Поки — лише `source: card`
 * (картка знайомства); ігрові факти `game-evidence-v1` додаються до цього ж union у зоні ігор.
 */
export const CardExposureFact = z
  .object({
    source: z.literal('card'),
    learning_item_id: ContentId,
    interaction_token: ContentId,
    /** Що реально показано/відтворено (ADR-0009 §1). Сервер зараховує лише те, що є в item. */
    representation: z.array(z.enum(['text', 'pictogram', 'audio'])).min(1),
    /** Стимул повністю завантажений/відтворений. */
    assets_loaded: z.boolean(),
    /** Вкладка лишалась видимою весь час показу картки. */
    visible_throughout: z.boolean(),
    client_occurred_at: Timestamp.optional(),
  })
  .strict();
export type CardExposureFact = z.infer<typeof CardExposureFact>;

/**
 * Ігровий факт `game-evidence-v1` (ADR-0009 §1–§2; ТЗ §9.3, §20.26): подія-доказ гри, а не exposure.
 * Qualified вирішує сервер (ТЗ §8.5): видимість і завантаження, інтервал між контактами того самого item
 * (≥ 2 інших item або ≥ 20 с), лише item у стані LEARNING. Поля збігаються з `GameExposureFact` з `@ew/learn-runtime`.
 */
export const GameExposureFact = z
  .object({
    source: z.literal('game'),
    game_evidence_version: z.literal('game-evidence-v1'),
    game_id: z.enum(['GAME-01', 'GAME-02', 'GAME-03', 'GAME-04', 'GAME-05']),
    game_spec_version: z.string().min(1).max(16),
    shared_contract_version: z.string().min(1).max(16),
    /** UUID спроби (Shared §6: нова на кожну спробу). */
    attempt_id: ContentId,
    learn_game_session_id: ContentId,
    /** Номер події-доказу в спробі (раунд, target-сесія, gate, етап, пара). */
    source_index: z.int().min(0).max(10_000),
    source_event: z.enum([
      'round_success',
      'target_end',
      'gate_correct',
      'answer_landing',
      'level_solved',
    ]),
    learning_item_id: ContentId,
    sense_id: ContentId,
    /** Версія контенту, яку показала гра (Shared §2). */
    content_version: ContentId,
    /** `gameInteractionToken(block, game, attempt, source_index, item)` — сервер перевіряє (INV-020; N-??). */
    interaction_token: ContentId,
    led: z.enum(['ua', 'en', 'pair']),
    representation: z.array(z.enum(['text', 'pictogram', 'audio'])).min(1),
    occurred_at_active_ms: z.int().min(0),
    active_game_time_ms: z.int().min(0),
    visible_throughout: z.boolean(),
    assets_loaded: z.boolean(),
    completion: z.enum(['completed', 'motor_fail']),
    client_occurred_at: Timestamp.optional(),
  })
  .strict();
export type GameExposureFact = z.infer<typeof GameExposureFact>;

export const RecordExposureRequest = z.discriminatedUnion('source', [
  CardExposureFact,
  GameExposureFact,
]);
export type RecordExposureRequest = z.infer<typeof RecordExposureRequest>;

export const ExposureRejection = z.enum([
  'not_visible',
  'assets_not_loaded',
  'card_limit',
  'duplicate_interaction',
  'item_not_learning',
  /** ТЗ §8.5: між двома exposure того самого item — < 2 інших item і < 20 с. */
  'too_soon',
  /** ADR-0009 §1: моторна поразка не є змістовним контактом. */
  'motor_fail',
]);

export const ExposureResult = z
  .object({
    exposure_event_id: Uuid.nullable(),
    learning_item_id: ContentId,
    qualified: z.boolean(),
    rejection_reason: ExposureRejection.nullable(),
    /** Кількість qualified exposure item після запису (ТЗ §8.5, поріг ≥ 6 — разом з іграми). */
    exposure_count: Count,
    /** Ігровий факт: item після запису виконав усі умови §8.5 і перейшов у READY_FOR_TEST. */
    ready_for_test: z.boolean().optional(),
  })
  .strict();
export type ExposureResult = z.infer<typeof ExposureResult>;

/**
 * `POST /api/v1/learning-blocks/{id}/recall` — «Які слова ти вчив?» після гри блоку (D-52, ERRATA E-27). Клієнт
 * надсилає факт — які слова вибрав учень; рішення приймає сервер (PROJECT_BRIEF §8 п. 1): вибрано всі слова блоку —
 * гру зараховано, слова блоку, які гра показала (qualified), стають READY_FOR_TEST; ні — гру не зараховано, блок
 * лишається відкритим, на будь-якому пристрої ці слова вчаться спочатку.
 */
export const BlockRecallRequest = z
  .object({
    game_id: z.enum(['GAME-01', 'GAME-02', 'GAME-03', 'GAME-04', 'GAME-05']),
    /** Вибрані слова (варіантів у кроці — до 12). */
    selected_learning_item_ids: z.array(ContentId).max(12),
  })
  .strict();
export type BlockRecallRequest = z.infer<typeof BlockRecallRequest>;

export const BlockRecallResult = z
  .object({
    block_id: Uuid,
    recall_version: z.string(),
    /** Вибрано всі слова блоку й жодного зайвого — гру зараховано. */
    passed: z.boolean(),
    /** Скільки слів блоку вибрано правильно і скільки треба. */
    correct_count: Count,
    need: Count,
    /** Слова, що після зарахованої гри перейшли в READY_FOR_TEST. */
    ready_item_ids: z.array(ContentId),
  })
  .strict();
export type BlockRecallResult = z.infer<typeof BlockRecallResult>;

/**
 * `GET /api/v1/contexts/{id}/check-plan` — ERRATA E-21, D-41, ADR-0015 (власник 26.11): перевірка блоку — до 20 слів:
 * нові (READY_FOR_TEST, одне питання TEST → листок) + вивчені (одне питання PRACTICE, `in_check: true`). Якщо слів
 * менше — усі, що є. Лише читання; питання видають і перевіряють операції TEST / PRACTICE.
 */
export const CheckPlan = z
  .object({
    context_id: z.uuid(),
    plan_version: z.string(),
    new_item_ids: z.array(z.uuid()),
    review_item_ids: z.array(z.uuid()),
  })
  .strict();
export type CheckPlan = z.infer<typeof CheckPlan>;
