/**
 * `assessment_eligible` для опублікованих слів (ТЗ v1.2 §10.2 п. 1, §30 «Assessment pool»; D-31, ADR-0010).
 *
 * Службове завантаження (D-22, `seed-stage1.ts`) поставило `assessment_eligible = false` усім 185 словам, бо
 * вхідного контролю ще не було. Позначка не змінює того, що бачить учень (текст, медіа), тож нова версія слова не
 * потрібна (за аналогією з N-33).
 *
 * Правило `assessment-eligibility-v3` (18.11, ADR-0010 «Перегляд 18.11»): як v2, але без артиклів a / an / the.
 * Правило v2 (18.11): Published `single_word` із `sense_id` (C-09). Піктограма
 * більше не потрібна: EX-01/EX-02 для читачів — текстові; варіант pre_reader (аудіо → картинки) бере лише слова з
 * піктограмою й англійським аудіо — це фільтрує запит пулу. v1 вимагало `image_primary` і пропускало 1 405 слів без
 * картинок (DELTA_content_noimage_base).
 *
 * SQL ідемпотентний: змінює лише рядки з `false`, пише `audit_events` з причиною.
 */
import { createHash } from 'node:crypto';
import { uuidV5 } from './seed-stage1.ts';

export const ASSESSMENT_ELIGIBILITY_RULE = 'assessment-eligibility-v3';

/** v3 (власник 18.11 21:53: «артиклі точно не потрібні»): a / an / the не входять у вхідний контроль. */
export const ASSESSMENT_EXCLUDED_ARTICLES = ['a', 'an', 'the'] as const;
const RULE = ASSESSMENT_ELIGIBILITY_RULE;

const ARTICLE_SQL = `se.part_of_speech = 'determiner' AND lower(v.english_form) IN (${ASSESSMENT_EXCLUDED_ARTICLES.map((a) => `'${a}'`).join(', ')})`;

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;

export function assessmentEligibilityStatements(opt: {
  readonly at: string;
  readonly reason: string;
  readonly target: string;
}): string[] {
  if (!opt.reason.trim()) throw new Error('assessment-eligibility: reason is required (audit)');
  const digest = createHash('sha256').update(`${RULE}:${opt.target}`).digest('hex').slice(0, 16);
  return [
    `UPDATE learning_item_versions v SET assessment_eligible = true
  FROM learning_items i JOIN senses se ON se.sense_id = i.sense_id
 WHERE i.learning_item_id = v.learning_item_id AND i.item_type = 'single_word'
   AND v.content_status = 'published' AND NOT v.assessment_eligible
   -- E-36: власні слова класу мають умовну складність, тож рівень за ними не визначають.
   AND v.source_metadata->>'owner_class_id' IS NULL
   AND NOT (${ARTICLE_SQL})`,
    // v3: артиклі, позначені правилом v2, знімаються з контролю (ідемпотентно).
    `UPDATE learning_item_versions v SET assessment_eligible = false
  FROM learning_items i JOIN senses se ON se.sense_id = i.sense_id
 WHERE i.learning_item_id = v.learning_item_id AND v.assessment_eligible AND (${ARTICLE_SQL})`,
    `INSERT INTO audit_events (audit_event_id, actor_user_id, action, target_type, target_id, reason_code, occurred_at, metadata)
VALUES (${q(uuidV5(`audit:assessment-eligibility:${opt.target}:${digest}:${opt.at}`))}, NULL, 'content.assessment_eligible',
  'content_batch', NULL, 'OPS_SEED_BEFORE_PUBLISHER_TOTP', ${q(opt.at)}::timestamptz,
  ${q(JSON.stringify({ reason: opt.reason, target: opt.target, rule: RULE, decision: 'D-31' }))}::jsonb)
ON CONFLICT DO NOTHING`,
  ];
}
