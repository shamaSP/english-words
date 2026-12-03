import { FSRS6_BASELINE, initMemoryState } from '@ew/domain';
import type { Db } from './db';

const HOUR = 3_600_000;

export interface Fixture {
  userId: string;
  contextId: string;
  itemId: string;
  contentVersionId: string;
  reviewId: string;
}

/**
 * Синтетичні дані (CLAUDE.md: без реальних даних дітей до G-08/G-09). Кожен сценарій — власний контекст.
 * Стан: GREEN слово з MemoryState і активним PracticeReview, state_version = 1.
 */
export async function createFixture(db: Db, runId: string, now: number): Promise<Fixture> {
  const id = () => crypto.randomUUID();
  const f: Fixture = {
    userId: id(),
    contextId: id(),
    itemId: id(),
    contentVersionId: id(),
    reviewId: id(),
  };
  const ts = new Date(now).toISOString();
  const lexemeId = id();
  const senseId = id();
  const mem = initMemoryState(now - 48 * HOUR, now - 24 * HOUR - 1, FSRS6_BASELINE);
  await db.tx(async (tx) => {
    await tx.query(
      `INSERT INTO user_profiles (user_id, auth_subject, username, username_norm, role, profile_timezone, created_at, updated_at)
       VALUES ($1, $2, $3, $3, 'student', 'Europe/Kyiv', $4, $4)`,
      [f.userId, `spike-a|${f.userId}`, `spike_a_${f.userId.slice(0, 12)}`, ts],
    );
    await tx.query(
      `INSERT INTO learning_contexts (context_id, student_id, context_type, literacy_mode, created_at, updated_at)
       VALUES ($1, $2, 'self', 'independent_reader', $3, $3)`,
      [f.contextId, f.userId, ts],
    );
    await tx.query(
      `INSERT INTO lexemes (lexeme_id, english_form, normalized_form, created_at) VALUES ($1, 'cat', 'cat', $2)`,
      [lexemeId, ts],
    );
    await tx.query(
      `INSERT INTO senses (sense_id, lexeme_id, sense_key, gloss_uk) VALUES ($1, $2, $3, 'кіт')`,
      [senseId, lexemeId, `spike-a:${runId}:${senseId}`],
    );
    await tx.query(
      `INSERT INTO learning_items (learning_item_id, sense_id, item_type, created_at) VALUES ($1, $2, 'single_word', $3)`,
      [f.itemId, senseId, ts],
    );
    await tx.query(
      `INSERT INTO learning_item_versions (content_version_id, learning_item_id, version_no, content_status, english_form, ukrainian_meaning,
         learning_stage_required, difficulty_level, source_metadata, published_at, created_at)
       VALUES ($1, $2, 1, 'published', 'cat', 'кіт', 1, 1, $3, $4, $4)`,
      [f.contentVersionId, f.itemId, JSON.stringify({ synthetic: true, spike: 'A', runId }), ts],
    );
    await tx.query(
      `INSERT INTO student_word_states (context_id, learning_item_id, current_state, learned_at, correct_count)
       VALUES ($1, $2, 'green', $3, 3)`,
      [f.contextId, f.itemId, new Date(now - 48 * HOUR).toISOString()],
    );
    await tx.query(
      `INSERT INTO memory_states (context_id, learning_item_id, fsrs_state, difficulty, stability, due_at, last_review_at,
         scheduler_version, parameter_set_version)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        f.contextId,
        f.itemId,
        JSON.stringify(mem.fsrs),
        mem.fsrs.difficulty,
        mem.fsrs.stability,
        new Date(mem.dueAt).toISOString(),
        new Date(mem.lastReviewAt!).toISOString(),
        mem.schedulerVersion,
        mem.parameterSetVersion,
      ],
    );
    await tx.query(
      `INSERT INTO practice_reviews (practice_review_id, context_id, learning_item_id, content_version_id, review_kind, state,
         activity_snapshot, started_at, expires_at)
       VALUES ($1, $2, $3, $4, 'due_review', 'active', '{}'::jsonb, $5, $6)`,
      [
        f.reviewId,
        f.contextId,
        f.itemId,
        f.contentVersionId,
        ts,
        new Date(now + HOUR).toISOString(),
      ],
    );
  });
  return f;
}
