import type { ErrorCode } from '@ew/contracts/errors';
import {
  commitPracticeAnswer,
  readIdempotency,
  readPracticeAnswerState,
} from '@ew/db/commands/practice-answer';
import { type SqlClient, pgError } from '@ew/db/sql';
import {
  type FormalAnswer,
  type FsrsSnapshot,
  type MemoryState,
  type SchedulerConfig,
  type WordState,
  FORGOTTEN_V1,
  FSRS6_BASELINE,
  applyWordEvent,
  forgottenToLearning,
  mapSchedulerGrade,
  reviewMemory,
} from '@ew/domain';
import { IDEMPOTENCY_RETENTION_DAYS, requestHash } from '../idempotency';

/** Arch v1.4 F.1 answerPractice: POST /api/v1/practice-reviews/{id}/answers. */
export const ANSWER_PRACTICE_ROUTE = 'POST /api/v1/practice-reviews/{id}/answers';

export interface Actor {
  userId: string;
  /** Суб'єкт автентифікації (ключ idempotency_records.actor_subject). */
  subject: string;
}

export interface AnswerPracticeInput {
  actor: Actor;
  idempotencyKey: string;
  practiceReviewId: string;
  contextId: string;
  questionToken: string;
  expectedStateVersion: number;
  /**
   * Результат СЕРВЕРНОЇ перевірки відповіді (валідатор за question_token/snapshot).
   * Клієнт ніколи не передає correctness — лише сирі дані відповіді (Arch v1.4 App H: mass assignment).
   */
  evaluated: FormalAnswer & { softError?: boolean };
  timerMode: 'adaptive' | 'extended_x2' | 'untimed';
  exerciseType: string;
  /** Дані для answer_events (ADR-0012): канал, сира й нормалізована відповідь, версія валідатора. */
  evidenceChannel?: string | null;
  rawAnswer?: unknown;
  normalizedAnswer?: unknown;
  validatorVersion?: number | null;
  /** Додаткові поля відповіді (PracticeResult, ADR-0012) — зберігаються в idempotency-записі разом з тілом. */
  extra?: Record<string, unknown>;
}

export interface AnswerPracticeResponse {
  [k: string]: unknown;
  correctness: FormalAnswer['outcome'] | 'soft_error';
  review_state: 'completed';
  word_state: WordState;
  due_at: string;
  state_version: number;
  resource_versions: Record<string, number>;
}

export type AnswerPracticeResult =
  | { ok: true; status: 200; body: AnswerPracticeResponse; replayed: boolean }
  | { ok: true; status: 200; body: { duplicate: true }; replayed: false }
  | { ok: false; code: ErrorCode; currentStateVersion?: number };

export interface Deps {
  sql: SqlClient;
  now: () => number;
  newId: () => string;
  scheduler?: SchedulerConfig;
}

const ms = (v: string | Date | null) => (v == null ? null : new Date(v).getTime());

/**
 * Формальна PRACTICE-відповідь (ТЗ v1.2 §9.9, §20.4, §20.12, §20.15; Arch v1.4 F.1; ADR-0003).
 * 1) idempotency: той самий ключ + той самий запит → збережена відповідь (TV-08); інший запит → 409 (TV-18);
 * 2) читання стану (власник контексту, активний неп'рострочений review, token);
 * 3) домен: перехід стану + FSRS;
 * 4) один атомарний запис з оптимістичною версією та idempotency-записом.
 */
export async function answerPractice(
  deps: Deps,
  input: AnswerPracticeInput,
): Promise<AnswerPracticeResult> {
  const nowMs = deps.now();
  const now = new Date(nowMs).toISOString();
  const payload = {
    practice_review_id: input.practiceReviewId,
    context_id: input.contextId,
    question_token: input.questionToken,
    expected_state_version: input.expectedStateVersion,
    evaluated: input.evaluated,
    timer_mode: input.timerMode,
    exercise_type: input.exerciseType,
  };
  const hash = await requestHash(ANSWER_PRACTICE_ROUTE, payload);

  const replay = async (): Promise<AnswerPracticeResult | null> => {
    const rec = await readIdempotency(deps.sql, input.actor.subject, input.idempotencyKey, now);
    if (!rec) return null;
    if (rec.route_fingerprint !== ANSWER_PRACTICE_ROUTE || rec.request_hash !== hash) {
      return { ok: false, code: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD' };
    }
    return {
      ok: true,
      status: 200,
      body: rec.response_body as AnswerPracticeResponse,
      replayed: true,
    };
  };

  const prior = await replay();
  if (prior) return prior;

  const s = await readPracticeAnswerState(deps.sql, {
    actorUserId: input.actor.userId,
    contextId: input.contextId,
    practiceReviewId: input.practiceReviewId,
    questionToken: input.questionToken,
    now,
  });
  // Не розкриваємо існування чужого контексту/review (Arch v1.4 F.3 RESOURCE_NOT_FOUND).
  if (!s) return { ok: false, code: 'RESOURCE_NOT_FOUND' };
  // TV-19: token уже має committed відповідь — без нового доменного ефекту.
  if (s.token_used) return { ok: true, status: 200, body: { duplicate: true }, replayed: false };
  if (s.review_state !== 'active' || s.review_expired)
    return { ok: false, code: 'ACTIVITY_EXPIRED' };
  if (s.state_version !== input.expectedStateVersion) {
    return { ok: false, code: 'STATE_VERSION_CONFLICT', currentStateVersion: s.state_version };
  }

  const progress = {
    state: s.current_state as WordState,
    weakChannels: [],
    correctCount: s.correct_count,
    errorCount: s.error_count,
    fallCount: s.fall_count,
    learnedAt: ms(s.learned_at),
    suspectAt: null,
  };
  // ТЗ §9.8: SUSPECT відповідає лише confirmation-відповіддю після ≥ 2 інших item (EC-WORD-002).
  const confirmation = s.current_state === 'suspect';
  const t = confirmation
    ? applyWordEvent(progress, {
        type: 'CONFIRMATION_ANSWER',
        answer: input.evaluated,
        otherItemsSinceSuspect: Number(s.other_items_since_error ?? 0),
      })
    : applyWordEvent(progress, { type: 'PRACTICE_ANSWER', answer: input.evaluated, at: nowMs });
  if (!t.ok) return { ok: false, code: 'STATE_TRANSITION_NOT_ALLOWED' };
  const grade = t.grade ?? mapSchedulerGrade(input.evaluated);
  // D-54 / ERRATA E-28: забуте слово (yellow → fallen, §20.4) одразу повертається до невивчених — LEARNING.
  const fell = t.next.state === 'fallen';
  const storedState = forgottenToLearning(t.next.state);

  const memory: MemoryState = {
    fsrs: (typeof s.fsrs_state === 'string'
      ? JSON.parse(s.fsrs_state)
      : s.fsrs_state) as FsrsSnapshot,
    dueAt: ms(s.due_at)!,
    lastReviewAt: ms(s.last_review_at),
    schedulerVersion: s.scheduler_version,
    parameterSetVersion: s.parameter_set_version,
  };
  const next = reviewMemory(memory, grade, nowMs, deps.scheduler ?? FSRS6_BASELINE);
  const correctness =
    input.evaluated.outcome === 'correct' && input.evaluated.softError
      ? 'soft_error'
      : input.evaluated.outcome;
  const stateVersion = s.state_version + 1;
  const body: AnswerPracticeResponse = {
    ...input.extra,
    correctness,
    review_state: 'completed',
    word_state: storedState,
    due_at: new Date(next.dueAt).toISOString(),
    state_version: stateVersion,
    resource_versions: { student_word_state: stateVersion, memory_state: stateVersion },
  };

  try {
    const { applied } = await commitPracticeAnswer(deps.sql, {
      actorUserId: input.actor.userId,
      contextId: input.contextId,
      practiceReviewId: input.practiceReviewId,
      questionToken: input.questionToken,
      now,
      learningItemId: s.learning_item_id,
      contentVersionId: s.content_version_id,
      expectedStateVersion: input.expectedStateVersion,
      next: {
        state: storedState,
        correctCount: t.next.correctCount,
        errorCount: t.next.errorCount,
        fallCount: t.next.fallCount,
      },
      memory: {
        fsrsState: next.fsrs,
        difficulty: next.fsrs.difficulty,
        stability: next.fsrs.stability,
        dueAt: new Date(next.dueAt).toISOString(),
        schedulerVersion: next.schedulerVersion,
        parameterSetVersion: next.parameterSetVersion,
      },
      correctness,
      timerMode: input.timerMode,
      responseTimeMs: input.evaluated.responseMs ?? null,
      exerciseType: input.exerciseType,
      sourceKind: confirmation ? 'confirmation' : 'practice',
      evidenceChannel: input.evidenceChannel ?? null,
      rawAnswer: input.rawAnswer,
      normalizedAnswer: input.normalizedAnswer,
      validatorVersion: input.validatorVersion ?? null,
      eventPayload: {
        learning_item_id: s.learning_item_id,
        grade,
        from: s.current_state,
        to: storedState,
        // D-54: слово забуто (листок опав) і повернулося до невивчених.
        ...(fell ? { fell: true, forgotten_version: FORGOTTEN_V1.version } : {}),
      },
      ids: { answerEventId: deps.newId(), eventId: deps.newId(), outboxJobId: deps.newId() },
      idempotency: {
        actorSubject: input.actor.subject,
        key: input.idempotencyKey,
        routeFingerprint: ANSWER_PRACTICE_ROUTE,
        requestHash: hash,
        responseStatus: 200,
        responseBody: body as unknown as Record<string, unknown>,
        expiresAt: new Date(nowMs + IDEMPOTENCY_RETENTION_DAYS * 86_400_000).toISOString(),
      },
    });
    if (!applied) return explainLostRace(s.state_version + 1);
    return { ok: true, status: 200, body, replayed: false };
  } catch (e) {
    const { code, constraint } = pgError(e);
    if (code === '23505' && constraint === 'answer_events_question_token_key') {
      const again = await replay();
      return again ?? { ok: true, status: 200, body: { duplicate: true }, replayed: false };
    }
    if (code === '23505' || code === '22012') return explainLostRace();
    throw e;
  }

  /** Інший запит встиг першим: пояснюємо результат повторним читанням, без нових записів (TV-08, TV-19, TV-26). */
  async function explainLostRace(currentStateVersion?: number): Promise<AnswerPracticeResult> {
    const again = await replay();
    if (again) return again;
    const fresh = await readPracticeAnswerState(deps.sql, {
      actorUserId: input.actor.userId,
      contextId: input.contextId,
      practiceReviewId: input.practiceReviewId,
      questionToken: input.questionToken,
      now,
    });
    if (fresh?.token_used)
      return { ok: true, status: 200, body: { duplicate: true }, replayed: false };
    if (fresh && (fresh.review_state !== 'active' || fresh.review_expired))
      return { ok: false, code: 'ACTIVITY_EXPIRED' };
    return {
      ok: false,
      code: 'STATE_VERSION_CONFLICT',
      currentStateVersion: fresh?.state_version ?? currentStateVersion,
    };
  }
}
