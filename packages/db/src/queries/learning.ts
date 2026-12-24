import type { SqlClient } from '../sql';
import type { LearningContextRow } from '../commands/self-context';

/**
 * Читання навчального стану контексту (Arch v1.4 App E). Кожна функція — один оператор (ADR-0003);
 * читання не змінює стан, тож узгодженість між ними не потрібна для рішень — команда перевіряє state_version.
 */

export interface OwnedContextRow extends LearningContextRow {
  student_id: string;
  profile_timezone: string;
}

/** Контекст, що належить учню з цим subject (Arch §11.2: хто питає — лише з БД). */
export async function readOwnedContext(
  sql: SqlClient,
  authSubject: string,
  contextId: string,
): Promise<OwnedContextRow | null> {
  const rows = await sql.query<OwnedContextRow>(
    `SELECT c.context_id, c.context_type, c.class_id, c.status, c.literacy_mode, c.placement_difficulty,
            c.opened_stage, c.state_version, c.student_id, p.profile_timezone
       FROM learning_contexts c JOIN user_profiles p ON p.user_id = c.student_id
      WHERE c.context_id = $1 AND p.auth_subject = $2
        AND p.deleted_at IS NULL AND p.anonymized_at IS NULL AND p.account_status = 'active'`,
    [contextId, authSubject],
  );
  return rows[0] ?? null;
}

export interface WordStateRow {
  learning_item_id: string;
  current_state: string;
  queue_entered_at: string | Date | null;
  introduced_at: string | Date | null;
  fall_count: number;
  due_at: string | Date | null;
  /** Версія стану слова — seed плану перевірки (D-41). */
  state_version?: number | string;
}

export async function readWordStates(sql: SqlClient, contextId: string): Promise<WordStateRow[]> {
  return sql.query<WordStateRow>(
    `SELECT s.learning_item_id, s.current_state, s.queue_entered_at, s.introduced_at, s.fall_count, m.due_at,
            s.state_version
       FROM student_word_states s
       LEFT JOIN memory_states m ON m.context_id = s.context_id AND m.learning_item_id = s.learning_item_id
      WHERE s.context_id = $1`,
    [contextId],
  );
}

/** Скільки нових item введено за поточний learning day у profile_timezone (ТЗ §16, §8.4). */
export async function countNewItemsToday(
  sql: SqlClient,
  contextId: string,
  timezone: string,
  now: string,
): Promise<{ learning_day: string; n: number }> {
  const rows = await sql.query<{ learning_day: string; n: number }>(
    `SELECT to_char(($3::timestamptz AT TIME ZONE $2)::date, 'YYYY-MM-DD') AS learning_day,
            (SELECT count(*)::int FROM student_word_states
              WHERE context_id = $1 AND introduced_at IS NOT NULL
                AND (introduced_at AT TIME ZONE $2)::date = ($3::timestamptz AT TIME ZONE $2)::date) AS n`,
    [contextId, timezone, now],
  );
  const r = rows[0];
  return { learning_day: String(r?.learning_day), n: Number(r?.n ?? 0) };
}

export async function readOpenTestCycleItemIds(
  sql: SqlClient,
  contextId: string,
): Promise<string[]> {
  const rows = await sql.query<{ learning_item_id: string }>(
    `SELECT DISTINCT learning_item_id FROM test_cycles WHERE context_id = $1 AND state = 'active'`,
    [contextId],
  );
  return rows.map((r) => r.learning_item_id);
}

/**
 * Власне слово викладача (ERRATA E-36) видно лише контекстам класу, для якого його створено. Власник записаний у самій
 * версії (`source_metadata.owner_class_id`), а не в категорії: вилучене зі списку слово не стає «словом бази».
 * Кожен запит, що бере слова НЕ зі стану учня чи його блоку, мусить мати цю умову. `v` — learning_item_versions,
 * `ctx` — SQL-вираз id контексту.
 */
export function visibleWordSql(ctx: string): string {
  return `(v.source_metadata->>'owner_class_id' IS NULL
          OR EXISTS (SELECT 1 FROM learning_contexts oc
                      WHERE oc.context_id = ${ctx} AND oc.class_id::text = v.source_metadata->>'owner_class_id'))`;
}

/**
 * Слова контексту: для класу — лише item активних категорій класу (`class_category_selections`, ТЗ §4.1 «активні
 * тематичні категорії слів», ADR-0014); Self Mode і клас без вибраних категорій — без обмеження (ТЗ §5).
 * Власні слова інших класів відкинуто завжди (visibleWordSql, E-36). `ctx` — SQL-вираз id контексту.
 */
export function contextWordFilterSql(ctx: string): string {
  return `(${visibleWordSql(ctx)} AND ${inClassListSql(ctx)})`;
}

/** Лише частина «у списку класу» — для добору слів ПОЗА списком (filler, E-35). */
function inClassListSql(ctx: string): string {
  return `(NOT EXISTS (SELECT 1 FROM learning_contexts fc
                        JOIN class_category_selections fs ON fs.class_id = fc.class_id AND fs.active
                       WHERE fc.context_id = ${ctx})
          OR EXISTS (SELECT 1 FROM learning_contexts fc
                       JOIN class_category_selections fs ON fs.class_id = fc.class_id AND fs.active
                       JOIN learning_item_categories fl ON fl.category_id = fs.category_id
                      WHERE fc.context_id = ${ctx} AND fl.content_version_id = v.content_version_id))`;
}

/**
 * SQL-вираз jsonb `media` для версії `v` (ролі learning_item_version_assets: `image_primary`, `audio` + locale
 * en-GB, `ukrainian_audio` — content-tools media-seed). URL — шлях статики `/media/…` (ADR-0005).
 */
export const ITEM_MEDIA_SQL = `jsonb_build_object(
  'image_url', (SELECT '/' || ca.storage_key FROM learning_item_version_assets la JOIN content_assets ca ON ca.asset_id = la.asset_id
                 WHERE la.content_version_id = v.content_version_id AND la.role = 'image_primary' ORDER BY ca.storage_key LIMIT 1),
  'audio_en_url', (SELECT '/' || ca.storage_key FROM learning_item_version_assets la JOIN content_assets ca ON ca.asset_id = la.asset_id
                 WHERE la.content_version_id = v.content_version_id AND la.role = 'audio' AND ca.locale = 'en-GB' ORDER BY ca.storage_key LIMIT 1),
  'audio_uk_url', (SELECT '/' || ca.storage_key FROM learning_item_version_assets la JOIN content_assets ca ON ca.asset_id = la.asset_id
                 WHERE la.content_version_id = v.content_version_id AND la.role = 'ukrainian_audio' ORDER BY ca.storage_key LIMIT 1))`;

export interface BlockMedia {
  image_url: string | null;
  audio_en_url: string | null;
  audio_uk_url: string | null;
}

export interface BlockRow {
  block_id: string;
  context_id: string;
  state: 'active' | 'completed' | 'cancelled';
  algorithm_version: string;
  created_at: string | Date;
  /** `new_items` | `relearn` (D-41). */
  block_type?: string;
  /** D-41: ігри, у які з цими словами грали до створення блоку. */
  played_game_ids?: string[] | string;
  items: {
    learning_item_id: string;
    content_version_id: string;
    position: number;
    english_form: string;
    ukrainian_meaning: string;
    gloss_uk: string | null;
    transcription: string | null;
    categories: string[];
    media: BlockMedia;
  }[];
}

/** Активний блок контексту з незмінним snapshot контенту (версії з learning_block_items, TV-13). */
/**
 * D-41 / ADR-0015: стан слів блоку для циклу «гра → перевірка». `checked` — слово вже мало завершену перевірку
 * (цикл passed / needs_relearn), розпочату після створення блоку. Блок вважається перевіреним (можна відкривати
 * наступний), коли жодне його слово не в LEARNING і кожне READY_FOR_TEST уже перевірялося.
 */
export async function readBlockCheckStatus(
  sql: SqlClient,
  blockId: string,
): Promise<{ learning_item_id: string; current_state: string | null; checked: boolean }[]> {
  return sql.query(
    `SELECT bi.learning_item_id, s.current_state,
            EXISTS (SELECT 1 FROM test_cycles t
                     WHERE t.context_id = b.context_id AND t.learning_item_id = bi.learning_item_id
                       AND t.state IN ('passed', 'needs_relearn') AND t.started_at >= b.created_at) AS checked
       FROM learning_blocks b
       JOIN learning_block_items bi ON bi.block_id = b.block_id
       LEFT JOIN student_word_states s ON s.context_id = b.context_id AND s.learning_item_id = bi.learning_item_id
      WHERE b.block_id = $1
      ORDER BY bi.position`,
    [blockId],
  );
}

/**
 * D-41: блок відкритий, поки в ньому є незігране слово — LEARNING без перевірки після створення блоку. Слово, що вже
 * мало перевірку й провалило її, теж LEARNING, але його вчить окремий блок повторення.
 */
export function blockOpen(
  items: readonly { current_state: string | null; checked: boolean | string }[],
): boolean {
  return items.some(
    (i) => i.current_state === 'learning' && !(i.checked === true || i.checked === 't'),
  );
}

/**
 * D-41: READY_FOR_TEST-слова, чия остання перевірка провалена (needs_relearn) — повторна перевірка.
 * D-52: лише ті, що вчили в блоці повторення. Невгадане слово, перенесене в блок нових слів (≥ 7 з 10), перевіряється
 * разом зі своєю новою десяткою, а не одразу після п'ятірки.
 */
export async function readRetestItemIds(sql: SqlClient, contextId: string): Promise<string[]> {
  const rows = await sql.query<{ learning_item_id: string }>(
    `SELECT t.learning_item_id FROM (
        SELECT DISTINCT ON (learning_item_id) learning_item_id, state
          FROM test_cycles WHERE context_id = $1
         ORDER BY learning_item_id, started_at DESC) t
       JOIN student_word_states s ON s.context_id = $1 AND s.learning_item_id = t.learning_item_id
      WHERE t.state = 'needs_relearn' AND s.current_state = 'ready_for_test'
        AND COALESCE((SELECT b.block_type FROM learning_block_items bi
                        JOIN learning_blocks b ON b.block_id = bi.block_id
                       WHERE b.context_id = $1 AND bi.learning_item_id = t.learning_item_id
                       ORDER BY b.created_at DESC, b.block_id DESC LIMIT 1), 'relearn') = 'relearn'`,
    [contextId],
  );
  return rows.map((r) => r.learning_item_id);
}

/**
 * D-52: скільки різних слів учень почав за поточний learning day (profile_timezone) у блоках нових слів — нові й
 * перенесені невгадані. Блоки повторення не рахуються. Обов'язкова десятка дня — коли їх ≥ денної цілі.
 */
export async function countBlockItemsToday(
  sql: SqlClient,
  contextId: string,
  timezone: string,
  now: string,
): Promise<number> {
  const rows = await sql.query<{ n: number }>(
    `SELECT count(DISTINCT bi.learning_item_id)::int AS n
       FROM learning_blocks b JOIN learning_block_items bi ON bi.block_id = b.block_id
      WHERE b.context_id = $1 AND b.block_type <> 'relearn' AND b.state <> 'cancelled'
        -- Знайомі слова-доповнення короткого блоку (BLOCK_PADDING_V1) — не нові, у денну ціль не рахуються.
        AND NOT COALESCE(b.selection_snapshot->'padding_item_ids', '[]'::jsonb) ? bi.learning_item_id::text
        AND (b.created_at AT TIME ZONE $2)::date = ($3::timestamptz AT TIME ZONE $2)::date`,
    [contextId, timezone, now],
  );
  return Number(rows[0]?.n ?? 0);
}

/**
 * D-41: слова для блоку повторення — LEARNING поза відкритим блоком (не вгадані в перевірці), найдавніші першими;
 * версія змісту — з останнього блоку, де слово було. D-54: і забуті (FALLEN …); слово з вхідного контролю, якого в
 * блоках не було, — з опублікованою версією.
 */
export async function readRelearnItems(
  sql: SqlClient,
  contextId: string,
  limit: number,
): Promise<{ learning_item_id: string; content_version_id: string }[]> {
  return sql.query(
    `SELECT x.learning_item_id, x.content_version_id FROM (
        SELECT s.learning_item_id, s.queue_entered_at,
               COALESCE(
                 (SELECT bi.content_version_id FROM learning_block_items bi
                    JOIN learning_blocks b ON b.block_id = bi.block_id
                   WHERE b.context_id = s.context_id AND bi.learning_item_id = s.learning_item_id
                   ORDER BY b.created_at DESC LIMIT 1),
                 -- D-54: забуте слово, зараховане вхідним контролем, у блоках не було — опублікована версія.
                 (SELECT v.content_version_id FROM learning_item_versions v
                   WHERE v.learning_item_id = s.learning_item_id AND v.content_status = 'published'
                   ORDER BY v.content_version_id LIMIT 1)) AS content_version_id
          FROM student_word_states s
         -- D-54: забуті (FALLEN / RELEARNING / READY_FOR_RETEST) — теж невивчені.
         WHERE s.context_id = $1 AND s.current_state IN ('learning', 'fallen', 'relearning', 'ready_for_retest')) x
      WHERE x.content_version_id IS NOT NULL
      ORDER BY x.queue_entered_at NULLS LAST, x.learning_item_id
      LIMIT $2`,
    [contextId, limit],
  );
}

/**
 * D-41: доповнення блоку повторення до 5 слів (ігри будуються рівно на 5 словах блоку — Catch §2, GAME-02 §2):
 * нещодавно вивчені слова (GREEN, найновіші першими), версія змісту — опублікована.
 */
export async function readRelearnPadding(
  sql: SqlClient,
  contextId: string,
  exclude: readonly string[],
  limit: number,
): Promise<{ learning_item_id: string; content_version_id: string }[]> {
  if (limit <= 0) return [];
  return sql.query(
    `SELECT s.learning_item_id, v.content_version_id
       FROM student_word_states s
       JOIN learning_item_versions v ON v.learning_item_id = s.learning_item_id AND v.content_status = 'published'
      WHERE s.context_id = $1 AND s.current_state = 'green' AND NOT (s.learning_item_id = ANY($2::uuid[]))
      ORDER BY s.learned_at DESC NULLS LAST, s.learning_item_id
      LIMIT $3`,
    [contextId, exclude, limit],
  );
}

/**
 * D-41 (ігри — рівно 5 слів блоку): доповнення короткого блоку нових слів, коли нових слів у базі класу лишилось
 * менше п'яти. Спершу вивчені (GREEN, найновіші), далі ті, що чекають перевірки (READY_FOR_TEST, найдавніші).
 * Їхній стан блок не змінює: LEARNING_ITEM_INTRODUCED пишеться лише для нових слів, recall зараховує лише LEARNING.
 */
export async function readBlockPadding(
  sql: SqlClient,
  contextId: string,
  exclude: readonly string[],
  limit: number,
): Promise<{ learning_item_id: string; content_version_id: string }[]> {
  if (limit <= 0) return [];
  return sql.query(
    `SELECT s.learning_item_id, v.content_version_id
       FROM student_word_states s
       JOIN learning_item_versions v ON v.learning_item_id = s.learning_item_id AND v.content_status = 'published'
      WHERE s.context_id = $1 AND s.current_state IN ('green', 'ready_for_test')
        AND NOT (s.learning_item_id = ANY($2::uuid[]))
      ORDER BY (s.current_state = 'green') DESC,
               CASE WHEN s.current_state = 'green' THEN s.learned_at END DESC NULLS LAST,
               s.queue_entered_at NULLS LAST, s.learning_item_id
      LIMIT $3`,
    [contextId, exclude, limit],
  );
}

/** D-41: ігри, у які з цими словами вже грали (qualified показ). */
export async function readPlayedGames(
  sql: SqlClient,
  contextId: string,
  itemIds: readonly string[],
): Promise<string[]> {
  const rows = await sql.query<{ game_id: string }>(
    `SELECT DISTINCT source_id AS game_id FROM exposure_events
      WHERE context_id = $1 AND learning_item_id = ANY($2::uuid[]) AND source_type = 'game' AND qualified
        AND source_id IS NOT NULL
      ORDER BY 1`,
    [contextId, itemIds],
  );
  return rows.map((r) => r.game_id);
}

export async function readActiveBlock(sql: SqlClient, contextId: string): Promise<BlockRow | null> {
  const rows = await sql.query<BlockRow>(
    /* sql */ `SELECT b.block_id, b.context_id, b.state, b.algorithm_version, b.created_at, b.block_type,
            COALESCE((SELECT jsonb_agg(DISTINCT e.source_id) FROM exposure_events e
                        JOIN learning_block_items pi ON pi.block_id = b.block_id AND pi.learning_item_id = e.learning_item_id
                       WHERE e.context_id = b.context_id AND e.source_type = 'game' AND e.qualified
                         AND e.source_id IS NOT NULL), '[]'::jsonb)
              -- D-41: ігри з цими словами до блоку; D-52: і в самому блоці — блок, що лишився відкритим (гра не показала
              -- якесь слово, напр. «Доріжки» без хибних варіантів), наступного разу дасть іншу гру, на будь-якому пристрої.
              AS played_game_ids,
            COALESCE((SELECT jsonb_agg(jsonb_build_object(
                'learning_item_id', bi.learning_item_id, 'content_version_id', bi.content_version_id,
                'position', bi.position, 'english_form', v.english_form, 'ukrainian_meaning', v.ukrainian_meaning,
                'gloss_uk', v.source_metadata->>'gloss_uk',
                'transcription', v.source_metadata->>'transcription',
                'categories', COALESCE((SELECT jsonb_agg(c.slug ORDER BY c.slug)
                                          FROM learning_item_categories lc JOIN categories c ON c.category_id = lc.category_id
                                         WHERE lc.content_version_id = v.content_version_id), '[]'::jsonb),
                'media', ${ITEM_MEDIA_SQL})
                ORDER BY bi.position)
               FROM learning_block_items bi
               JOIN learning_item_versions v ON v.content_version_id = bi.content_version_id
              WHERE bi.block_id = b.block_id), '[]'::jsonb) AS items
       FROM learning_blocks b
      WHERE b.context_id = $1 AND b.state = 'active'
      ORDER BY b.created_at DESC
      LIMIT 1`,
    [contextId],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    ...r,
    items: typeof r.items === 'string' ? JSON.parse(r.items) : r.items,
    played_game_ids:
      typeof r.played_game_ids === 'string' ? JSON.parse(r.played_game_ids) : r.played_game_ids,
  };
}

export interface CandidateRow {
  learning_item_id: string;
  content_version_id: string;
  item_type: string;
  learning_stage_required: number;
  difficulty_level: number;
  frequency_rank: number | null;
  semantic_group_id: string | null;
  semantic_group_code: string | null;
  category_ids: string[];
  prerequisites: { learning_item_id: string; mandatory: boolean }[];
  has_audio: boolean;
  /** Клас має вибраний список слів (активні категорії, ADR-0014): кандидат — з нього (ERRATA E-31). */
  from_class_list: boolean;
}

/** Опубліковані item до відкритого Stage (кандидати Vocabulary Queue, ТЗ §8.2 кроки 1–3). */
export async function readQueueCandidates(
  sql: SqlClient,
  openedStage: number,
  contextId: string,
): Promise<CandidateRow[]> {
  const rows = await sql.query<CandidateRow>(
    `SELECT i.learning_item_id, v.content_version_id, i.item_type, v.learning_stage_required, v.difficulty_level,
            v.frequency_rank, v.semantic_group_id,
            (SELECT g.code FROM semantic_groups g WHERE g.semantic_group_id = v.semantic_group_id) AS semantic_group_code,
            COALESCE((SELECT jsonb_agg(lc.category_id ORDER BY lc.category_id) FROM learning_item_categories lc
                       WHERE lc.content_version_id = v.content_version_id
                         -- Власний набір чужого класу (E-33) не впливає на порядок слів інших учнів.
                         AND NOT EXISTS (SELECT 1 FROM categories oc
                                          WHERE oc.category_id = lc.category_id AND oc.slug LIKE 'class-%'
                                            AND NOT EXISTS (SELECT 1 FROM learning_contexts ox
                                                             WHERE ox.context_id = $2::uuid
                                                               AND oc.slug = 'class-' || ox.class_id::text))),
                     '[]'::jsonb) AS category_ids,
            COALESCE((SELECT jsonb_agg(jsonb_build_object('learning_item_id', p.prerequisite_learning_item_id,
                                                          'mandatory', p.requirement = 'mandatory'))
                        FROM learning_item_prerequisites p WHERE p.content_version_id = v.content_version_id),
                     '[]'::jsonb) AS prerequisites,
            EXISTS (SELECT 1 FROM learning_item_version_assets a JOIN content_assets ca ON ca.asset_id = a.asset_id
                     WHERE a.content_version_id = v.content_version_id AND ca.asset_type = 'audio') AS has_audio,
            EXISTS (SELECT 1 FROM learning_contexts lx
                      JOIN class_category_selections ls ON ls.class_id = lx.class_id AND ls.active
                     WHERE lx.context_id = $2::uuid) AS from_class_list
       FROM learning_items i
       JOIN learning_item_versions v ON v.learning_item_id = i.learning_item_id AND v.content_status = 'published'
      WHERE i.active AND v.learning_stage_required <= $1 AND ${contextWordFilterSql('$2::uuid')}`,
    [openedStage, contextId],
  );
  const parse = <T>(x: unknown): T => (typeof x === 'string' ? JSON.parse(x) : x) as T;
  return rows.map((r) => ({
    ...r,
    category_ids: parse<string[]>(r.category_ids),
    prerequisites: parse<CandidateRow['prerequisites']>(r.prerequisites),
  }));
}

/** Категорії останніх 20 введених item (§20.9 category_deficit). */
export async function readRecentNewCategoryCounts(
  sql: SqlClient,
  contextId: string,
): Promise<Map<string, number>> {
  const rows = await sql.query<{ category_id: string; n: number }>(
    `WITH recent AS (
       SELECT s.learning_item_id FROM student_word_states s
        WHERE s.context_id = $1 AND s.introduced_at IS NOT NULL
        ORDER BY s.introduced_at DESC, s.learning_item_id LIMIT 20)
     SELECT lc.category_id, count(*)::int AS n
       FROM recent r
       JOIN learning_item_versions v ON v.learning_item_id = r.learning_item_id AND v.content_status = 'published'
       JOIN learning_item_categories lc ON lc.content_version_id = v.content_version_id
      GROUP BY lc.category_id`,
    [contextId],
  );
  return new Map(rows.map((r) => [r.category_id, Number(r.n)]));
}

export interface GameInputRow {
  bucket: 'block' | 'new_today' | 'known' | 'extra' | 'filler';
  learning_item_id: string;
  sense_id: string | null;
  content_version_id: string;
  english_form: string;
  ukrainian_meaning: string;
  accepted_answers: unknown;
  media: BlockMedia | string;
}

/**
 * Слова для LEARN-ігор (ADR-0009 §5, чернетка game-input-v1, CONFLICTS N-26). Один оператор (ADR-0003):
 *  - block — версії зі snapshot активного блоку (TV-13), у порядку position;
 *  - new_today — інші item, введені сьогодні (learning day у profile_timezone, ТЗ §8.4), поза активним блоком;
 *  - known — item, введені до сьогодні (GAME-03 §2.1 (A) «відомі слова»), найновіші першими (≤ knownLimit);
 *  - extra — опубліковані item до opened_stage, яких учень не вводив; порядок детермінований від context_id (≤ extraLimit);
 *  - filler — ERRATA E-35: слова бази ПОЗА списком класу, коли extra менше за `fillTo` (короткий або майже вивчений
 *    список); лише неправильні варіанти. Поза класом зі списком порожньо: extra вже бере з усієї бази.
 */
export async function readGameInput(
  sql: SqlClient,
  input: {
    contextId: string;
    blockId: string | null;
    openedStage: number;
    knownLimit: number;
    extraLimit: number;
    /** До скількох неправильних варіантів (extra + filler) добирати словами поза списком класу (E-35). */
    fillTo?: number;
    timezone: string;
    now: string;
  },
): Promise<GameInputRow[]> {
  return sql.query<GameInputRow>(
    `WITH blk AS (
       SELECT 'block'::text AS bucket, bi.position AS ord, i.learning_item_id, i.sense_id, v.content_version_id,
              v.english_form, v.ukrainian_meaning, v.accepted_answers, ${ITEM_MEDIA_SQL} AS media
         FROM learning_block_items bi
         JOIN learning_items i ON i.learning_item_id = bi.learning_item_id
         JOIN learning_item_versions v ON v.content_version_id = bi.content_version_id
        WHERE bi.block_id = $2::uuid),
     known AS (
       SELECT CASE WHEN (s.introduced_at AT TIME ZONE $6::text)::date = ($7::timestamptz AT TIME ZONE $6::text)::date
                   THEN 'new_today' ELSE 'known' END::text AS bucket,
              row_number() OVER (ORDER BY s.introduced_at DESC, s.learning_item_id) AS ord,
              i.learning_item_id, i.sense_id, v.content_version_id, v.english_form, v.ukrainian_meaning, v.accepted_answers,
              ${ITEM_MEDIA_SQL} AS media
         FROM student_word_states s
         JOIN learning_items i ON i.learning_item_id = s.learning_item_id
         JOIN learning_item_versions v ON v.learning_item_id = i.learning_item_id AND v.content_status = 'published'
        WHERE s.context_id = $1::uuid AND s.introduced_at IS NOT NULL
          AND s.learning_item_id NOT IN (SELECT learning_item_id FROM blk)),
     extra AS (
       SELECT 'extra'::text AS bucket,
              row_number() OVER (ORDER BY md5($1::uuid::text || i.learning_item_id::text)) AS ord,
              i.learning_item_id, i.sense_id, v.content_version_id, v.english_form, v.ukrainian_meaning, v.accepted_answers,
              ${ITEM_MEDIA_SQL} AS media
         FROM learning_items i
         JOIN learning_item_versions v ON v.learning_item_id = i.learning_item_id AND v.content_status = 'published'
        WHERE i.active AND v.learning_stage_required <= $3::int
          AND ${contextWordFilterSql('$1::uuid')}
          AND NOT EXISTS (SELECT 1 FROM student_word_states s
                           WHERE s.context_id = $1::uuid AND s.learning_item_id = i.learning_item_id)
          AND i.learning_item_id NOT IN (SELECT learning_item_id FROM blk)),
     filler AS (
       SELECT 'filler'::text AS bucket,
              row_number() OVER (ORDER BY md5($1::uuid::text || i.learning_item_id::text)) AS ord,
              i.learning_item_id, i.sense_id, v.content_version_id, v.english_form, v.ukrainian_meaning, v.accepted_answers,
              ${ITEM_MEDIA_SQL} AS media
         FROM learning_items i
         JOIN learning_item_versions v ON v.learning_item_id = i.learning_item_id AND v.content_status = 'published'
        WHERE (SELECT count(*) FROM extra) < $8::int
          AND i.active AND v.learning_stage_required <= $3::int
          AND ${visibleWordSql('$1::uuid')} AND NOT ${inClassListSql('$1::uuid')}
          AND NOT EXISTS (SELECT 1 FROM student_word_states s
                           WHERE s.context_id = $1::uuid AND s.learning_item_id = i.learning_item_id)
          -- Омограф слова блоку (bear — ведмідь / нести) не може бути «неправильною» відповіддю.
          AND lower(v.english_form) NOT IN (SELECT lower(english_form) FROM blk))
     SELECT bucket, learning_item_id, sense_id, content_version_id, english_form, ukrainian_meaning, accepted_answers, media
       FROM (SELECT * FROM blk
             UNION ALL SELECT * FROM known WHERE ord <= $4::int
             UNION ALL SELECT * FROM extra WHERE ord <= $5::int
             UNION ALL SELECT * FROM filler WHERE ord <= $8::int - (SELECT count(*) FROM extra)) x
      ORDER BY CASE bucket WHEN 'block' THEN 0 WHEN 'new_today' THEN 1 WHEN 'known' THEN 2 WHEN 'extra' THEN 3 ELSE 4 END,
               ord`,
    [
      input.contextId,
      input.blockId,
      input.openedStage,
      input.knownLimit,
      input.extraLimit,
      input.timezone,
      input.now,
      input.fillTo ?? 0,
    ],
  );
}

export interface ArcadeInputRow {
  familiarity: 'known' | 'learning' | 'new';
  learning_item_id: string;
  sense_id: string | null;
  content_version_id: string;
  english_form: string;
  ukrainian_meaning: string;
  accepted_answers: unknown;
  media: BlockMedia | string;
}

/**
 * Слова для розділу «Ігри» (D-43, чернетка arcade-input-v1, N-44). Один оператор, лише читання (ADR-0003):
 *  - known — слова з листком (GREEN, YELLOW, SUSPECT), ≤ knownLimit;
 *  - learning — інші слова, які учень уже вводив, ≤ learningLimit;
 *  - new — опубліковані слова всієї бази контексту (фільтр класу — як у game-input), яких учень ще не має, ≤ newLimit.
 * Етап не обмежує (власник: «використовуємо всі слова з бази»). Порядок у групі — md5(seed ‖ item): кожен запуск
 * бере інші слова, тож з часом у грі бувають усі слова бази.
 *
 * D-56 (власник 02.12.2026: «треба щоб було використання всіх слів з бази а не просто так»): `page` — сторінка того
 * самого порядку (той самий seed): learning і new — наступні `limit` слів, тож гра сторінка за сторінкою проходить
 * усю базу; known — по колу (відомих мало, а повторення потрібне в кожній п'ятірці, D-51). Сторінка поза learning і
 * new — у них порожньо; клієнт тоді починає з нового seed.
 */
export async function readArcadeInput(
  sql: SqlClient,
  input: {
    contextId: string;
    seed: string;
    knownLimit: number;
    learningLimit: number;
    newLimit: number;
    /** D-56: сторінка (0, 1, …) того самого порядку. */
    page?: number;
  },
): Promise<ArcadeInputRow[]> {
  return sql.query<ArcadeInputRow>(
    `WITH pool AS (
       SELECT CASE WHEN s.current_state IN ('green', 'yellow', 'suspect') THEN 'known'
                   WHEN s.introduced_at IS NOT NULL THEN 'learning'
                   ELSE 'new' END::text AS familiarity,
              i.learning_item_id, v.content_version_id
         FROM learning_items i
         JOIN learning_item_versions v ON v.learning_item_id = i.learning_item_id AND v.content_status = 'published'
         LEFT JOIN student_word_states s ON s.context_id = $1::uuid AND s.learning_item_id = i.learning_item_id
        WHERE i.active AND ${contextWordFilterSql('$1::uuid')}),
     ranked AS (
       SELECT p.*, row_number() OVER (PARTITION BY p.familiarity
                                      ORDER BY md5($2::text || p.learning_item_id::text)) AS ord,
              count(*) OVER (PARTITION BY p.familiarity) AS n
         FROM pool p)
     SELECT r.familiarity, i.learning_item_id, i.sense_id, v.content_version_id, v.english_form, v.ukrainian_meaning,
            v.accepted_answers, ${ITEM_MEDIA_SQL} AS media
       FROM ranked r
       JOIN learning_items i ON i.learning_item_id = r.learning_item_id
       JOIN learning_item_versions v ON v.content_version_id = r.content_version_id
      WHERE (r.familiarity = 'known'
             AND r.ord > ($6::int % ceil(r.n::numeric / $3::int)::int) * $3::int
             AND r.ord <= ($6::int % ceil(r.n::numeric / $3::int)::int + 1) * $3::int)
         OR (r.familiarity = 'learning' AND r.ord > $6::int * $4::int AND r.ord <= ($6::int + 1) * $4::int)
         OR (r.familiarity = 'new' AND r.ord > $6::int * $5::int AND r.ord <= ($6::int + 1) * $5::int)
      ORDER BY CASE r.familiarity WHEN 'known' THEN 0 WHEN 'learning' THEN 1 ELSE 2 END, r.ord`,
    [
      input.contextId,
      input.seed,
      input.knownLimit,
      input.learningLimit,
      input.newLimit,
      input.page ?? 0,
    ],
  );
}

export interface GameDistractorRow {
  learning_item_id: string;
  english_form: string;
  ukrainian_meaning: string;
  media: BlockMedia | string;
}

/**
 * Пул дистракторів для ігор блоку: опубліковані слова поза блоком того самого чи нижчого етапу, без збігу
 * англійської форми чи перекладу з будь-яким словом блоку. Порядок — детермінований від block_id (md5),
 * тож активний блок щоразу отримує той самий пул (Catch §2.2, Shared §4). Один оператор, лише читання.
 */
export async function readGameDistractors(
  sql: SqlClient,
  blockId: string,
  contentVersionIds: readonly string[],
  limit = 24,
): Promise<GameDistractorRow[]> {
  return sql.query<GameDistractorRow>(
    `WITH blk AS (
       SELECT v.learning_item_id, lower(v.english_form) AS en, lower(v.ukrainian_meaning) AS uk, v.learning_stage_required
         FROM learning_item_versions v WHERE v.content_version_id = ANY($3::uuid[]))
     SELECT v.learning_item_id, v.english_form, v.ukrainian_meaning, ${ITEM_MEDIA_SQL} AS media
       FROM learning_items i
       JOIN learning_item_versions v ON v.learning_item_id = i.learning_item_id AND v.content_status = 'published'
      WHERE i.active AND i.item_type = 'single_word'
        AND ${visibleWordSql('(SELECT lb.context_id FROM learning_blocks lb WHERE lb.block_id = $1::uuid)')}
        AND v.learning_stage_required <= COALESCE((SELECT max(learning_stage_required) FROM blk), 1)
        AND NOT EXISTS (SELECT 1 FROM blk b WHERE b.learning_item_id = v.learning_item_id
                           OR b.en = lower(v.english_form) OR b.uk = lower(v.ukrainian_meaning))
      ORDER BY md5($1::uuid::text || v.learning_item_id::text)
      LIMIT $2`,
    [blockId, limit, contentVersionIds],
  );
}
