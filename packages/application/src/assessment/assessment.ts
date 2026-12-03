/**
 * Вхідний контроль — Arch v1.4 F.1 (startAssessment / answerAssessment / abortAssessment), ТЗ v1.2 §10, §9.11,
 * алгоритм D-02 (прототип v4) у домені (`@ew/domain` assessment), параметри й тлумачення — ADR-0010.
 *
 * Кожна команда: idempotency (ТЗ §20.15) → читання → доменне рішення → ОДИН атомарний запис (ADR-0003).
 * Завершена сесія комітить атомарно: правильні item → GREEN + MemoryState (consolidation наступного learning day),
 * placement_difficulty у контексті, ASSESSMENT_COMPLETED (ТЗ §10.2 п. 7–9, §10.3). Незавершена нічого не змінює
 * в StudentWordState і дереві; тимчасові відповіді видаляються при abort/expire.
 */
import {
  AbortAssessmentRequest,
  AnswerAssessmentRequest,
  type AssessmentQuestion,
  type AssessmentResultView,
  type AssessmentSession,
  type AssessmentStep,
  StartAssessmentRequest,
} from '@ew/contracts/assessment';
import type { ItemMedia } from '@ew/contracts/learning';
import {
  type AssessmentPoolRow,
  commitAssessmentAnswer,
  endAssessmentSession,
  insertAssessmentSession,
  readAssessmentCompleted,
  readAssessmentContext,
  countAssessmentPool,
  readAssessmentPool,
  readAssessmentSession,
} from '@ew/db/commands/assessment';
import { readIdempotency } from '@ew/db/commands/practice-answer';
import { pgError, type SqlClient } from '@ew/db/sql';
import {
  ASSESSMENT_DIFFICULTY_V1,
  ASSESSMENT_V4_2,
  type AssessmentPoolItem,
  type AssessmentState,
  answerAssessment as domainAnswer,
  assessmentColumns,
  assessmentDifficulty,
  assessmentResult,
  assessmentTextKey,
  FSRS6_BASELINE,
  initMemoryState,
  startAssessment as domainStart,
} from '@ew/domain';
import { IDEMPOTENCY_RETENTION_DAYS, requestHash } from '../idempotency';

export const START_ASSESSMENT_ROUTE = 'POST /api/v1/contexts/{id}/assessment-sessions';
export const ANSWER_ASSESSMENT_ROUTE = 'POST /api/v1/assessment-sessions/{id}/answers';
export const ABORT_ASSESSMENT_ROUTE = 'POST /api/v1/assessment-sessions/{id}/abort';

/** Мінімум item, щоб скласти питання з 4 варіантами (ТЗ §9.6: EX-01/EX-02 — 4 варіанти). */
export const ASSESSMENT_MIN_POOL = 4;

export interface AssessmentDeps {
  readonly sql: SqlClient;
  readonly now: () => number;
  readonly newId: () => string;
}

type Fail<C extends string> = { ok: false; code: C; details?: Record<string, unknown> };

/** Item пулу в snapshot: усе, що треба для показу питань без повторного читання контенту (snapshot незмінний). */
interface SnapItem {
  readonly id: string;
  readonly cv: string;
  readonly en: string;
  readonly ua: string;
  readonly d: number;
  readonly g: string | null;
  readonly pos: string | null;
  readonly media: ItemMedia;
}

/** `assessment_sessions.snapshot` (Arch App E: jsonb). */
interface Snapshot {
  readonly algorithm_version: string;
  readonly difficulty_version: string;
  readonly question_token: string | null;
  readonly state: AssessmentState;
  readonly pool: readonly SnapItem[];
}

const idemExpiry = (nowMs: number) =>
  new Date(nowMs + IDEMPOTENCY_RETENTION_DAYS * 24 * 3600 * 1000).toISOString();
const ms = (v: string | Date) => new Date(v).getTime();
const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

function toPool(snap: readonly SnapItem[]): AssessmentPoolItem[] {
  return snap.map((x) => ({
    learningItemId: x.id,
    difficulty: x.d,
    semanticGroup: x.g,
    pos: x.pos,
    // v4.2: дистрактор не повторює переклад чи англійську форму правильної відповіді.
    englishKey: assessmentTextKey(x.en),
    ukrainianKey: assessmentTextKey(x.ua),
  }));
}

function snapItem(r: AssessmentPoolRow): SnapItem {
  return {
    id: r.learning_item_id,
    cv: r.content_version_id,
    en: r.english_form,
    ua: r.ukrainian_meaning,
    d: assessmentDifficulty(Number(r.difficulty_level), r.cefr_level),
    g: r.semantic_group,
    pos: r.part_of_speech,
    media: {
      image_url: r.media?.image_url ?? null,
      audio_en_url: r.media?.audio_en_url ?? null,
      audio_uk_url: r.media?.audio_uk_url ?? null,
    },
  };
}

/** Детермінований seed сесії (ТЗ §20.9: випадковість лише з persisted seed). */
function newSeed(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}

function questionView(snap: Snapshot): AssessmentQuestion | null {
  const q = snap.state.current;
  if (!q || !snap.question_token) return null;
  const by = new Map(snap.pool.map((x) => [x.id, x]));
  const item = by.get(q.learningItemId)!;
  const options = q.optionIds.map((id) => {
    const o = by.get(id)!;
    return q.exerciseType === 'EX-01'
      ? { option_id: id, text: o.en, image_url: null }
      : q.exerciseType === 'EX-02'
        ? { option_id: id, text: o.ua, image_url: null }
        : { option_id: id, text: null, image_url: o.media.image_url };
  });
  return {
    question_token: snap.question_token,
    index: q.index,
    exercise_type: q.exerciseType,
    prompt_text: q.exerciseType === 'EX-01' ? item.ua : q.exerciseType === 'EX-02' ? item.en : null,
    prompt_audio_url:
      q.exerciseType === 'EX-01' ? item.media.audio_uk_url : item.media.audio_en_url,
    options,
  };
}

function resultView(snap: Snapshot): AssessmentResultView | null {
  if (!snap.state.stop) return null;
  const r = assessmentResult(snap.state);
  const by = new Map(snap.pool.map((x) => [x.id, x]));
  return {
    placement_difficulty: r.placementDifficulty,
    green_count: r.committedItemIds.length,
    green_items: r.committedItemIds.map((id) => {
      const x = by.get(id)!;
      return { learning_item_id: id, english_form: x.en, ukrainian_meaning: x.ua, media: x.media };
    }),
  };
}

function sessionView(
  id: string,
  contextId: string,
  state: AssessmentSession['state'],
  stateVersion: number,
  snap: Snapshot,
): AssessmentSession {
  return {
    assessment_session_id: id,
    context_id: contextId,
    state,
    state_version: stateVersion,
    algorithm_version: snap.algorithm_version,
    question: state === 'active' ? questionView(snap) : null,
    result: state === 'completed' ? resultView(snap) : null,
  };
}

function parseSnap(v: unknown): Snapshot {
  return (typeof v === 'string' ? JSON.parse(v) : v) as Snapshot;
}

async function replayOf<T>(
  deps: AssessmentDeps,
  subject: string,
  key: string,
  route: string,
  hash: string,
  now: string,
): Promise<
  | { ok: true; body: T; status: number }
  | Fail<'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD'>
  | null
> {
  const rec = await readIdempotency(deps.sql, subject, key, now);
  if (!rec) return null;
  if (rec.route_fingerprint !== route || rec.request_hash !== hash)
    return { ok: false, code: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD' };
  return { ok: true, body: rec.response_body as T, status: Number(rec.response_status) };
}

const validation = (issues: readonly { path: readonly PropertyKey[] }[]) => ({
  ok: false as const,
  code: 'VALIDATION_ERROR' as const,
  details: { fields: issues.map((i) => i.path.map(String).join('.')) },
});

// ---------------------------------------------------------------- gate (EC-ASMT-001)
/**
 * Чи має контекст спершу пройти вхідний контроль: немає завершеної сесії і є достатній пул.
 * Без пулу (напр. `assessment_eligible` ще не виставлено) контроль не блокує навчання — інакше учень застряг би.
 */
export async function assessmentRequired(
  sql: SqlClient,
  ctx: { context_id: string; opened_stage: number | string; literacy_mode: string },
): Promise<boolean> {
  if (await readAssessmentCompleted(sql, ctx.context_id)) return false;
  const n = await countAssessmentPool(
    sql,
    ctx.context_id,
    Number(ctx.opened_stage),
    ctx.literacy_mode as 'pre_reader',
  );
  return n >= ASSESSMENT_MIN_POOL;
}

// ---------------------------------------------------------------- start
export type StartAssessmentResult =
  | { ok: true; status: 201; body: AssessmentSession; replayed: boolean }
  | Fail<
      | 'VALIDATION_ERROR'
      | 'RESOURCE_NOT_FOUND'
      | 'ACTIVE_ASSESSMENT_EXISTS'
      | 'STATE_TRANSITION_NOT_ALLOWED'
      | 'CONTENT_NOT_TESTABLE'
      | 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD'
    >;

export async function startAssessment(
  deps: AssessmentDeps,
  input: { authSubject: string; contextId: string; idempotencyKey: string; body: unknown },
): Promise<StartAssessmentResult> {
  const parsed = StartAssessmentRequest.safeParse(input.body ?? {});
  if (!parsed.success) return validation(parsed.error.issues);
  const nowMs = deps.now();
  const now = new Date(nowMs).toISOString();
  const hash = await requestHash(START_ASSESSMENT_ROUTE, { context_id: input.contextId });
  const prior = await replayOf<AssessmentSession>(
    deps,
    input.authSubject,
    input.idempotencyKey,
    START_ASSESSMENT_ROUTE,
    hash,
    now,
  );
  if (prior) return prior.ok ? { ok: true, status: 201, body: prior.body, replayed: true } : prior;

  if (!isUuid(input.contextId)) return { ok: false, code: 'RESOURCE_NOT_FOUND' };
  const ctx = await readAssessmentContext(deps.sql, input.authSubject, input.contextId, now);
  if (!ctx) return { ok: false, code: 'RESOURCE_NOT_FOUND' };
  if (ctx.status !== 'active')
    return {
      ok: false,
      code: 'STATE_TRANSITION_NOT_ALLOWED',
      details: { reason: 'context_not_active' },
    };
  // ТЗ §10.1: контроль проходиться один раз для контексту.
  if (ctx.completed)
    return {
      ok: false,
      code: 'STATE_TRANSITION_NOT_ALLOWED',
      details: { reason: 'already_completed' },
    };
  let expireId: string | null = null;
  if (ctx.active_session_id) {
    // ТЗ §10.3 / Arch: без heartbeat 10 хв → expired; інакше друга вкладка заблокована (EC-ASMT-010).
    const stale = nowMs - ms(ctx.active_heartbeat_at!) > ASSESSMENT_V4_2.heartbeatTimeoutMs;
    if (!stale) return { ok: false, code: 'ACTIVE_ASSESSMENT_EXISTS' };
    expireId = ctx.active_session_id;
  }
  const seed = newSeed();
  // ADR-0010 §4 (v4.2): детермінована вибірка пулу від seed сесії — до poolPerLevel слів кожного рівня.
  const rows = await readAssessmentPool(
    deps.sql,
    ctx.context_id,
    Number(ctx.opened_stage),
    ctx.literacy_mode,
    { seed, perLevel: ASSESSMENT_V4_2.poolPerLevel },
  );
  if (rows.length < ASSESSMENT_MIN_POOL) return { ok: false, code: 'CONTENT_NOT_TESTABLE' };
  const pool = rows.map(snapItem);
  const state = domainStart(
    {
      seed,
      literacyMode: ctx.literacy_mode,
      birthYear: ctx.birth_year == null ? null : Number(ctx.birth_year),
      currentYear: Number(ctx.current_year),
    },
    toPool(pool),
  );
  const sessionId = deps.newId();
  const snap: Snapshot = {
    algorithm_version: ASSESSMENT_V4_2.algorithmVersion,
    difficulty_version: ASSESSMENT_DIFFICULTY_V1.version,
    question_token: state.current ? deps.newId() : null,
    state,
    pool,
  };
  const body = sessionView(sessionId, ctx.context_id, 'active', 1, snap);
  try {
    await insertAssessmentSession(deps.sql, {
      sessionId,
      contextId: ctx.context_id,
      studentId: ctx.student_id,
      literacyMode: ctx.literacy_mode,
      currentDifficulty: assessmentColumns(state).currentDifficulty,
      snapshot: snap,
      now,
      expireSessionId: expireId,
      eventId: deps.newId(),
      // Arch App G: ASSESSMENT_STARTED {assessment_session_id, context_id, snapshot} — snapshot без текстів контенту.
      eventPayload: {
        assessment_session_id: sessionId,
        context_id: ctx.context_id,
        snapshot: {
          algorithm_version: snap.algorithm_version,
          difficulty_version: snap.difficulty_version,
          literacy_mode: ctx.literacy_mode,
          seed: state.seed,
          age_prior: state.agePrior,
          pool: pool.map((x) => ({
            learning_item_id: x.id,
            content_version_id: x.cv,
            difficulty: x.d,
          })),
        },
      },
      idempotency: {
        actorSubject: input.authSubject,
        key: input.idempotencyKey,
        routeFingerprint: START_ASSESSMENT_ROUTE,
        requestHash: hash,
        responseStatus: 201,
        responseBody: body,
        expiresAt: idemExpiry(nowMs),
      },
    });
  } catch (e) {
    const pg = pgError(e);
    if (pg.code === '23505' && pg.constraint === 'uq_context_active_assessment')
      return { ok: false, code: 'ACTIVE_ASSESSMENT_EXISTS' };
    // Ланцюжок обірвався: чинна idempotency або паралельний expire — стан перечитає наступний запит.
    if (pg.code === '22012' || pg.code === '23505')
      return { ok: false, code: 'ACTIVE_ASSESSMENT_EXISTS' };
    throw e;
  }
  return { ok: true, status: 201, body, replayed: false };
}

// ---------------------------------------------------------------- answer
export type AnswerAssessmentResult =
  | { ok: true; status: 200; body: AssessmentStep; replayed: boolean }
  | Fail<
      | 'VALIDATION_ERROR'
      | 'RESOURCE_NOT_FOUND'
      | 'ACTIVITY_EXPIRED'
      | 'COMMAND_STALE_OR_EXPIRED'
      | 'STATE_VERSION_CONFLICT'
      | 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD'
    >;

export async function answerAssessment(
  deps: AssessmentDeps,
  input: { authSubject: string; sessionId: string; idempotencyKey: string; body: unknown },
): Promise<AnswerAssessmentResult> {
  const parsed = AnswerAssessmentRequest.safeParse(input.body);
  if (!parsed.success) return validation(parsed.error.issues);
  const b = parsed.data;
  const nowMs = deps.now();
  const now = new Date(nowMs).toISOString();
  const hash = await requestHash(ANSWER_ASSESSMENT_ROUTE, { session: input.sessionId, ...b });
  const prior = await replayOf<AssessmentStep>(
    deps,
    input.authSubject,
    input.idempotencyKey,
    ANSWER_ASSESSMENT_ROUTE,
    hash,
    now,
  );
  if (prior) return prior.ok ? { ok: true, status: 200, body: prior.body, replayed: true } : prior;

  if (!isUuid(input.sessionId)) return { ok: false, code: 'RESOURCE_NOT_FOUND' };
  const s = await readAssessmentSession(deps.sql, input.authSubject, input.sessionId, now);
  if (!s) return { ok: false, code: 'RESOURCE_NOT_FOUND' };
  if (s.state !== 'active')
    return { ok: false, code: 'ACTIVITY_EXPIRED', details: { state: s.state } };
  if (nowMs - ms(s.heartbeat_at) > ASSESSMENT_V4_2.heartbeatTimeoutMs) {
    await endAssessmentSession(deps.sql, {
      sessionId: s.assessment_session_id,
      contextId: s.context_id,
      studentId: s.student_id,
      expectedStateVersion: null,
      state: 'expired',
      now,
      eventId: deps.newId(),
      eventPayload: { assessment_session_id: s.assessment_session_id, reason: 'heartbeat_timeout' },
      idempotency: null,
    });
    return { ok: false, code: 'ACTIVITY_EXPIRED', details: { state: 'expired' } };
  }
  const version = Number(s.state_version);
  if (version !== b.expected_state_version)
    return {
      ok: false,
      code: 'STATE_VERSION_CONFLICT',
      details: { current_state_version: version },
    };
  const snap = parseSnap(s.snapshot);
  if (snap.question_token !== b.question_token)
    return { ok: false, code: 'COMMAND_STALE_OR_EXPIRED' };
  const q = snap.state.current!;
  const r = domainAnswer(
    snap.state,
    toPool(snap.pool),
    b.timeout ? { kind: 'timeout' } : { kind: 'select', learningItemId: b.selected_option_id! },
  );
  if (!r.ok)
    return { ok: false, code: 'VALIDATION_ERROR', details: { fields: ['selected_option_id'] } };

  const next: Snapshot = {
    ...snap,
    state: r.state,
    question_token: r.state.current ? deps.newId() : null,
  };
  const finished = r.state.stop !== null;
  const nextVersion = version + 1;
  const body: AssessmentStep = {
    ...sessionView(
      s.assessment_session_id,
      s.context_id,
      finished ? 'completed' : 'active',
      nextVersion,
      next,
    ),
    answer: { correct: r.correct },
  };
  const by = new Map(snap.pool.map((x) => [x.id, x]));
  let completion = null;
  if (finished) {
    const res = assessmentResult(r.state);
    const dueAt = ms(s.next_learning_day_at);
    completion = {
      placementDifficulty: res.placementDifficulty,
      // ТЗ §9.11, TV-14: pre_reader → mastery_scope = oral.
      masteryScope:
        r.state.literacyMode === 'pre_reader' ? ('oral' as const) : ('written' as const),
      items: res.committedItemIds.map((id) => {
        // ТЗ §10.2 п. 9: FSRS Good, due_at примусово = наступний learning day.
        const m = initMemoryState(nowMs, dueAt, FSRS6_BASELINE);
        return {
          learningItemId: id,
          fsrsState: { ...m.fsrs, source: 'assessment' },
          difficulty: m.fsrs.difficulty,
          stability: m.fsrs.stability,
          dueAt: new Date(m.dueAt).toISOString(),
          schedulerVersion: m.schedulerVersion,
          parameterSetVersion: m.parameterSetVersion,
        };
      }),
      eventId: deps.newId(),
      eventPayload: {
        assessment_session_id: s.assessment_session_id,
        placement_difficulty: res.placementDifficulty,
        mastered_item_ids: res.committedItemIds,
        algorithm_version: snap.algorithm_version,
        stop_reason: r.state.stop,
        shown_count: r.state.shown,
      },
      outboxJobId: deps.newId(),
    };
  }
  try {
    const { applied } = await commitAssessmentAnswer(deps.sql, {
      sessionId: s.assessment_session_id,
      contextId: s.context_id,
      studentId: s.student_id,
      expectedStateVersion: version,
      questionToken: b.question_token,
      now,
      answer: {
        answerId: deps.newId(),
        learningItemId: q.learningItemId,
        contentVersionId: by.get(q.learningItemId)!.cv,
        exerciseType: q.exerciseType,
        rawAnswer: { selected_option_id: b.selected_option_id, timeout: b.timeout },
        correct: r.correct,
        timeout: b.timeout,
        responseTimeMs: b.response_time_ms,
      },
      columns: assessmentColumns(r.state),
      snapshot: next,
      completion,
      idempotency: {
        actorSubject: input.authSubject,
        key: input.idempotencyKey,
        routeFingerprint: ANSWER_ASSESSMENT_ROUTE,
        requestHash: hash,
        responseStatus: 200,
        responseBody: body,
        expiresAt: idemExpiry(nowMs),
      },
    });
    if (!applied) return { ok: false, code: 'STATE_VERSION_CONFLICT' };
  } catch (e) {
    const pg = pgError(e);
    if (pg.code === '23505' || pg.code === '22012')
      return { ok: false, code: 'COMMAND_STALE_OR_EXPIRED' };
    throw e;
  }
  return { ok: true, status: 200, body, replayed: false };
}

// ---------------------------------------------------------------- abort
export type AbortAssessmentResult =
  | { ok: true; status: 200; body: AssessmentSession; replayed: boolean }
  | Fail<
      | 'VALIDATION_ERROR'
      | 'RESOURCE_NOT_FOUND'
      | 'STATE_VERSION_CONFLICT'
      | 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD'
    >;

/** ТЗ §10.3, EC-ASMT-008/009: вихід / оновлення сторінки — спроба відкидається повністю. */
export async function abortAssessment(
  deps: AssessmentDeps,
  input: { authSubject: string; sessionId: string; idempotencyKey: string; body: unknown },
): Promise<AbortAssessmentResult> {
  const parsed = AbortAssessmentRequest.safeParse(input.body);
  if (!parsed.success) return validation(parsed.error.issues);
  const b = parsed.data;
  const nowMs = deps.now();
  const now = new Date(nowMs).toISOString();
  const hash = await requestHash(ABORT_ASSESSMENT_ROUTE, { session: input.sessionId, ...b });
  const prior = await replayOf<AssessmentSession>(
    deps,
    input.authSubject,
    input.idempotencyKey,
    ABORT_ASSESSMENT_ROUTE,
    hash,
    now,
  );
  if (prior) return prior.ok ? { ok: true, status: 200, body: prior.body, replayed: true } : prior;
  if (!isUuid(input.sessionId)) return { ok: false, code: 'RESOURCE_NOT_FOUND' };
  const s = await readAssessmentSession(deps.sql, input.authSubject, input.sessionId, now);
  if (!s) return { ok: false, code: 'RESOURCE_NOT_FOUND' };
  const snap = parseSnap(s.snapshot);
  const version = Number(s.state_version);
  // Уже завершена/перервана сесія: повертаємо її стан без змін (повторне закриття вкладки нешкідливе).
  if (s.state !== 'active')
    return {
      ok: true,
      status: 200,
      body: sessionView(s.assessment_session_id, s.context_id, s.state, version, snap),
      replayed: false,
    };
  if (version !== b.expected_state_version)
    return {
      ok: false,
      code: 'STATE_VERSION_CONFLICT',
      details: { current_state_version: version },
    };
  const body = sessionView(s.assessment_session_id, s.context_id, 'aborted', version + 1, snap);
  const { applied } = await endAssessmentSession(deps.sql, {
    sessionId: s.assessment_session_id,
    contextId: s.context_id,
    studentId: s.student_id,
    expectedStateVersion: version,
    state: 'aborted',
    now,
    eventId: deps.newId(),
    // Arch App G: ASSESSMENT_ABORTED {assessment_session_id, reason} — без списку відповідей.
    eventPayload: { assessment_session_id: s.assessment_session_id, reason: b.reason },
    idempotency: {
      actorSubject: input.authSubject,
      key: input.idempotencyKey,
      routeFingerprint: ABORT_ASSESSMENT_ROUTE,
      requestHash: hash,
      responseStatus: 200,
      responseBody: body,
      expiresAt: idemExpiry(nowMs),
    },
  });
  if (!applied) return { ok: false, code: 'STATE_VERSION_CONFLICT' };
  return { ok: true, status: 200, body, replayed: false };
}
