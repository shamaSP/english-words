/**
 * Службове завантаження збагаченого пакета Stage 1 у БД як `published` — до штатної публікації.
 *
 * Чому службове: штатна публікація (ТЗ §6.7, §24.5) вимагає content_publisher з другим фактором (ADR-0006),
 * а його ще не реалізовано. Власник 11.11.2026 обрав «службовий скрипт, спершу тест»: спершу тестова гілка Neon,
 * production — після перевірки власником. Кожен запуск пише `audit_events` з причиною (ТЗ §6.7 override з причиною).
 *
 * Генерує ідемпотентний SQL (детерміновані UUID v5 від стабільних ключів, ON CONFLICT DO NOTHING):
 * повторний запуск нічого не дублює. Схема — Arch v1.4 App E, без змін.
 */
import { createHash } from 'node:crypto';
import type { EnrichedItem, Taxonomy } from './enrich.ts';

/** Простір імен UUID v5 для контенту «Вивчення слів» (випадкове, зафіксоване значення). */
const NS = '6f1d6a52-8f5b-4b8e-9a0b-3c2e1d7a9f41';

export function uuidV5(name: string, ns = NS): string {
  const nsBytes = Buffer.from(ns.replace(/-/g, ''), 'hex');
  const h = createHash('sha1').update(nsBytes).update(name, 'utf8').digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

const q = (s: string | null | undefined) =>
  s == null ? 'NULL' : `'${String(s).replace(/'/g, "''")}'`;
const j = (v: unknown) => `${q(JSON.stringify(v))}::jsonb`;

export interface SeedOptions {
  /** Мітка часу публікації (ISO); у тестах фіксована. */
  readonly publishedAt: string;
  /** Обов'язкова причина обходу штатної публікації (audit). */
  readonly reason: string;
  /** Куди завантажуємо: лише для audit metadata (`test-branch` / `production`). */
  readonly target: string;
}

export interface SeedIds {
  readonly learningItemId: string;
  readonly contentVersionId: string;
}

/** Стабільні ідентифікатори одиниці — ті самі в кожному запуску й на кожній гілці БД. */
export function seedIds(item: Pick<EnrichedItem, 'candidate_key'>): SeedIds {
  return {
    learningItemId: uuidV5(`learning_item:${item.candidate_key}`),
    contentVersionId: uuidV5(`learning_item_version:${item.candidate_key}:1`),
  };
}

/**
 * SQL-оператори завантаження. Кожен — окремий ідемпотентний INSERT … ON CONFLICT DO NOTHING; порядок
 * відповідає зовнішнім ключам. Одиниці зі статусом `blocked` не завантажуються.
 */
export function seedStatements(
  items: readonly EnrichedItem[],
  taxonomy: Taxonomy,
  opt: SeedOptions,
): string[] {
  if (!opt.reason.trim()) throw new Error('seed: reason is required (audit)');
  const ok = items.filter((i) => i.content_status !== 'blocked');
  const at = q(opt.publishedAt);
  const out: string[] = [];

  const cats = taxonomy.categories.map(
    (c) => `(${q(uuidV5(`category:${c.slug}`))}, ${q(c.slug)}, ${q(c.name_uk)})`,
  );
  out.push(
    `INSERT INTO categories (category_id, slug, name_uk) VALUES\n${cats.join(',\n')}\nON CONFLICT DO NOTHING`,
  );

  const groups = [...new Set(ok.map((i) => i.semantic_group).filter(Boolean))].sort();
  if (groups.length) {
    out.push(
      `INSERT INTO semantic_groups (semantic_group_id, code) VALUES\n${groups
        .map((g) => `(${q(uuidV5(`semantic_group:${g}`))}, ${q(g)})`)
        .join(',\n')}\nON CONFLICT DO NOTHING`,
    );
  }

  const forms = [...new Set(ok.map((i) => i.english_form))].sort();
  out.push(
    `INSERT INTO lexemes (lexeme_id, english_form, normalized_form, created_at) VALUES\n${forms
      .map((f) => `(${q(uuidV5(`lexeme:${f}`))}, ${q(f)}, ${q(f.trim().toLowerCase())}, ${at})`)
      .join(',\n')}\nON CONFLICT DO NOTHING`,
  );

  out.push(
    `INSERT INTO senses (sense_id, lexeme_id, part_of_speech, sense_key, gloss_uk) VALUES\n${ok
      .map(
        (i) =>
          `(${q(uuidV5(`sense:${i.sense_key}`))}, ${q(uuidV5(`lexeme:${i.english_form}`))}, ${q(i.pos)}, ${q(i.sense_key)}, ${q(i.gloss_uk)})`,
      )
      .join(',\n')}\nON CONFLICT DO NOTHING`,
  );

  out.push(
    `INSERT INTO learning_items (learning_item_id, sense_id, item_type, created_at) VALUES\n${ok
      .map(
        (i) =>
          `(${q(seedIds(i).learningItemId)}, ${q(uuidV5(`sense:${i.sense_key}`))}, ${q(i.item_type)}, ${at})`,
      )
      .join(',\n')}\nON CONFLICT DO NOTHING`,
  );

  out.push(
    `INSERT INTO learning_item_versions (content_version_id, learning_item_id, version_no, content_status, english_form,
  ukrainian_meaning, learning_stage_required, cefr_level, difficulty_level, frequency_rank, semantic_group_id,
  accepted_answers, assessment_eligible, source_metadata, publish_override_reason, published_at, created_at) VALUES\n${ok
    .map((i) => {
      const ids = seedIds(i);
      return `(${q(ids.contentVersionId)}, ${q(ids.learningItemId)}, 1, 'published', ${q(i.english_form)}, ${q(i.ukrainian_meaning)}, ${i.learning_stage_required}, ${q(i.external_cefr)}, ${i.difficulty_level}, NULL, ${i.semantic_group ? q(uuidV5(`semantic_group:${i.semantic_group}`)) : 'NULL'}, ${j(i.accepted_answers)}, false, ${j({ ...i.source_trace, candidate_key: i.candidate_key, gloss_uk: i.gloss_uk, image_mode: i.image_mode, publication: 'ops-seed', review_status_at_seed: i.content_status })}, ${q(opt.reason)}, ${at}, ${at})`;
    })
    .join(',\n')}\nON CONFLICT DO NOTHING`,
  );

  const links = ok.flatMap((i) =>
    i.categories.map(
      (slug) => `(${q(seedIds(i).contentVersionId)}, ${q(uuidV5(`category:${slug}`))})`,
    ),
  );
  out.push(
    `INSERT INTO learning_item_categories (content_version_id, category_id) VALUES\n${links.join(',\n')}\nON CONFLICT DO NOTHING`,
  );

  // Audit: один запис на однаковий вміст (повтор того самого завантаження не дублює запис).
  const digest = createHash('sha256')
    .update(
      JSON.stringify(ok.map((i) => [i.candidate_key, i.ukrainian_meaning, i.accepted_answers])),
    )
    .digest('hex');
  const batches = [...new Set(ok.map((i) => i.source_trace.batch_id))];
  out.push(
    `INSERT INTO audit_events (audit_event_id, actor_user_id, action, target_type, target_id, reason_code, occurred_at, metadata)
VALUES (${q(uuidV5(`audit:ops-seed:${opt.target}:${digest}`))}, NULL, 'content.ops_seed_published', 'content_batch', NULL,
  'OPS_SEED_BEFORE_PUBLISHER_TOTP', ${at}, ${j({ reason: opt.reason, target: opt.target, batches, items: ok.length, skipped_blocked: items.length - ok.length, content_digest: digest })})
ON CONFLICT DO NOTHING`,
  );
  return out;
}
