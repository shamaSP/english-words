/**
 * Черга озвучення (ERRATA E-37; docs/CLASS_WORD_LISTS_PLAN.md C5; Dictionary Data Spec v1.0 §7–8, §11; D-24, D-25).
 * Черга — це стан бази: опубліковане слово без озвучки en-GB. Кроки: вивантаження (`voicingQueueSql`) → план синтезу
 * (`planVoicing`) → `gemini_tts.py` → прослуховування людиною → Deploy файлів → прив'язка (`voicingAttachStatements`).
 * Звук прив'язується за написанням, тож одне озвучення дістається всім класам і базі, де є це слово.
 */
import { createHash } from 'node:crypto';
import { approvedVoiceSql, HETERONYMS, isHeteronymSql } from '@ew/db/queries/voicing';
import { contentAssetsInsert, type ManifestAsset } from './media-seed.ts';
import { planTts, type TtsJob } from './media/tts.ts';
import { uuidV5 } from './seed-stage1.ts';

/** Рядок черги. Ні класу, ні викладача: файл потрапляє в публічний репозиторій. */
export interface QueueRow {
  readonly english_form: string;
  /** Є у списку хоча б одного активного класу — такі слова озвучуються першими. */
  readonly in_class: boolean;
  /** Пишеться як інше слово з іншою вимовою (use, lead): озвучує людина окремо. */
  readonly heteronym: boolean;
  /** Схвалений файл уже є в базі, бракує лише прив'язки (`voicing:attach-sql`) — синтез не потрібен. */
  readonly voice_ready: boolean;
}

const HAS_VOICE_SQL = (alias: string, extra = '') => `EXISTS (
    SELECT 1 FROM learning_item_version_assets la JOIN content_assets ca ON ca.asset_id = la.asset_id
     WHERE la.content_version_id = ${alias}.content_version_id AND la.role = 'audio' AND ca.locale = 'en-GB'${extra})`;

/** Лише читання: один рядок jsonb `queue` — масив QueueRow, слова класів першими. */
export const voicingQueueSql =
  (): string => `SELECT COALESCE(jsonb_agg(to_jsonb(q) ORDER BY q.in_class DESC, lower(q.english_form), q.english_form), '[]'::jsonb) AS queue
FROM (
  SELECT v.english_form,
         bool_or(EXISTS (
           SELECT 1 FROM learning_item_categories lc
             JOIN class_category_selections cs ON cs.category_id = lc.category_id AND cs.active
             JOIN classes k ON k.class_id = cs.class_id AND k.status = 'active' AND k.deleted_at IS NULL
            WHERE lc.content_version_id = v.content_version_id)) AS in_class,
         ${isHeteronymSql('v.english_form')} AS heteronym,
         ${approvedVoiceSql('v.english_form')} IS NOT NULL AS voice_ready
    FROM learning_item_versions v
    JOIN learning_items i ON i.learning_item_id = v.learning_item_id AND i.active
   WHERE v.content_status = 'published' AND NOT ${HAS_VOICE_SQL('v')}
   GROUP BY v.english_form
) q
-- Власне слово, яке викладач прибрав зі списку, ніхто не вчить: озвучувати його не треба.
WHERE q.in_class OR EXISTS (
  SELECT 1 FROM learning_item_versions b
   WHERE b.english_form = q.english_form AND b.content_status = 'published'
     AND b.source_metadata->>'owner_class_id' IS NULL)`;

export interface VoicingPlan {
  readonly jobs: TtsJob[];
  /** Озвучити за написанням не можна — потрібна людина. */
  readonly heteronyms: string[];
  /** Схвалений файл уже в базі: досить `attach-sql`. */
  readonly ready_to_attach: string[];
  /** Файл синтезовано раніше, але до слова він не дійшов: ще не прослухано або не прив'язано. */
  readonly generated_earlier: string[];
}

/** План синтезу en-GB (лише англійська — власник 26.11). `generated` — text_hash уже синтезованих файлів репозиторію. */
export function planVoicing(
  rows: readonly QueueRow[],
  generated: ReadonlySet<string>,
  limit = Infinity,
): VoicingPlan {
  const heteronyms: string[] = [];
  const ready_to_attach: string[] = [];
  const generated_earlier: string[] = [];
  const jobs: TtsJob[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    if (r.heteronym || HETERONYMS.includes(r.english_form.trim().toLowerCase())) {
      heteronyms.push(r.english_form);
      continue;
    }
    const [job] = planTts([
      {
        key: `ew:voicing:${r.english_form}`,
        english_form: r.english_form,
        ukrainian_meaning: '',
        accepted_answers: [],
      },
    ]).filter((x) => x.locale === 'en-GB');
    if (r.voice_ready) ready_to_attach.push(r.english_form);
    else if (generated.has(job!.text_hash)) generated_earlier.push(r.english_form);
    else if (!seen.has(job!.text_hash) && jobs.length < limit) {
      seen.add(job!.text_hash);
      jobs.push(job!);
    }
  }
  return { jobs, heteronyms, ready_to_attach, generated_earlier };
}

export interface AttachOptions {
  readonly at: string;
  readonly reason: string;
  readonly target: string;
}

/**
 * Прив'язує схвалену озвучку en-GB до кожного опублікованого слова з таким написанням, у якого звуку немає, і замінює
 * тимчасовий голос Piper на Gemini (D-24): старий зв'язок прибирається тим самим оператором, тож слово не лишається ні
 * без голосу, ні з двома. Озвучене голосом Gemini не змінюється. Повтор нічого не робить. Останній оператор повертає
 * підсумок. Файли мають бути вже на сайті (Deploy), інакше учень отримає 404 замість звуку.
 */
export function voicingAttachStatements(
  manifest: readonly ManifestAsset[],
  opt: AttachOptions,
): { statements: string[]; approved: number } {
  if (!opt.reason.trim()) throw new Error('voicing: reason is required (audit)');
  const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
  const assets = [
    ...new Map(
      manifest
        .filter(
          (a) =>
            a.asset_type === 'audio' &&
            a.locale === 'en-GB' &&
            a.provider === 'gemini' &&
            a.approval_status === 'approved',
        )
        .map((a) => [a.path, { asset: a, alt: null }] as const),
    ).values(),
  ].sort((x, y) => x.asset.path.localeCompare(y.asset.path));
  const statements = assets.length ? [contentAssetsInsert(assets, opt.at)] : [];
  const auditId = uuidV5(
    `audit:voicing:${opt.target}:${opt.at}:${createHash('sha256').update(opt.reason).digest('hex')}`,
  );
  const piper = ` AND ca.metadata->>'provider' = 'piper'`;
  const other = ` AND ca.metadata->>'provider' IS DISTINCT FROM 'piper'`;
  statements.push(`WITH cand AS (
  SELECT v.content_version_id, ${HAS_VOICE_SQL('v', piper)} AS has_piper, ${HAS_VOICE_SQL('v', other)} AS has_voice,
         CASE WHEN NOT ${HAS_VOICE_SQL('v', other)} THEN ${approvedVoiceSql('v.english_form')} END AS asset_id
    FROM learning_item_versions v
    JOIN learning_items i ON i.learning_item_id = v.learning_item_id AND i.active
   WHERE v.content_status = 'published'),
pick AS (
  SELECT c.* FROM cand c JOIN content_assets a ON a.asset_id = c.asset_id
   WHERE NOT c.has_voice AND (NOT c.has_piper OR a.metadata->>'provider' = 'gemini')),
del AS (
  DELETE FROM learning_item_version_assets la USING content_assets ca, cand c
   WHERE ca.asset_id = la.asset_id AND c.content_version_id = la.content_version_id AND la.role = 'audio'
     AND ca.locale = 'en-GB'${piper}
     AND (c.has_voice OR EXISTS (SELECT 1 FROM pick p WHERE p.content_version_id = c.content_version_id))
  RETURNING la.content_version_id, la.asset_id),
ins AS (
  INSERT INTO learning_item_version_assets (content_version_id, asset_id, role)
  SELECT content_version_id, asset_id, 'audio' FROM pick
  ON CONFLICT DO NOTHING RETURNING content_version_id, asset_id),
res AS (
  SELECT jsonb_build_object('reason', ${q(opt.reason)}, 'target', ${q(opt.target)},
           'attached', (SELECT count(*) FROM ins), 'replaced', (SELECT count(*) FROM del),
           'attached_links', (SELECT COALESCE(jsonb_agg(to_jsonb(ins)), '[]'::jsonb) FROM ins),
           'removed_links', (SELECT COALESCE(jsonb_agg(to_jsonb(del)), '[]'::jsonb) FROM del)) AS body),
au AS (
  INSERT INTO audit_events (audit_event_id, actor_user_id, action, target_type, target_id, reason_code, occurred_at, metadata)
  SELECT ${q(auditId)}, NULL, 'content.ops_attach_voice', 'content_batch', NULL, 'OPS_SEED_BEFORE_PUBLISHER_TOTP',
         ${q(opt.at)}, body FROM res WHERE (body->>'attached')::int + (body->>'replaced')::int > 0
  ON CONFLICT DO NOTHING RETURNING 1)
SELECT body->'attached' AS attached, body->'replaced' AS replaced FROM res`);
  return { statements, approved: assets.length };
}

/** Сторінка прослуховування: кожне слово — програвач і «добре / погано»; рішення копіюється як JSON для `approve`. */
export function voicingReviewPage(
  name: string,
  items: readonly { readonly text: string; readonly sha256: string; readonly audio: string }[],
): string {
  const data = JSON.stringify(items).replace(/</g, '\\u003c');
  const id = JSON.stringify(name).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="uk"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Прослухати озвучку</title>
<style>body{font:18px/1.5 system-ui,sans-serif;max-width:720px;margin:0 auto;padding:16px}
li{display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;padding:12px 0;border-bottom:1px solid #ccc}
ul{padding:0}b{min-width:180px}button{font-size:18px;min-height:44px}textarea{width:100%;height:120px}</style>
<h1>Прослухати озвучку</h1>
<p>Прослухайте кожне слово й позначте «добре» або «погано». На сайт потраплять лише слова з позначкою «добре».</p>
<ul id="list"></ul><p id="left"></p><button id="copy">Показати рішення</button><textarea id="out" readonly hidden></textarea>
<script>
const items=${data},name=${id},key='voicing:'+name;let marks={};try{marks=JSON.parse(localStorage.getItem(key))||{}}catch{}
const left=()=>{document.getElementById('left').textContent='Без позначки: '+items.filter(i=>!marks[i.sha256]).length};
for(const i of items){const li=document.createElement('li'),b=document.createElement('b'),a=document.createElement('audio');
b.textContent=i.text;a.controls=true;a.src=i.audio;li.append(b,a);
for(const [v,t] of [['ok','добре'],['bad','погано']]){const l=document.createElement('label'),r=document.createElement('input');
r.type='radio';r.name=i.sha256;r.checked=marks[i.sha256]===v;r.onchange=()=>{marks[i.sha256]=v;try{localStorage.setItem(key,JSON.stringify(marks))}catch{}left()};
l.append(r,' '+t);li.append(l)}document.getElementById('list').append(li)}
left();document.getElementById('copy').onclick=()=>{const o=document.getElementById('out');o.hidden=false;
o.value=JSON.stringify({schema:'voicing-marks-v1',name,marks});o.select()};
</script></html>
`;
}
