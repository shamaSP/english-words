/**
 * Нова версія вже опублікованого слова — виправлення перекладу / accepted answers (Dictionary Data Spec v1.0 §8–9;
 * ТЗ v1.2 §24; PROJECT_BRIEF §8 п. 7: опублікований контент незмінний — правка = нова версія, стара → `deprecated`).
 *
 * Навіщо: `seed-stage1.ts` пише лише версію 1 (`ON CONFLICT DO NOTHING`), тож виправлений у `*.authored.json` переклад
 * до учнів не доходить. Тут для кожної одиниці з маніфесту ревізії:
 * - якщо опублікована версія вже має той самий переклад і accepted answers — нічого (ідемпотентно);
 * - інакше в одній транзакції: стара опублікована версія → `deprecated`, нова версія `max(version_no) + 1` →
 *   `published` з усіма полями старої, крім `ukrainian_meaning`, `accepted_answers` і `source_metadata.gloss_uk`;
 *   категорії, передумови, компоненти, шаблони перевірки й медіа копіюються, **крім `ukrainian_audio`** — стара озвучка
 *   промовляє старий (хибний) переклад; нову озвучку додають окремо після людського прослуховування (ТЗ §24.5).
 *
 * Активності, що вже почалися, лишаються на своїй версії (знімок `content_version_id` у блоках і циклах перевірки);
 * прогрес прив'язаний до `learning_item_id` і не змінюється. Схема — Arch v1.4 App E, без змін.
 */
import { createHash } from 'node:crypto';
import type { EnrichedItem } from './enrich.ts';
import { seedIds, uuidV5 } from './seed-stage1.ts';

const q = (s: string | null | undefined) =>
  s == null ? 'NULL' : `'${String(s).replace(/'/g, "''")}'`;
const j = (v: unknown) => `${q(JSON.stringify(v))}::jsonb`;

export interface RevisionManifest {
  /** Хто й чому вирішив (audit). */
  readonly reason: string;
  /** `candidate_key` одиниць, чий переклад виправлено. */
  readonly items: readonly string[];
}

export interface ReviseOptions {
  readonly at: string;
  readonly target: string;
}

/** Ідентифікатор нової версії — детермінований від вмісту, тож повтор того самого виправлення не дублює рядків. */
export function revisionVersionId(item: EnrichedItem): string {
  const digest = createHash('sha256')
    .update(JSON.stringify([item.ukrainian_meaning, item.accepted_answers, item.gloss_uk]))
    .digest('hex')
    .slice(0, 16);
  return uuidV5(`learning_item_version:${item.candidate_key}:rev:${digest}`);
}

const VERSION_COLUMNS = [
  'english_form',
  'learning_stage_required',
  'cefr_level',
  'difficulty_level',
  'frequency_rank',
  'usefulness_score',
  'semantic_group_id',
  'accepted_spelling_variants',
  'pattern_structure',
  'grammatical_frame',
  'inflection_forms',
  'grammar_features',
  'register',
  'regional_variant',
  'variant_group_id',
  'assessment_eligible',
  'created_by',
  'last_substantive_editor_id',
  'reviewed_by',
  'reviewed_at',
  'published_by',
] as const;

export function reviseStatements(
  all: readonly EnrichedItem[],
  manifest: RevisionManifest,
  opt: ReviseOptions,
): { statements: string[]; items: readonly EnrichedItem[] } {
  if (!manifest.reason?.trim()) throw new Error('revision reason is required (audit)');
  const byKey = new Map(all.map((i) => [i.candidate_key, i]));
  const items = manifest.items.map((k) => {
    const i = byKey.get(k);
    if (!i) throw new Error(`unknown candidate_key in revision manifest: ${k}`);
    if (i.content_status === 'blocked') throw new Error(`blocked item cannot be revised: ${k}`);
    return i;
  });
  if (new Set(manifest.items).size !== manifest.items.length)
    throw new Error('duplicate candidate_key in revision manifest');

  const at = `${q(opt.at)}::timestamptz`;
  const out: string[] = [];
  out.push(
    `CREATE TEMP TABLE rev_new (learning_item_id uuid PRIMARY KEY, new_version_id uuid NOT NULL, uk text NOT NULL,
  answers jsonb NOT NULL, gloss text NOT NULL) ON COMMIT DROP`,
  );
  out.push(
    `INSERT INTO rev_new VALUES\n${items
      .map(
        (i) =>
          `(${q(seedIds(i).learningItemId)}, ${q(revisionVersionId(i))}, ${q(i.ukrainian_meaning)}, ${j(i.accepted_answers)}, ${q(i.gloss_uk)})`,
      )
      .join(',\n')}`,
  );
  // Лише ті, де опублікований переклад справді інший (повтор — порожньо).
  out.push(
    `CREATE TEMP TABLE rev_old ON COMMIT DROP AS
SELECT v.content_version_id AS old_version_id, v.learning_item_id, v.version_no, r.new_version_id, r.uk, r.answers, r.gloss
  FROM learning_item_versions v JOIN rev_new r USING (learning_item_id)
 WHERE v.content_status = 'published'
   AND (v.ukrainian_meaning IS DISTINCT FROM r.uk OR v.accepted_answers IS DISTINCT FROM r.answers)`,
  );
  out.push(
    `UPDATE learning_item_versions v SET content_status = 'deprecated'
  FROM rev_old o WHERE v.content_version_id = o.old_version_id`,
  );
  const cols = VERSION_COLUMNS.join(', ');
  const vcols = VERSION_COLUMNS.map((c) => `v.${c}`).join(', ');
  out.push(
    `INSERT INTO learning_item_versions (content_version_id, learning_item_id, version_no, content_status,
  ukrainian_meaning, accepted_answers, source_metadata, publish_override_reason, published_at, created_at, ${cols})
SELECT o.new_version_id, o.learning_item_id,
       (SELECT max(x.version_no) + 1 FROM learning_item_versions x WHERE x.learning_item_id = o.learning_item_id),
       'published', o.uk, o.answers,
       v.source_metadata || jsonb_build_object('gloss_uk', o.gloss, 'revised_from', o.old_version_id::text,
                                               'revision_reason', ${q(manifest.reason)}),
       ${q(manifest.reason)}, ${at}, ${at}, ${vcols}
  FROM rev_old o JOIN learning_item_versions v ON v.content_version_id = o.old_version_id`,
  );
  const copy = (table: string, columns: string, where = '') =>
    `INSERT INTO ${table} (content_version_id, ${columns})
SELECT o.new_version_id, ${columns
      .split(', ')
      .map((c) => `t.${c}`)
      .join(', ')}
  FROM rev_old o JOIN ${table} t ON t.content_version_id = o.old_version_id${where}
ON CONFLICT DO NOTHING`;
  out.push(copy('learning_item_categories', 'category_id'));
  out.push(copy('learning_item_prerequisites', 'prerequisite_learning_item_id, requirement'));
  out.push(copy('learning_item_components', 'component_learning_item_id, slot_key'));
  out.push(
    copy(
      'learning_item_template_configs',
      'evidence_channel, template_id, validator_version, config_json',
    ),
  );
  // Українська озвучка промовляє старий переклад — не копіюється (ТЗ §24.5: медіа лише після перевірки людиною).
  out.push(
    copy('learning_item_version_assets', 'asset_id, role', ` AND t.role <> 'ukrainian_audio'`),
  );

  const digest = createHash('sha256')
    .update(JSON.stringify(items.map((i) => [i.candidate_key, revisionVersionId(i)])))
    .digest('hex');
  out.push(
    `INSERT INTO audit_events (audit_event_id, actor_user_id, action, target_type, target_id, reason_code, occurred_at, metadata)
SELECT ${q(uuidV5(`audit:ops-revise:${opt.target}:${digest}`))}, NULL, 'content.ops_revision_published', 'content_batch', NULL,
  'OPS_SEED_BEFORE_PUBLISHER_TOTP', ${at},
  ${j({ reason: manifest.reason, target: opt.target, items: items.length, content_digest: digest })}
  || jsonb_build_object('revised', (SELECT count(*) FROM rev_old))
WHERE EXISTS (SELECT 1 FROM rev_old)
ON CONFLICT DO NOTHING`,
  );
  return { statements: out, items };
}
