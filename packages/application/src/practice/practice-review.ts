/**
 * PRACTICE — повторення вивчених слів (ТЗ v1.2 §9.8–9.10, §20.4, §20.12; Arch v1.4 F.1 startPracticeReview /
 * answerPractice; ADR-0012).
 *
 * Сервер видає ОДНЕ формальне питання на слово (PracticeReview з snapshot питання в `activity_snapshot`), перевіряє
 * відповідь сам (клієнт не надсилає correctness) і передає оцінку в `answerPractice`: перехід дерева + FSRS атомарно.
 * Слова з вхідного контролю — звичайні GREEN з MemoryState (ADR-0010), тож повторюються тим самим шляхом.
 */
import {
  AnswerPracticeRequest,
  type PracticeQuestion,
  type PracticeResult,
  type PracticeReview as PracticeReviewView,
  StartPracticeReviewRequest,
} from '@ew/contracts/practice';
import type { TestChannel } from '@ew/contracts/test';
import { readIdempotency } from '@ew/db/commands/practice-answer';
import {
  expirePracticeReview,
  insertPracticeReview,
  type PracticeReviewRow,
  readActivePracticeReview,
  readOwnedPracticeReview,
  readPracticeWord,
} from '@ew/db/commands/practice-review';
import { readTestContext, readTestItems } from '@ew/db/commands/test-cycle';
import { pgError, type SqlClient } from '@ew/db/sql';
import {
  SUSPECT_CONFIRMATION_MIN_OTHER_ITEMS,
  TEST_CHANNELS,
  TEST_TIMER_V1,
  type TestExercise,
  ambiguousTranslation,
  evaluateTestAnswer,
  exerciseFor,
  leafOf,
  type WordState,
} from '@ew/domain';
import { IDEMPOTENCY_RETENTION_DAYS, requestHash } from '../idempotency';
import { questionFor, questionToken, toItem } from '../test/test-cycle';
import { answerPractice } from './answer-practice';

export const START_PRACTICE_ROUTE = 'POST /api/v1/contexts/{id}/practice-reviews';
/** Версія валідатора відповідей PRACTICE (answer_events.validator_version). */
export const PRACTICE_VALIDATOR_VERSION = 1;
/** Скільки живе виданий review (N-40): достатньо на одне питання з паузою; прострочений — lazy-expire (§20.19). */
export const PRACTICE_REVIEW_TTL_MS = 30 * 60 * 1000;
/** Пул дистракторів PRACTICE — усі опубліковані single-word (слова з вхідного контролю бувають з будь-якого рівня). */
const ALL_STAGES = 99;

export interface PracticeDeps {
  readonly sql: SqlClient;
  readonly now: () => number;
  readonly newId: () => string;
}

type Fail<C extends string> = { ok: false; code: C; details?: Record<string, unknown> };

const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);
const iso = (v: string | Date) => new Date(v).toISOString();
const json = <T>(v: unknown): T => (typeof v === 'string' ? JSON.parse(v) : v) as T;
const validation = (issues: readonly { path: readonly PropertyKey[] }[]) => ({
  ok: false as const,
  code: 'VALIDATION_ERROR' as const,
  details: { fields: issues.map((i) => i.path.map(String).join('.')) },
});

/** Що зберігається в `practice_reviews.activity_snapshot` (N-40): видане питання й дані для перевірки. */
interface Snapshot {
  question: PracticeQuestion;
  channel: TestChannel;
  exercise: TestExercise;
  english: string;
  ukrainian: string;
  accepted_en: string[];
  issued_at: string;
}

/**
 * Тип review за станом слова (ТЗ §9.8, §20.8 кроки 3–4) або null, якщо слово зараз не на повторенні.
 * GREEN — лише коли настав due_at; SUSPECT — після ≥ 2 інших item; YELLOW — коли настав due_at.
 */
export function reviewKindOf(
  w: {
    current_state: string;
    due_at: string | Date | null;
    other_items_since_error: string | number;
  },
  nowMs: number,
): PracticeReviewRow['review_kind'] | null {
  const due = w.due_at != null && new Date(w.due_at).getTime() <= nowMs;
  if (w.current_state === 'green') return due ? 'due_review' : null;
  if (w.current_state === 'suspect')
    return Number(w.other_items_since_error) >= SUSPECT_CONFIRMATION_MIN_OTHER_ITEMS
      ? 'suspect_confirmation'
      : null;
  if (w.current_state === 'yellow') return due ? 'yellow_check' : null;
  return null;
}

/**
 * Канал вправи (N-40): ТЗ §9.9 не задає, яким каналом повторювати; беремо доступні в literacy mode канали по колу
 * за кількістю формальних відповідей слова — так повторення чергують EN→UA, UA→EN і картинку/звук.
 */
export function practiceChannel(
  available: readonly TestChannel[],
  answersSoFar: number,
): TestChannel {
  return available[answersSoFar % available.length]!;
}

function viewOf(
  r: { id: string; contextId: string; itemId: string; kind: PracticeReviewRow['review_kind'] },
  stateVersion: number,
  expiresAt: string,
  question: PracticeQuestion,
): PracticeReviewView {
  return {
    practice_review_id: r.id,
    context_id: r.contextId,
    learning_item_id: r.itemId,
    review_kind: r.kind,
    state: 'active',
    state_version: stateVersion,
    expires_at: expiresAt,
    question,
  };
}

// ---------------------------------------------------------------- start
export type StartPracticeResult =
  | { ok: true; status: 200 | 201; body: PracticeReviewView; replayed: boolean }
  | Fail<
      | 'VALIDATION_ERROR'
      | 'RESOURCE_NOT_FOUND'
      | 'STATE_TRANSITION_NOT_ALLOWED'
      | 'CONTENT_NOT_TESTABLE'
      | 'STATE_VERSION_CONFLICT'
      | 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD'
    >;

export async function startPractice(
  deps: PracticeDeps,
  input: { authSubject: string; contextId: string; idempotencyKey: string; body: unknown },
): Promise<StartPracticeResult> {
  const parsed = StartPracticeReviewRequest.safeParse(input.body);
  if (!parsed.success) return validation(parsed.error.issues);
  const itemId = parsed.data.learning_item_id;
  const inCheck = parsed.data.in_check;
  const nowMs = deps.now();
  const now = new Date(nowMs).toISOString();
  const hash = await requestHash(START_PRACTICE_ROUTE, {
    context_id: input.contextId,
    learning_item_id: itemId,
    ...(inCheck ? { in_check: true } : {}),
  });
  const replay = async () => {
    const rec = await readIdempotency(deps.sql, input.authSubject, input.idempotencyKey, now);
    if (!rec) return null;
    if (rec.route_fingerprint !== START_PRACTICE_ROUTE || rec.request_hash !== hash)
      return { ok: false as const, code: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD' as const };
    return {
      ok: true as const,
      status: 201 as const,
      body: rec.response_body as PracticeReviewView,
      replayed: true,
    };
  };
  const prior = await replay();
  if (prior) return prior;

  if (!isUuid(input.contextId)) return { ok: false, code: 'RESOURCE_NOT_FOUND' };
  const ctx = await readTestContext(deps.sql, input.authSubject, input.contextId, now);
  if (!ctx) return { ok: false, code: 'RESOURCE_NOT_FOUND' };
  if (ctx.status !== 'active')
    return {
      ok: false,
      code: 'STATE_TRANSITION_NOT_ALLOWED',
      details: { reason: 'context_not_active' },
    };
  const word = await readPracticeWord(deps.sql, ctx.context_id, itemId);
  if (!word) return { ok: false, code: 'RESOURCE_NOT_FOUND' };
  // D-41: у перевірці блоку GREEN-слово можна повторити й до due_at (рання review; FSRS це враховує).
  const kind =
    reviewKindOf(word, nowMs) ??
    (inCheck && word.current_state === 'green' ? ('due_review' as const) : null);
  if (!kind)
    return {
      ok: false,
      code: 'STATE_TRANSITION_NOT_ALLOWED',
      details: { reason: 'not_due', word_state: word.current_state },
    };
  const stateVersion = Number(word.state_version);

  // Активний review того самого слова (оновлена сторінка, інша вкладка) — повертаємо його, а не видаємо друге питання.
  const active = await readActivePracticeReview(deps.sql, ctx.context_id);
  if (
    active &&
    active.learning_item_id === itemId &&
    new Date(active.expires_at).getTime() > nowMs
  ) {
    const snap = json<Snapshot>(active.activity_snapshot);
    return {
      ok: true,
      status: 200,
      body: viewOf(
        {
          id: active.practice_review_id,
          contextId: ctx.context_id,
          itemId,
          kind: active.review_kind,
        },
        stateVersion,
        iso(active.expires_at),
        snap.question,
      ),
      replayed: false,
    };
  }

  const pool = (await readTestItems(deps.sql, ALL_STAGES, ctx.context_id)).map(toItem);
  const target = pool.find((x) => x.learningItemId === itemId);
  if (!target) return { ok: false, code: 'CONTENT_NOT_TESTABLE' };
  const available = TEST_CHANNELS.filter((c) => exerciseFor(c, ctx.literacy_mode, target) !== null);
  if (available.length === 0) return { ok: false, code: 'CONTENT_NOT_TESTABLE' };
  const channel = practiceChannel(available, Number(word.correct_count) + Number(word.error_count));

  const reviewId = deps.newId();
  const token = await questionToken(`practice:${reviewId}`, channel, 1);
  // D-39 п. 3: повний друк — лише в PRACTICE, для independent-читача і слова, яке вже кілька разів згадав
  // (стабільності FSRS у цьому читанні немає — замість неї ≥ 3 правильних відповідей).
  const question = (await questionFor(deps, ctx, token, channel, target, pool, {
    // Переклад із двома англійськими словами (bike / bicycle) друкувати не даємо — правильне вважалося б помилкою.
    allowTyping:
      ctx.literacy_mode === 'independent_reader' &&
      Number(word.correct_count) >= 3 &&
      !ambiguousTranslation(target, pool),
  })) as PracticeQuestion;
  const expiresAt = new Date(nowMs + PRACTICE_REVIEW_TTL_MS).toISOString();
  const body = viewOf(
    { id: reviewId, contextId: ctx.context_id, itemId, kind },
    stateVersion,
    expiresAt,
    question,
  );
  const snapshot: Snapshot = {
    question,
    channel,
    exercise: question.exercise_type,
    english: target.english,
    ukrainian: target.ukrainian,
    accepted_en: [...target.acceptedEn],
    issued_at: now,
  };
  try {
    await insertPracticeReview(deps.sql, {
      reviewId,
      contextId: ctx.context_id,
      studentId: ctx.student_id,
      learningItemId: itemId,
      contentVersionId: target.contentVersionId,
      reviewKind: kind,
      snapshot,
      now,
      expiresAt,
      replaceReviewId: active?.practice_review_id ?? null,
      eventId: deps.newId(),
      eventPayload: {
        context_id: ctx.context_id,
        item_id: itemId,
        review_kind: kind,
        evidence_channel: channel,
        exercise_type: question.exercise_type,
      },
      idempotency: {
        actorSubject: input.authSubject,
        key: input.idempotencyKey,
        routeFingerprint: START_PRACTICE_ROUTE,
        requestHash: hash,
        responseStatus: 201,
        responseBody: body,
        expiresAt: new Date(nowMs + IDEMPOTENCY_RETENTION_DAYS * 86_400_000).toISOString(),
      },
    });
  } catch (e) {
    const { code } = pgError(e);
    // Паралельний запит встиг першим (той самий ключ або інший активний review) — пояснюємо повторним читанням.
    if (code === '23505' || code === '22012') {
      const again = await replay();
      if (again) return again;
      return { ok: false, code: 'STATE_VERSION_CONFLICT' };
    }
    throw e;
  }
  return { ok: true, status: 201, body, replayed: false };
}

// ---------------------------------------------------------------- answer
export type AnswerPracticeReviewResult =
  | { ok: true; status: 200; body: PracticeResult; replayed: boolean }
  | Fail<
      | 'VALIDATION_ERROR'
      | 'RESOURCE_NOT_FOUND'
      | 'ACTIVITY_EXPIRED'
      | 'COMMAND_STALE_OR_EXPIRED'
      | 'STATE_VERSION_CONFLICT'
      | 'STATE_TRANSITION_NOT_ALLOWED'
      | 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD'
    >;

export async function answerPracticeReview(
  deps: PracticeDeps,
  input: { authSubject: string; reviewId: string; idempotencyKey: string; body: unknown },
): Promise<AnswerPracticeReviewResult> {
  const parsed = AnswerPracticeRequest.safeParse(input.body);
  if (!parsed.success) return validation(parsed.error.issues);
  const b = parsed.data;
  const nowMs = deps.now();
  const now = new Date(nowMs).toISOString();
  if (!isUuid(input.reviewId)) return { ok: false, code: 'RESOURCE_NOT_FOUND' };
  const review = await readOwnedPracticeReview(deps.sql, input.authSubject, input.reviewId);
  if (!review) return { ok: false, code: 'RESOURCE_NOT_FOUND' };
  const ctx = await readTestContext(deps.sql, input.authSubject, review.context_id, now);
  if (!ctx) return { ok: false, code: 'RESOURCE_NOT_FOUND' };
  const snap = json<Snapshot>(review.activity_snapshot);
  if (b.question_token !== snap.question.question_token)
    return { ok: false, code: 'COMMAND_STALE_OR_EXPIRED' };
  if (review.state === 'active' && new Date(review.expires_at).getTime() <= nowMs) {
    await expirePracticeReview(deps.sql, review.practice_review_id, now);
  }

  // Перевірка відповіді — лише тут, за snapshot виданого питання (Arch App H; ТЗ §6.8, §9.10).
  const limit = snap.question.time_limit_ms;
  const late =
    limit != null &&
    b.response_time_ms != null &&
    b.response_time_ms > limit + TEST_TIMER_V1.lateGraceMs;
  const target = {
    learningItemId: review.learning_item_id,
    english: snap.english,
    ukrainian: snap.ukrainian,
    acceptedEn: snap.accepted_en,
    acceptedUk: [],
    difficultyLevel: 1,
    semanticGroup: null,
    imageUrl: null,
    audioEnUrl: null,
    audioUkUrl: null,
  };
  const ev = evaluateTestAnswer(
    target,
    snap.exercise,
    b.timeout
      ? { kind: 'timeout' }
      : b.typed_text !== null
        ? { kind: 'typed', text: b.typed_text }
        : { kind: 'choice', selectedItemId: b.selected_option_id! },
    late,
  );
  const typed = snap.question.input !== 'choice';
  const extra = {
    practice_review_id: review.practice_review_id,
    correct_option_id: typed ? null : review.learning_item_id,
    correct_text: snap.english,
    english_form: snap.english,
    ukrainian_meaning: snap.ukrainian,
  };

  const r = await answerPractice(
    { sql: deps.sql, now: () => nowMs, newId: deps.newId },
    {
      actor: { userId: ctx.student_id, subject: input.authSubject },
      idempotencyKey: input.idempotencyKey,
      practiceReviewId: review.practice_review_id,
      contextId: review.context_id,
      questionToken: b.question_token,
      expectedStateVersion: b.expected_state_version,
      evaluated: {
        outcome: ev.correctness,
        responseMs: b.response_time_ms ?? undefined,
        appliedLimitMs: limit,
      },
      timerMode: snap.question.timer_mode,
      exerciseType: snap.exercise,
      evidenceChannel: snap.channel,
      rawAnswer: {
        selected_option_id: b.selected_option_id,
        typed_text: b.typed_text,
        timeout: b.timeout,
      },
      normalizedAnswer: ev.normalized,
      validatorVersion: PRACTICE_VALIDATOR_VERSION,
      extra,
    },
  );
  if (!r.ok) {
    const code = r.code as Exclude<AnswerPracticeReviewResult, { ok: true }>['code'];
    return r.currentStateVersion != null
      ? { ok: false, code, details: { current_state_version: r.currentStateVersion } }
      : { ok: false, code };
  }
  // TV-19: той самий token уже має відповідь з іншим ключем — нового ефекту немає.
  if ('duplicate' in r.body) return { ok: false, code: 'COMMAND_STALE_OR_EXPIRED' };
  const body = r.body;
  const word = body.word_state as WordState;
  return {
    ok: true,
    status: 200,
    replayed: r.replayed,
    body: {
      practice_review_id: review.practice_review_id,
      review_state: 'completed',
      correctness: body.correctness,
      correct_option_id: extra.correct_option_id,
      correct_text: extra.correct_text,
      word_state: word as PracticeResult['word_state'],
      leaf: leafOf(word),
      due_at: body.due_at,
      state_version: body.state_version,
      english_form: extra.english_form,
      ukrainian_meaning: extra.ukrainian_meaning,
    },
  };
}
