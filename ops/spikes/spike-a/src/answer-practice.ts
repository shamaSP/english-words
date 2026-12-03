import {
  type FormalAnswer,
  type FsrsSnapshot,
  type MemoryState,
  type WordProgress,
  type WordState,
  FSRS6_BASELINE,
  applyWordEvent,
  reviewMemory,
} from '@ew/domain';
import { type Db, pgCode } from './db';

export interface AnswerPracticeCommand {
  userId: string;
  contextId: string;
  itemId: string;
  contentVersionId: string;
  reviewId: string;
  questionToken: string;
  expectedStateVersion: number;
  answer: FormalAnswer;
  now: number;
  /** Лише для спайка: штучний збій після частини записів, щоб довести повний ROLLBACK. */
  failAfterWrites?: boolean;
}

export type AnswerPracticeResult =
  | { kind: 'committed'; wordState: WordState; stateVersion: number; dueAt: string }
  | { kind: 'duplicate' }
  | { kind: 'conflict'; currentStateVersion: number }
  | { kind: 'not_active' };

interface WordRow {
  current_state: WordState;
  state_version: string | number;
  correct_count: number;
  error_count: number;
  fall_count: number;
  learned_at: string | Date | null;
}
interface MemRow {
  fsrs_state: FsrsSnapshot;
  due_at: string | Date;
  last_review_at: string | Date | null;
  scheduler_version: string;
  parameter_set_version: string;
}

const ms = (v: string | Date | null) => (v == null ? null : new Date(v).getTime());

/**
 * Формальна PRACTICE-відповідь як ОДНА транзакція (ТЗ v1.2 §20.7, §20.12 «Tree relation: atomic»;
 * Arch v1.6 §3; Spike A): AnswerEvent + StudentWordState + MemoryState + PracticeReview + domain event + outbox.
 * Захист: permanent question_token UNIQUE (TV-19), row locks + expected_state_version (TV-09, TV-26).
 */
export async function answerPractice(
  db: Db,
  c: AnswerPracticeCommand,
): Promise<AnswerPracticeResult> {
  try {
    return await db.tx(async (tx) => {
      const prior = await tx.query(`SELECT 1 FROM answer_events WHERE question_token = $1`, [
        c.questionToken,
      ]);
      if (prior.rows.length) return { kind: 'duplicate' } as const;

      const review = await tx.query<{ state: string }>(
        `SELECT state FROM practice_reviews WHERE practice_review_id = $1 AND context_id = $2 FOR UPDATE`,
        [c.reviewId, c.contextId],
      );
      if (review.rows[0]?.state !== 'active') return { kind: 'not_active' } as const;

      const w = (
        await tx.query<WordRow>(
          `SELECT current_state, state_version, correct_count, error_count, fall_count, learned_at
           FROM student_word_states WHERE context_id = $1 AND learning_item_id = $2 FOR UPDATE`,
          [c.contextId, c.itemId],
        )
      ).rows[0];
      const currentVersion = Number(w.state_version);
      if (currentVersion !== c.expectedStateVersion)
        return { kind: 'conflict', currentStateVersion: currentVersion } as const;

      const m = (
        await tx.query<MemRow>(
          `SELECT fsrs_state, due_at, last_review_at, scheduler_version, parameter_set_version
           FROM memory_states WHERE context_id = $1 AND learning_item_id = $2 FOR UPDATE`,
          [c.contextId, c.itemId],
        )
      ).rows[0];

      const progress: WordProgress = {
        state: w.current_state,
        weakChannels: [],
        correctCount: w.correct_count,
        errorCount: w.error_count,
        fallCount: w.fall_count,
        learnedAt: ms(w.learned_at),
        suspectAt: null,
      };
      const t = applyWordEvent(progress, { type: 'PRACTICE_ANSWER', answer: c.answer, at: c.now });
      if (!t.ok || !t.grade)
        throw new Error(`domain rejected transition: ${t.ok ? 'no grade' : t.error}`);

      const memory: MemoryState = {
        fsrs: typeof m.fsrs_state === 'string' ? JSON.parse(m.fsrs_state) : m.fsrs_state,
        dueAt: ms(m.due_at)!,
        lastReviewAt: ms(m.last_review_at),
        schedulerVersion: m.scheduler_version,
        parameterSetVersion: m.parameter_set_version,
      };
      const nextMemory = reviewMemory(memory, t.grade, c.now, FSRS6_BASELINE);
      const ts = new Date(c.now).toISOString();
      const nextVersion = currentVersion + 1;

      await tx.query(
        `INSERT INTO answer_events (answer_event_id, context_id, learning_item_id, content_version_id, practice_review_id,
           source_kind, question_token, exercise_type, correctness, timer_mode, scheduler_version, parameter_set_version, created_at)
         VALUES ($1, $2, $3, $4, $5, 'practice', $6, 'spike_a', $7, 'untimed', $8, $9, $10)`,
        [
          crypto.randomUUID(),
          c.contextId,
          c.itemId,
          c.contentVersionId,
          c.reviewId,
          c.questionToken,
          c.answer.outcome,
          nextMemory.schedulerVersion,
          nextMemory.parameterSetVersion,
          ts,
        ],
      );
      const upd = await tx.query(
        `UPDATE student_word_states SET current_state = $3, correct_count = $4, error_count = $5, fall_count = $6,
           last_seen = $7, state_version = state_version + 1
         WHERE context_id = $1 AND learning_item_id = $2 AND state_version = $8 RETURNING state_version`,
        [
          c.contextId,
          c.itemId,
          t.next.state,
          t.next.correctCount,
          t.next.errorCount,
          t.next.fallCount,
          ts,
          currentVersion,
        ],
      );
      if (upd.rows.length !== 1) throw new Error('optimistic update lost despite row lock');

      if (c.failAfterWrites) throw new Error('spike: injected failure after intermediate writes');

      await tx.query(
        `UPDATE memory_states SET fsrs_state = $3, difficulty = $4, stability = $5, due_at = $6, last_review_at = $7,
           state_version = state_version + 1
         WHERE context_id = $1 AND learning_item_id = $2`,
        [
          c.contextId,
          c.itemId,
          JSON.stringify(nextMemory.fsrs),
          nextMemory.fsrs.difficulty,
          nextMemory.fsrs.stability,
          new Date(nextMemory.dueAt).toISOString(),
          ts,
        ],
      );
      await tx.query(
        `UPDATE practice_reviews SET state = 'completed', completed_at = $2, state_version = state_version + 1
         WHERE practice_review_id = $1`,
        [c.reviewId, ts],
      );
      const eventId = crypto.randomUUID();
      await tx.query(
        `INSERT INTO domain_events (event_id, event_type, schema_version, occurred_at, actor_kind, actor_user_id, context_id,
           aggregate_type, state_version_before, state_version_after, payload)
         VALUES ($1, 'PRACTICE_ANSWERED', 1, $2, 'user', $3, $4, 'student_word_state', $5, $6, $7)`,
        [
          eventId,
          ts,
          c.userId,
          c.contextId,
          currentVersion,
          nextVersion,
          JSON.stringify({
            learning_item_id: c.itemId,
            grade: t.grade,
            from: w.current_state,
            to: t.next.state,
          }),
        ],
      );
      // Outbox у тій самій транзакції (Arch v1.6 §3: event+outbox atomically).
      await tx.query(
        `INSERT INTO outbox_jobs (job_id, job_type, dedupe_key, status, payload, scheduled_at, created_at, updated_at)
         VALUES ($1, 'projection.practice_answered', $2, 'pending', $3, $4, $4, $4)`,
        [
          crypto.randomUUID(),
          `answer:${c.questionToken}`,
          JSON.stringify({ event_id: eventId }),
          ts,
        ],
      );
      return {
        kind: 'committed',
        wordState: t.next.state,
        stateVersion: nextVersion,
        dueAt: new Date(nextMemory.dueAt).toISOString(),
      } as const;
    });
  } catch (e) {
    // Гонка двох запитів з тим самим token: UNIQUE(question_token) відхиляє другий (TV-19, TV-26).
    if (pgCode(e) === '23505') return { kind: 'duplicate' };
    throw e;
  }
}
