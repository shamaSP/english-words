/**
 * Навчальний цикл контексту для екранів HOME і LEARN — Arch v1.4 F.1:
 *  - getContextProgress   `GET  /api/v1/contexts/{id}/progress`       → ProgressView
 *  - getNextActivity      `GET  /api/v1/contexts/{id}/next-activity`  → NextActivitySnapshot (ТЗ §20.8)
 *  - createLearningBlock  `POST /api/v1/contexts/{id}/learning-blocks` → LearningBlock (ТЗ §8.2, §20.9)
 *  - getCheckPlan         `GET  /api/v1/contexts/{id}/check-plan`     → CheckPlan (D-41, ADR-0015)
 *  - getArcadeInput       `GET  /api/v1/contexts/{id}/arcade-input`   → ArcadeInputPackage (D-43, чернетка)
 * Рішення приймає домен (session-scheduler, vocabulary-queue, learning-cycle); тут — лише читання стану й одна
 * атомарна команда. З 26.11 (D-41) наступна дія — планувальник v2: блок → одна гра → перевірка ≤ 20 слів → блок.
 */
import {
  type ArcadeInputItem,
  type ArcadeInputPackage,
  ArcadePage,
  ArcadeSeed,
  type CheckPlan,
  type CreateLearningBlockResponse,
  CreateLearningBlockRequest,
  type GameInputItem,
  type GameInputPackage,
  type ItemMedia,
  type LearningBlock,
  NO_MEDIA,
  type NextActivitySnapshot,
  type ProgressView,
} from '@ew/contracts/learning';
import { insertLearningBlock } from '@ew/db/commands/learning-block';
import { readIdempotency } from '@ew/db/commands/practice-answer';
import { readSuspectProgress } from '@ew/db/commands/practice-review';
import {
  type BlockRow,
  blockOpen,
  countBlockItemsToday,
  countNewItemsToday,
  ITEM_MEDIA_SQL,
  type OwnedContextRow,
  readActiveBlock,
  readBlockCheckStatus,
  readPlayedGames,
  readRelearnItems,
  readBlockPadding,
  readRelearnPadding,
  readRetestItemIds,
  readArcadeInput,
  readGameInput,
  readGameDistractors,
  readOpenTestCycleItemIds,
  readOwnedContext,
  readQueueCandidates,
  readRecentNewCategoryCounts,
  readWordStates,
  type WordStateRow,
} from '@ew/db/queries/learning';
import type { SqlClient } from '@ew/db/sql';
import {
  CARRY_V1,
  CHECK_V1,
  conflictGroupId,
  type ItemType,
  leafOf,
  type NextAction,
  forgottenToLearning,
  nextActivityV2,
  planCheck,
  SCHEDULER_V1,
  SCHEDULER_V2,
  selectLearningBlock,
  SUSPECT_CONFIRMATION_MIN_OTHER_ITEMS,
  type WordState,
  WORD_STATES,
} from '@ew/domain';
import { TYPO_RULESET_VERSION, typoCandidates } from '@ew/learn-runtime';
import { assessmentRequired } from '../assessment/assessment';
import { IDEMPOTENCY_RETENTION_DAYS, requestHash } from '../idempotency';
import { isEnglishWord } from './lexicon';

export const CREATE_LEARNING_BLOCK_ROUTE = 'POST /api/v1/contexts/{id}/learning-blocks';

export interface LearningDeps {
  readonly sql: SqlClient;
  readonly now: () => number;
  readonly newId: () => string;
}

type Fail<C extends string> = { ok: false; code: C; details?: Record<string, unknown> };

/** ТЗ §8.4: Self Mode — платформне значення learning.default_daily_target (§20.14). Клас — пізніше (фаза 5). */
function dailyTargetOf(ctx: OwnedContextRow): number {
  return ctx.context_type === 'self'
    ? SCHEDULER_V1.config.baseDailyTarget
    : SCHEDULER_V1.config.baseDailyTarget; // ClassLearningSettings.daily_target_new_items — разом із класами
}

const ms = (v: string | Date | null) => (v == null ? null : new Date(v).getTime());

/**
 * interaction_token картки знайомства (INV-020): детермінований з (block_id, learning_item_id), щоб не потребувати
 * окремої колонки в App E. SHA-256 → UUID версії 8 (RFC 9562). Секретом не є: власність блоку перевіряє сервер.
 */
export async function cardInteractionToken(
  blockId: string,
  learningItemId: string,
): Promise<string> {
  const bytes = new TextEncoder().encode(`card:${blockId}:${learningItemId}`);
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).slice(0, 16);
  d[6] = (d[6]! & 0x0f) | 0x80;
  d[8] = (d[8]! & 0x3f) | 0x80;
  const h = [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Драйвер віддає jsonb об'єктом або рядком; без зв'язків медіа — NO_MEDIA (ТЗ §6.6). */
function mediaOf(raw: ItemMedia | string | null | undefined): ItemMedia {
  return typeof raw === 'string' ? (JSON.parse(raw) as ItemMedia) : (raw ?? NO_MEDIA);
}

async function gameDistractors(
  sql: SqlClient,
  blockId: string,
  contentVersionIds: readonly string[],
): Promise<LearningBlock['game_distractors']> {
  const rows = await readGameDistractors(sql, blockId, contentVersionIds);
  return rows.map((r) => ({
    learning_item_id: r.learning_item_id,
    english_form: r.english_form,
    ukrainian_meaning: r.ukrainian_meaning,
    media: mediaOf(r.media),
  }));
}

async function toBlock(sql: SqlClient, b: BlockRow): Promise<LearningBlock> {
  return {
    block_id: b.block_id,
    context_id: b.context_id,
    state: b.state,
    algorithm_version: b.algorithm_version,
    created_at: new Date(b.created_at).toISOString(),
    items: await Promise.all(
      b.items.map(async (i) => ({
        ...i,
        position: Number(i.position),
        card_interaction_token: await cardInteractionToken(b.block_id, i.learning_item_id),
      })),
    ),
    game_distractors: await gameDistractors(
      sql,
      b.block_id,
      b.items.map((i) => i.content_version_id),
    ),
    block_kind: b.block_type === 'relearn' ? 'relearn' : 'new_items',
    played_game_ids:
      typeof b.played_game_ids === 'string'
        ? (JSON.parse(b.played_game_ids) as string[])
        : (b.played_game_ids ?? []),
  };
}

interface Situation {
  ctx: OwnedContextRow;
  states: WordStateRow[];
  newToday: { learning_day: string; n: number };
  /** D-52: слова в блоках нових слів за learning day (нові + перенесені невгадані). */
  blockItemsToday: number;
  /** Відкритий блок — у його грі ще є незіграні слова (D-41); зіграний активний блок — `checkedBlock`. */
  activeBlock: BlockRow | null;
  /** Активний у БД блок, слова якого вже зіграно: закривається командою наступного блоку (D-41). */
  checkedBlock: BlockRow | null;
  openTests: string[];
  /** SUSPECT, які вже можна перевіряти (ТЗ §9.8: ≥ 2 інших item). */
  suspectReady: Set<string>;
  action: NextAction;
  /** Черга нових слів, якщо її вже прочитано для рішення (`new_block`). */
  queue: Awaited<ReturnType<typeof queueSelection>> | null;
}

async function situation(
  deps: LearningDeps,
  ctx: OwnedContextRow,
): Promise<Omit<Situation, 'ctx'>> {
  const now = deps.now();
  const nowIso = new Date(now).toISOString();
  const [states, newToday, blockItemsToday, dbBlock, openTests, suspects, retest] =
    await Promise.all([
      readWordStates(deps.sql, ctx.context_id),
      countNewItemsToday(deps.sql, ctx.context_id, ctx.profile_timezone, nowIso),
      countBlockItemsToday(deps.sql, ctx.context_id, ctx.profile_timezone, nowIso),
      readActiveBlock(deps.sql, ctx.context_id),
      readOpenTestCycleItemIds(deps.sql, ctx.context_id),
      readSuspectProgress(deps.sql, ctx.context_id),
      readRetestItemIds(deps.sql, ctx.context_id),
    ]);
  // D-41: блок, усі слова якого вже зіграно, не тримає навчання — далі наступний блок або перевірка.
  const checked = dbBlock
    ? !blockOpen(await readBlockCheckStatus(deps.sql, dbBlock.block_id))
    : false;
  const activeBlock = dbBlock && !checked ? dbBlock : null;
  const checkedBlock = dbBlock && checked ? dbBlock : null;
  const blockItemIds = new Set(activeBlock?.items.map((i) => i.learning_item_id) ?? []);
  const suspectReady = new Set(
    suspects
      .filter((x) => x.other_items_since_error >= SUSPECT_CONFIRMATION_MIN_OTHER_ITEMS)
      .map((x) => x.learning_item_id),
  );
  /**
   * Чи можна запропонувати дію зі словом зараз (ADR-0012, N-40):
   * SUSPECT — confirmation лише після ≥ 2 інших item (ТЗ §9.8, EC-WORD-002); YELLOW — коли настав due_at;
   * FALLEN / RELEARNING / READY_FOR_RETEST — D-54: забуте слово — невивчене, планується як LEARNING
   *   (`forgottenToLearning`); у LEARNING переводиться, коли потрапляє в блок.
   * LEARNING поза відкритим блоком — слово не вгадали в перевірці: блок повторення (D-41).
   */
  const actionable = (s: WordStateRow): boolean => {
    switch (s.current_state) {
      case 'suspect':
        return suspectReady.has(s.learning_item_id);
      case 'yellow':
        return s.due_at != null && (ms(s.due_at) ?? Infinity) <= now;
      default:
        return true;
    }
  };
  const schedulerInput = {
    now,
    contextAvailable: ctx.status === 'active',
    items: states.map((s) => ({
      learningItemId: s.learning_item_id,
      // D-54: забуті слова (FALLEN, …) — для планувальника невивчені (LEARNING).
      state: forgottenToLearning(s.current_state) as WordState,
      queueEnteredAt: ms(s.queue_entered_at),
      dueAt: ms(s.due_at),
      fallCount: Number(s.fall_count),
      actionable: actionable(s),
    })),
    openTestCycleItemIds: openTests,
    activeBlockId: activeBlock?.block_id ?? null,
    activeBlockItemIds: [...blockItemIds],
    retestItemIds: retest,
    newItemsToday: newToday.n,
    blockItemsToday,
    dailyTarget: dailyTargetOf(ctx),
    // Тестів ще немає → шлюз +5 закритий (ТЗ §8.4, CONFLICTS N-17 п. 2).
    recentFirstTestMastery: null,
  };
  let action = nextActivityV2(schedulerInput);
  let queue: Situation['queue'] = null;
  if (action.kind === 'new_block') {
    // Кінець короткого списку класу: нових слів немає — не пропонувати порожній блок, а перевірити, що чекає.
    const q = await queueSelection(deps, ctx, states, openTests, action.size);
    queue = q;
    if (q.fresh.length === 0 && q.carried.length === 0) {
      const instead = nextActivityV2({ ...schedulerInput, newWordsAvailable: false });
      // Зовсім нічого робити — лишаємо `new_block`: створення блоку чесно відповідає ITEM_NOT_ELIGIBLE
      // («нові слова ще готуються»), як і раніше (pre_reader без озвучки, порожня база класу).
      if (instead.kind !== 'done_for_now') action = instead;
    }
  }
  return {
    states,
    newToday,
    blockItemsToday,
    activeBlock,
    checkedBlock,
    openTests,
    suspectReady,
    action,
    queue,
  };
}

/** Дії, біля яких учень бачить, скільки нових слів лишилося сьогодні. */
const COUNTED_ACTIONS: ReadonlySet<NextAction['kind']> = new Set([
  'new_block',
  'learn',
  'resume_block',
  'test',
]);

/**
 * Скільки слів справді лишилося: денна ціль 10 не означає, що в (короткому) списку ще є 10 слів. Лише для підписів —
 * рішення scheduler'а від цих чисел не залежить.
 */
async function wordsLeft(
  deps: LearningDeps,
  ctx: OwnedContextRow,
  s: Omit<Situation, 'ctx'>,
): Promise<Record<string, number>> {
  if (!COUNTED_ACTIONS.has(s.action.kind)) return {};
  const q =
    s.queue ??
    (await queueSelection(deps, ctx, s.states, s.openTests, SCHEDULER_V1.config.blockSize));
  const learning = new Set(
    s.states.filter((w) => w.current_state === 'learning').map((w) => w.learning_item_id),
  );
  return {
    new_words_left: q.selection.eligible,
    carried_words: q.carried.length,
    ...(s.activeBlock
      ? {
          block_words_left: s.activeBlock.items.filter((i) => learning.has(i.learning_item_id))
            .length,
        }
      : {}),
  };
}

async function owned(
  deps: LearningDeps,
  authSubject: string,
  contextId: string,
): Promise<{ ok: true; ctx: OwnedContextRow } | Fail<'RESOURCE_NOT_FOUND'>> {
  // Чужий або відсутній контекст — однаково 404: відповідь не розкриває існування (ТЗ §5, Arch §11.2).
  if (!/^[0-9a-f-]{36}$/i.test(contextId)) return { ok: false, code: 'RESOURCE_NOT_FOUND' };
  const ctx = await readOwnedContext(deps.sql, authSubject, contextId);
  return ctx ? { ok: true, ctx } : { ok: false, code: 'RESOURCE_NOT_FOUND' };
}

// ---------------------------------------------------------------- progress
export async function getContextProgress(
  deps: LearningDeps,
  input: { authSubject: string; contextId: string },
): Promise<{ ok: true; body: ProgressView } | Fail<'RESOURCE_NOT_FOUND'>> {
  const o = await owned(deps, input.authSubject, input.contextId);
  if (!o.ok) return o;
  const [states, newToday] = await Promise.all([
    readWordStates(deps.sql, o.ctx.context_id),
    countNewItemsToday(
      deps.sql,
      o.ctx.context_id,
      o.ctx.profile_timezone,
      new Date(deps.now()).toISOString(),
    ),
  ]);
  const counts = Object.fromEntries(WORD_STATES.map((s) => [s, 0])) as Record<WordState, number>;
  const leaves = { green: 0, yellow: 0, pending: 0 };
  for (const s of states) {
    const st = s.current_state as WordState;
    counts[st] += 1;
    const leaf = leafOf(st);
    if (leaf !== 'none') leaves[leaf] += 1;
    // D-45 (власник 27.11): листок — лише після перевірки. `pending` — лише лічильник «чекають перевірки»,
    // на дереві він не малюється.
    if (st === 'ready_for_test' || st === 'ready_for_retest') leaves.pending += 1;
  }
  return {
    ok: true,
    body: {
      context_id: o.ctx.context_id,
      state_version: Number(o.ctx.state_version),
      opened_stage: Number(o.ctx.opened_stage),
      learning_day: newToday.learning_day,
      daily_target: dailyTargetOf(o.ctx),
      new_items_today: newToday.n,
      word_counts: counts,
      leaves,
    },
  };
}

// ---------------------------------------------------------------- next activity
function payloadOf(a: NextAction): Record<string, unknown> {
  return Object.fromEntries(Object.entries(a).filter(([k]) => k !== 'kind'));
}

export async function getNextActivity(
  deps: LearningDeps,
  input: { authSubject: string; contextId: string },
): Promise<{ ok: true; body: NextActivitySnapshot } | Fail<'RESOURCE_NOT_FOUND'>> {
  const o = await owned(deps, input.authSubject, input.contextId);
  if (!o.ok) return o;
  // ТЗ §10, EC-ASMT-001 (ADR-0010): без завершеного вхідного контролю словниковий прогрес закритий.
  if (o.ctx.status === 'active' && (await assessmentRequired(deps.sql, o.ctx))) {
    return {
      ok: true,
      body: {
        activity_type: 'assessment',
        context_id: o.ctx.context_id,
        state_version: Number(o.ctx.state_version),
        algorithm_version: SCHEDULER_V2.algorithmVersion,
        payload: {},
        active_block: null,
      },
    };
  }
  const s = await situation(deps, o.ctx);
  const left = await wordsLeft(deps, o.ctx, s);
  return {
    ok: true,
    body: {
      activity_type: s.action.kind,
      context_id: o.ctx.context_id,
      state_version: Number(o.ctx.state_version),
      algorithm_version: SCHEDULER_V2.algorithmVersion,
      payload: {
        ...payloadOf(s.action),
        ...left,
        // D-41: перевірка бере всі слова, що чекають (≤ 20), найдавніші першими; повний план — check-plan.
        ...(s.action.kind === 'test' ? { ready_item_ids: readyIds(s.states) } : {}),
      },
      active_block: s.activeBlock ? await toBlock(deps.sql, s.activeBlock) : null,
    },
  };
}

/** Слова, що чекають перевірки (READY_FOR_TEST), найдавніші першими, ≤ розміру перевірки (D-41). */
function readyIds(states: readonly WordStateRow[]): string[] {
  return states
    .filter((w) => w.current_state === 'ready_for_test')
    .sort(
      (a, b) =>
        (ms(a.queue_entered_at) ?? 0) - (ms(b.queue_entered_at) ?? 0) ||
        (a.learning_item_id < b.learning_item_id ? -1 : 1),
    )
    .slice(0, CHECK_V1.size)
    .map((w) => w.learning_item_id);
}

// ---------------------------------------------------------------- check plan (D-41)
/**
 * `GET /api/v1/contexts/{id}/check-plan` — лише читання (D-41, ADR-0015): які слова перевірити зараз. Нові слова
 * (READY_FOR_TEST) + вивчені до 20; якщо вивчених менше — усі. Seed порядку «інших GREEN» — від версій станів слів:
 * той самий план після оновлення сторінки, інший — після наступної відповіді.
 */
export async function getCheckPlan(
  deps: LearningDeps,
  input: { authSubject: string; contextId: string },
): Promise<{ ok: true; body: CheckPlan } | Fail<'RESOURCE_NOT_FOUND'>> {
  const o = await owned(deps, input.authSubject, input.contextId);
  if (!o.ok) return o;
  const empty: CheckPlan = {
    context_id: o.ctx.context_id,
    plan_version: CHECK_V1.version,
    new_item_ids: [],
    review_item_ids: [],
  };
  if (o.ctx.status !== 'active' || (await assessmentRequired(deps.sql, o.ctx)))
    return { ok: true, body: empty };
  const s = await situation(deps, o.ctx);
  // D-41: перевірка — коли її пропонує scheduler (10 зіграних слів або повторно вивчені), або коли нових слів зараз
  // немає (тоді — слова, що чекають, і повторення). Поки є що грати чи нові 5 слів — рано.
  const blockLearning =
    s.action.kind === 'learn' || s.action.kind === 'new_block' || s.action.kind === 'resume_block';
  const now = deps.now();
  const seed = `${o.ctx.context_id}:${s.states.reduce((n, w) => n + Number(w.state_version ?? 0), 0)}`;
  const plan = planCheck({
    readyItemIds: blockLearning ? [] : readyIds(s.states),
    learned: blockLearning
      ? []
      : s.states
          .filter((w) => ['green', 'suspect', 'yellow'].includes(w.current_state))
          .map((w) => ({
            learningItemId: w.learning_item_id,
            state: w.current_state as WordState,
            dueAt: ms(w.due_at),
            actionable:
              w.current_state === 'green' ||
              (w.current_state === 'suspect' && s.suspectReady.has(w.learning_item_id)) ||
              (w.current_state === 'yellow' && (ms(w.due_at) ?? Infinity) <= now),
          })),
    now,
    seed,
  });
  return {
    ok: true,
    body: {
      ...empty,
      new_item_ids: [...plan.newItemIds],
      review_item_ids: [...plan.reviewItemIds],
    },
  };
}

interface BlockSelection {
  algorithmVersion: string;
  shortfall: 'insufficient_candidates' | null;
  targetStatus: string | null;
  diagnostics: unknown;
  items: { learningItemId: string; contentVersionId: string }[];
  snapshotItems: unknown;
  kind: 'new_items' | 'relearn';
  playedGameIds: string[];
  /** D-52: невгадані слова попередньої десятки, перенесені на початок блоку нових слів. */
  carriedItemIds: string[];
  /** D-41: знайомі слова, що доповнюють короткий блок нових слів до 5 (BLOCK_PADDING_V1). */
  paddingItemIds?: string[];
}
type SelectionResult =
  | { ok: true; selection: BlockSelection }
  | { ok: false; code: 'ITEM_NOT_ELIGIBLE'; details: Record<string, unknown> };

/**
 * Черга нових слів для учня (ТЗ §8.6) і перенесені невгадані (D-52): `fresh` — нові слова наступного блоку.
 * Порожній `fresh` без перенесених — база (класу) для учня вичерпана.
 */
async function queueSelection(
  deps: LearningDeps,
  ctx: OwnedContextRow,
  states: readonly WordStateRow[],
  openTests: readonly string[],
  size: number,
) {
  const [candidates, recent, carried] = await Promise.all([
    readQueueCandidates(deps.sql, Number(ctx.opened_stage), ctx.context_id),
    readRecentNewCategoryCounts(deps.sql, ctx.context_id),
    readRelearnItems(deps.sql, ctx.context_id, CARRY_V1.maxCarry),
  ]);
  const wordStates = new Map(states.map((w) => [w.learning_item_id, w.current_state as WordState]));
  const allCategories = [...new Set(candidates.flatMap((c) => c.category_ids))];
  const selection = selectLearningBlock({
    openedStage: Number(ctx.opened_stage),
    literacyMode: ctx.literacy_mode,
    // Кандидати вже відфільтровано за категоріями класу (readQueueCandidates, ADR-0014); Self — усі категорії (ТЗ §5).
    activeCategoryIds: allCategories,
    targetDifficulty: Number(ctx.placement_difficulty),
    wordStates,
    inProgressItemIds: new Set([...openTests, ...carried.map((c) => c.learning_item_id)]),
    recentNewCategoryCounts: recent,
    blockSize: size,
    candidates: candidates.map((c) => ({
      learningItemId: c.learning_item_id,
      contentVersionId: c.content_version_id,
      itemType: c.item_type as ItemType,
      stageRequired: Number(c.learning_stage_required),
      difficulty: Number(c.difficulty_level),
      frequencyRank: c.frequency_rank == null ? null : Number(c.frequency_rank),
      categoryIds: c.category_ids,
      semanticGroupId: conflictGroupId(c.semantic_group_id, c.semantic_group_code),
      prerequisites: c.prerequisites.map((p) => ({
        learningItemId: p.learning_item_id,
        mandatory: p.mandatory,
      })),
      hasAudio: Boolean(c.has_audio),
      mediaValid: true,
      coreGap: false,
      foundationPool: false,
      lastCandidateAt: null,
      fromClassList: Boolean(c.from_class_list),
    })),
  });
  // Черга ТЗ §20.9 заповнює всі слоти stage-mix; D-52: після перенесених лишається `size − carried` місць —
  // беремо стільки перших слотів черги.
  const fresh = selection.items.slice(0, Math.max(0, size - carried.length));
  return { selection, fresh, carried };
}

/**
 * Нові слова: Controlled Adaptive Queue (ТЗ §8.6). D-52 (ERRATA E-27): спершу — до 3 невгаданих слів попередньої
 * десятки (LEARNING поза відкритим блоком; більше трьох сюди не доходить — scheduler дає блок повторення), решта
 * місць до 5 — нові слова з черги. D-41: ігри будуються рівно на 5 словах блоку — коли нових слів менше (кінець
 * короткого списку класу), блок доповнюється вже знайомими словами (`BLOCK_PADDING_V1`); їхній стан не змінюється,
 * у денну ціль вони не рахуються.
 */
async function newItemsSelection(
  deps: LearningDeps,
  ctx: OwnedContextRow,
  s: Omit<Situation, 'ctx'>,
): Promise<SelectionResult> {
  const size = s.action.kind === 'new_block' ? s.action.size : SCHEDULER_V1.config.blockSize;
  const { selection, fresh, carried } = await queueSelection(
    deps,
    ctx,
    s.states,
    s.openTests,
    size,
  );
  if (fresh.length === 0) {
    // Нових слів у черзі немає, а перенесені є — вчимо їх блоком повторення (доповнення до 5 — вивчені слова).
    if (carried.length > 0) return relearnSelection(deps, ctx.context_id);
    return {
      ok: false,
      code: 'ITEM_NOT_ELIGIBLE',
      details: { reason: 'insufficient_candidates', diagnostics: selection.diagnostics },
    };
  }
  const carriedItems = carried.map((c) => ({
    learningItemId: c.learning_item_id,
    contentVersionId: c.content_version_id,
  }));
  const chosen = [
    ...carriedItems,
    ...fresh.map((i) => ({
      learningItemId: i.learningItemId,
      contentVersionId: i.contentVersionId,
    })),
  ];
  const padding = (
    await readBlockPadding(
      deps.sql,
      ctx.context_id,
      chosen.map((c) => c.learningItemId),
      size - chosen.length,
    )
  ).map((r) => ({ learningItemId: r.learning_item_id, contentVersionId: r.content_version_id }));
  const items = [...chosen, ...padding];
  return {
    ok: true,
    selection: {
      algorithmVersion: selection.algorithmVersion,
      shortfall: items.length < size ? 'insufficient_candidates' : null,
      targetStatus: s.action.kind === 'new_block' ? s.action.targetStatus : null,
      diagnostics: selection.diagnostics as unknown,
      items,
      snapshotItems: [
        ...carriedItems.map((c) => ({ ...c, carried: true })),
        ...fresh,
        ...padding.map((p) => ({ ...p, padding: true })),
      ] as unknown,
      kind: 'new_items' as const,
      playedGameIds: [] as string[],
      carriedItemIds: carriedItems.map((c) => c.learningItemId),
      paddingItemIds: padding.map((p) => p.learningItemId),
    },
  };
}

/**
 * D-41: блок повторення — 5 слів, як будь-який блок (ігри будуються рівно на 5 словах блоку): спершу до 5 слів, не
 * вгаданих у перевірці (більше — наступними блоками повторення), решта — нещодавно вивчені слова для підтримки (їхній
 * стан не змінюється, ігрові покази для них не рахуються). Гра — та, у яку з невгаданими словами ще не грали.
 */
/** Доповнення короткого блоку нових слів знайомими словами (docs/CLASS_WORD_LISTS_PLAN.md B2, PR-2). */
export const BLOCK_PADDING_V1 = 'block-padding-v1-known' as const;

export const RELEARN_V1 = { algorithmVersion: 'relearn-v2-five', size: 5 } as const;
async function relearnSelection(deps: LearningDeps, contextId: string): Promise<SelectionResult> {
  const missed = await readRelearnItems(deps.sql, contextId, RELEARN_V1.size);
  if (missed.length === 0)
    return { ok: false, code: 'ITEM_NOT_ELIGIBLE', details: { reason: 'nothing_to_relearn' } };
  const pad = await readRelearnPadding(
    deps.sql,
    contextId,
    missed.map((r) => r.learning_item_id),
    RELEARN_V1.size - missed.length,
  );
  const items = [...missed, ...pad].map((r) => ({
    learningItemId: r.learning_item_id,
    contentVersionId: r.content_version_id,
  }));
  return {
    ok: true,
    selection: {
      algorithmVersion: RELEARN_V1.algorithmVersion,
      shortfall: items.length < RELEARN_V1.size ? 'insufficient_candidates' : null,
      targetStatus: null,
      diagnostics: { missed: missed.length, padding: pad.length },
      items,
      snapshotItems: items,
      kind: 'relearn',
      carriedItemIds: [],
      playedGameIds: await readPlayedGames(
        deps.sql,
        contextId,
        missed.map((r) => r.learning_item_id),
      ),
    },
  };
}

// ---------------------------------------------------------------- create block
export type CreateLearningBlockResult =
  | { ok: true; status: 201; body: CreateLearningBlockResponse; replayed: boolean }
  | Fail<
      | 'VALIDATION_ERROR'
      | 'RESOURCE_NOT_FOUND'
      | 'STATE_VERSION_CONFLICT'
      | 'STATE_TRANSITION_NOT_ALLOWED'
      | 'ITEM_NOT_ELIGIBLE'
      | 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD'
    >;

/** Детермінований seed порядку показу з id блоку (ТЗ §20.9: випадковість лише з persisted seed). */
function seedOf(id: string): number {
  let h = 0;
  for (const ch of id.replace(/-/g, '')) h = (h * 31 + parseInt(ch, 16)) % 2_147_483_647;
  return h;
}

export async function createLearningBlock(
  deps: LearningDeps,
  input: { authSubject: string; contextId: string; idempotencyKey: string; body: unknown },
): Promise<CreateLearningBlockResult> {
  const parsed = CreateLearningBlockRequest.safeParse(input.body);
  if (!parsed.success) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      details: { fields: parsed.error.issues.map((i) => i.path.join('.')) },
    };
  }
  const nowMs = deps.now();
  const now = new Date(nowMs).toISOString();
  const payload = { context_id: input.contextId, ...parsed.data };
  const hash = await requestHash(CREATE_LEARNING_BLOCK_ROUTE, payload);
  const rec = await readIdempotency(deps.sql, input.authSubject, input.idempotencyKey, now);
  if (rec) {
    if (rec.route_fingerprint !== CREATE_LEARNING_BLOCK_ROUTE || rec.request_hash !== hash)
      return { ok: false, code: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD' };
    return {
      ok: true,
      status: 201,
      body: rec.response_body as CreateLearningBlockResponse,
      replayed: true,
    };
  }

  const o = await owned(deps, input.authSubject, input.contextId);
  if (!o.ok) return o;
  const ctx = o.ctx;
  if (Number(ctx.state_version) !== parsed.data.expected_state_version) {
    return {
      ok: false,
      code: 'STATE_VERSION_CONFLICT',
      details: { current_state_version: Number(ctx.state_version) },
    };
  }
  if (await assessmentRequired(deps.sql, ctx)) {
    return {
      ok: false,
      code: 'STATE_TRANSITION_NOT_ALLOWED',
      details: { next_activity: 'assessment' },
    };
  }
  const s = await situation(deps, ctx);
  // ТЗ §20.8: новий блок — лише коли scheduler дійшов до кроку «new_block». D-41: або блок повторення — коли є
  // слова, не вгадані в перевірці (scheduler `learn` без відкритого блоку).
  const relearn = s.action.kind === 'learn' && !s.activeBlock;
  if (s.action.kind !== 'new_block' && !relearn) {
    return {
      ok: false,
      code: 'STATE_TRANSITION_NOT_ALLOWED',
      details: { next_activity: s.action.kind },
    };
  }
  const chosen = relearn
    ? await relearnSelection(deps, ctx.context_id)
    : await newItemsSelection(deps, ctx, s);
  if (!chosen.ok) return chosen;
  const selection = chosen.selection;
  const blockId = deps.newId();
  const items = selection.items.map((it, idx) => ({
    learningItemId: it.learningItemId,
    contentVersionId: it.contentVersionId,
    position: idx + 1,
  }));
  const snapshot = {
    algorithm_version: selection.algorithmVersion,
    scheduler_version: SCHEDULER_V2.algorithmVersion,
    block_kind: selection.kind,
    target_status: selection.targetStatus,
    shortfall: selection.shortfall,
    diagnostics: selection.diagnostics,
    // D-52: перенесені з попередньої десятки (порожньо, якщо таких немає).
    carry_version: CARRY_V1.version,
    carried_item_ids: selection.carriedItemIds,
    // Кінець короткого списку класу: знайомі слова-доповнення (не нові, у денну ціль не рахуються).
    padding_version: BLOCK_PADDING_V1,
    padding_item_ids: selection.paddingItemIds ?? [],
    items: selection.snapshotItems,
  };
  // Відповідь будується після запису: зміст item — з того самого snapshot версій, що й у БД.
  const pending: Omit<CreateLearningBlockResponse, 'items' | 'state_version' | 'game_distractors'> =
    {
      block_id: blockId,
      context_id: ctx.context_id,
      state: 'active',
      algorithm_version: selection.algorithmVersion,
      created_at: now,
      shortfall: selection.shortfall,
      block_kind: selection.kind,
      played_game_ids: selection.playedGameIds,
    };
  const nextVersion = Number(ctx.state_version) + 1;
  const responseBody = await (async () => {
    // Тексти item для відповіді й idempotency-запису: ті самі опубліковані версії, що й у snapshot.
    const rows = await deps.sql.query<{
      content_version_id: string;
      english_form: string;
      ukrainian_meaning: string;
      gloss_uk: string | null;
      transcription: string | null;
      categories: string[] | string;
      media: ItemMedia | string;
    }>(
      `SELECT v.content_version_id, v.english_form, v.ukrainian_meaning, v.source_metadata->>'gloss_uk' AS gloss_uk,
              v.source_metadata->>'transcription' AS transcription,
              COALESCE((SELECT jsonb_agg(c.slug ORDER BY c.slug) FROM learning_item_categories lc
                         JOIN categories c ON c.category_id = lc.category_id
                        WHERE lc.content_version_id = v.content_version_id), '[]'::jsonb) AS categories,
              ${ITEM_MEDIA_SQL} AS media
         FROM learning_item_versions v WHERE v.content_version_id = ANY($1::uuid[])`,
      [items.map((i) => i.contentVersionId)],
    );
    const text = new Map(rows.map((r) => [r.content_version_id, r]));
    const tokens = await Promise.all(
      items.map((i) => cardInteractionToken(blockId, i.learningItemId)),
    );
    const distractors = await gameDistractors(
      deps.sql,
      blockId,
      items.map((i) => i.contentVersionId),
    );
    return {
      ...pending,
      state_version: nextVersion,
      game_distractors: distractors,
      items: items.map((i, idx) => {
        const t = text.get(i.contentVersionId);
        return {
          card_interaction_token: tokens[idx]!,
          learning_item_id: i.learningItemId,
          content_version_id: i.contentVersionId,
          position: i.position,
          english_form: t?.english_form ?? '',
          ukrainian_meaning: t?.ukrainian_meaning ?? '',
          gloss_uk: t?.gloss_uk ?? null,
          transcription: t?.transcription ?? null,
          categories:
            typeof t?.categories === 'string'
              ? (JSON.parse(t.categories) as string[])
              : (t?.categories ?? []),
          media:
            typeof t?.media === 'string'
              ? (JSON.parse(t.media) as ItemMedia)
              : (t?.media ?? NO_MEDIA),
        };
      }),
    } satisfies CreateLearningBlockResponse;
  })();

  const written = await insertLearningBlock(deps.sql, {
    blockId,
    // D-41: попередній блок зіграно — закрити його тим самим оператором.
    completeBlockId: s.checkedBlock?.block_id ?? null,
    blockType: selection.kind,
    contextId: ctx.context_id,
    studentId: ctx.student_id,
    expectedStateVersion: parsed.data.expected_state_version,
    now,
    algorithmVersion: selection.algorithmVersion,
    selectionSnapshot: snapshot,
    presentationSeed: seedOf(blockId),
    items,
    blockEventId: deps.newId(),
    itemEventIds: items.map(() => deps.newId()),
    idempotency: {
      actorSubject: input.authSubject,
      key: input.idempotencyKey,
      routeFingerprint: CREATE_LEARNING_BLOCK_ROUTE,
      requestHash: hash,
      expiresAt: new Date(nowMs + IDEMPOTENCY_RETENTION_DAYS * 86_400_000).toISOString(),
      responseBody,
    },
  });
  if (!written) {
    // Паралельна команда встигла першою: версія змінилась або блок уже створено.
    const fresh = await readOwnedContext(deps.sql, input.authSubject, input.contextId);
    return {
      ok: false,
      code: 'STATE_VERSION_CONFLICT',
      details: { current_state_version: Number(fresh?.state_version ?? ctx.state_version) },
    };
  }
  return {
    ok: true,
    status: 201,
    body: { ...responseBody, state_version: written.stateVersion },
    replayed: false,
  };
}

// ---------------------------------------------------------------- game input (чернетка, CONFLICTS N-26)

/** GAME-03 §3, §13: сервер генерує пастки тим самим ruleset і відкидає справжні англійські слова. */
function laneRunnerTypos(i: Omit<GameInputItem, 'lane_runner_typos'>): string[] {
  const c = typoCandidates(
    {
      learning_item_id: i.learning_item_id,
      sense_id: i.sense_id ?? i.learning_item_id,
      english_display_form: i.english_form,
      ukrainian_display_form: i.ukrainian_meaning,
      accepted_forms: i.accepted_answers,
      pictogram_id: null,
      audio_asset_id: null,
    },
    isEnglishWord,
  );
  return [...c.oneLetter, ...c.twoLetter];
}
/** ADR-0009 §5: стартові межі пакета; змінюються версіонованою конфігурацією. */
/** `fillTo`: Catch і Pop Rush беруть 8 + 12 неправильних варіантів (`catchContent`), більше добирати не треба (E-35). */
export const GAME_INPUT_LIMITS = { known: 30, extra: 40, fillTo: 20 } as const;

function acceptedOf(raw: unknown): GameInputItem['accepted_answers'] {
  const list = typeof raw === 'string' ? (JSON.parse(raw) as unknown) : raw;
  if (!Array.isArray(list)) return [];
  return list.flatMap((a: unknown) => {
    const r = a as { lang?: unknown; value?: unknown };
    return (r.lang === 'en' || r.lang === 'uk') && typeof r.value === 'string' && r.value
      ? [{ lang: r.lang, value: r.value }]
      : [];
  });
}

/**
 * `GET /api/v1/contexts/{id}/game-input` — лише читання; власність контексту як у progress (Arch §11.2).
 * Не змінює стан і не рахує покази: факти з ігор надходять окремо (ADR-0009 §1, recordExposure).
 */
export async function getGameInput(
  deps: LearningDeps,
  input: { authSubject: string; contextId: string },
): Promise<{ ok: true; body: GameInputPackage } | Fail<'RESOURCE_NOT_FOUND'>> {
  const o = await owned(deps, input.authSubject, input.contextId);
  if (!o.ok) return o;
  const block = await readActiveBlock(deps.sql, o.ctx.context_id);
  const rows = await readGameInput(deps.sql, {
    contextId: o.ctx.context_id,
    blockId: block?.block_id ?? null,
    openedStage: Number(o.ctx.opened_stage),
    knownLimit: GAME_INPUT_LIMITS.known,
    extraLimit: GAME_INPUT_LIMITS.extra,
    fillTo: GAME_INPUT_LIMITS.fillTo,
    timezone: o.ctx.profile_timezone,
    now: new Date(deps.now()).toISOString(),
  });
  const body: GameInputPackage = {
    input_version: 'game-input-v1-draft',
    typo_ruleset_version: TYPO_RULESET_VERSION,
    context_id: o.ctx.context_id,
    block_id: block?.block_id ?? null,
    block_items: [],
    new_today_items: [],
    known_items: [],
    extra_items: [],
    filler_items: [],
  };
  for (const r of rows) {
    const base = {
      learning_item_id: r.learning_item_id,
      sense_id: r.sense_id,
      content_version_id: r.content_version_id,
      english_form: r.english_form,
      ukrainian_meaning: r.ukrainian_meaning,
      accepted_answers: acceptedOf(r.accepted_answers),
      media: mediaOf(r.media),
    };
    const item: GameInputItem = { ...base, lane_runner_typos: laneRunnerTypos(base) };
    body[`${r.bucket}_items`].push(item);
  }
  return { ok: true, body };
}

// ---------------------------------------------------------------- arcade input (D-43, чернетка)
/** Скільки слів кожної групи віддає arcade-input за запуск (N-44): цілі й пули п'яти ігор + дистрактори. */
export const ARCADE_INPUT_LIMITS = { known: 30, learning: 20, new: 40 } as const;

/**
 * `GET /api/v1/contexts/{id}/arcade-input?seed=…` — лише читання (D-43: розділ «Ігри» — окрема історія, рекорди,
 * усі слова бази; спершу відомі, потім нові). Нічого не пише: розділ не змінює стани слів (N-44 п. 2). Вхідний
 * контроль не вимагається — ігри відкриті незалежно від кількості вивчених слів (D-43).
 */
export async function getArcadeInput(
  deps: LearningDeps,
  input: {
    authSubject: string;
    contextId: string;
    seed: string | undefined;
    page?: string | undefined;
  },
): Promise<
  { ok: true; body: ArcadeInputPackage } | Fail<'RESOURCE_NOT_FOUND' | 'VALIDATION_ERROR'>
> {
  const seed = ArcadeSeed.safeParse(input.seed);
  if (!seed.success) return { ok: false, code: 'VALIDATION_ERROR', details: { field: 'seed' } };
  const page = ArcadePage.safeParse(input.page ?? '0');
  if (!page.success) return { ok: false, code: 'VALIDATION_ERROR', details: { field: 'page' } };
  const o = await owned(deps, input.authSubject, input.contextId);
  if (!o.ok) return o;
  const rows = await readArcadeInput(deps.sql, {
    contextId: o.ctx.context_id,
    seed: seed.data,
    knownLimit: ARCADE_INPUT_LIMITS.known,
    learningLimit: ARCADE_INPUT_LIMITS.learning,
    newLimit: ARCADE_INPUT_LIMITS.new,
    page: page.data,
  });
  const items: ArcadeInputItem[] = rows.map((r) => {
    const base = {
      learning_item_id: r.learning_item_id,
      sense_id: r.sense_id,
      content_version_id: r.content_version_id,
      english_form: r.english_form,
      ukrainian_meaning: r.ukrainian_meaning,
      accepted_answers: acceptedOf(r.accepted_answers),
      media: mediaOf(r.media),
    };
    return { ...base, lane_runner_typos: laneRunnerTypos(base), familiarity: r.familiarity };
  });
  return {
    ok: true,
    body: {
      input_version: 'arcade-input-v1-draft',
      typo_ruleset_version: TYPO_RULESET_VERSION,
      context_id: o.ctx.context_id,
      seed: seed.data,
      items,
    },
  };
}
