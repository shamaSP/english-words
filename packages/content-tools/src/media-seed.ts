/**
 * Службове прив'язування медіа пакета (pen-піктограми, озвучка Gemini) до вже завантажених версій слів —
 * Dictionary Data Spec v1.0 §6–7, §9 кроки 6–7 → 10; ТЗ v1.2 §6.5–6.6, §24.4. Схема — Arch v1.4 App E, без змін.
 *
 * Версії слів створює `seed-stage1.ts` (службове завантаження, власник 11.11.2026). Тут — лише `content_assets`
 * і `learning_item_version_assets` для тих самих `content_version_id` (`seedIds()`), як домовлено між зонами.
 *
 * Безпека:
 * - за замовчуванням прив'язуються ЛИШЕ файли зі статусом `approved` у `*.assets.json` (рішення людини, прив'язане до
 *   sha256). Неперевірене медіа в продукт не потрапляє (Dictionary §8, §13; ТЗ §24.5);
 * - SQL ідемпотентний (детерміновані id, ON CONFLICT DO NOTHING); версія, якої немає в БД, пропускається;
 * - кожен запуск пише `audit_events` з причиною (як і `seed-stage1.ts`).
 *
 * Ролі (назви полів ТЗ §6.5): `image_primary` (image_assets), `audio` (audio_assets; locale — у
 * content_assets.locale), `ukrainian_audio` (ukrainian_audio_asset_id).
 */
import { createHash } from 'node:crypto';
import type { EnrichedItem } from './enrich.ts';
import { seedIds, uuidV5 } from './seed-stage1.ts';

export interface ManifestAsset {
  readonly asset_id: string;
  readonly asset_type: 'image' | 'audio';
  readonly path: string;
  readonly sha256: string;
  readonly license: string;
  readonly approval_status: string;
  readonly locale?: string;
  readonly icon_name?: string;
  readonly source_url?: string;
  readonly author?: string;
  readonly license_evidence?: unknown;
  readonly [k: string]: unknown;
}

export interface MediaLink {
  readonly key: string;
  readonly pictogram?: { readonly icon: string | null };
  readonly audio: Readonly<Record<string, { readonly object_key: string | null } | undefined>>;
}

export interface MediaSeedOptions {
  readonly at: string;
  readonly reason: string;
  readonly target: string;
  /** Лише для тестових гілок БД: прив'язати й неперевірене медіа. */
  readonly includeUnapproved?: boolean;
}

export interface MediaSeedSummary {
  readonly assets: number;
  readonly links: {
    readonly image_primary: number;
    readonly audio: number;
    readonly ukrainian_audio: number;
  };
  readonly skipped_unapproved: number;
}

const q = (s: string | null | undefined) =>
  s == null ? 'NULL' : `'${String(s).replace(/'/g, "''")}'`;
const j = (v: unknown) => `${q(JSON.stringify(v))}::jsonb`;

/** Записи файлів у `content_assets`; повтор безпечний (id — від вмісту файлу). */
export function contentAssetsInsert(
  assets: readonly { readonly asset: ManifestAsset; readonly alt: string | null }[],
  at: string,
): string {
  return `INSERT INTO content_assets (asset_id, asset_type, storage_key, access_mode, locale, source_url, author_text, license_type, license_evidence, alt_text, metadata, created_at) VALUES\n${assets
    .map(({ asset: a, alt }) => {
      const {
        asset_id,
        asset_type,
        path,
        license,
        locale,
        source_url,
        author,
        license_evidence,
        approval_status,
        ...rest
      } = a;
      const evidence =
        typeof license_evidence === 'string'
          ? { document: license_evidence }
          : (license_evidence ?? {});
      return `(${q(asset_id)}, ${q(asset_type)}, ${q(path)}, 'public', ${q(locale ?? null)}, ${q(source_url ?? null)}, ${q(author ?? null)}, ${q(license)}, ${j(evidence)}, ${q(alt)}, ${j({ ...rest, approval_status })}, ${q(at)})`;
    })
    .join(',\n')}\nON CONFLICT DO NOTHING`;
}

export function mediaSeedStatements(
  items: readonly EnrichedItem[],
  media: readonly MediaLink[],
  manifest: readonly ManifestAsset[],
  opt: MediaSeedOptions,
): { statements: string[]; summary: MediaSeedSummary } {
  if (!opt.reason.trim()) throw new Error('media-seed: reason is required (audit)');
  const ok = (a: ManifestAsset) => opt.includeUnapproved || a.approval_status === 'approved';
  const byPath = new Map(manifest.map((a) => [a.path, a]));
  const byIcon = new Map(
    manifest.filter((a) => a.asset_type === 'image').map((a) => [`pen:${a.icon_name}`, a]),
  );
  const mediaBy = new Map(media.map((m) => [m.key, m]));
  const used = new Map<string, { asset: ManifestAsset; alt: string | null }>();
  const links: [string, ManifestAsset, string][] = [];
  let skipped = 0;
  for (const it of items) {
    const m = mediaBy.get(it.candidate_key);
    if (!m) continue;
    const { contentVersionId } = seedIds(it);
    const add = (a: ManifestAsset | undefined, role: string, alt: string | null) => {
      if (!a) return;
      if (!ok(a)) {
        skipped++;
        return;
      }
      if (!used.has(a.path)) used.set(a.path, { asset: a, alt });
      links.push([contentVersionId, a, role]);
    };
    add(
      m.pictogram?.icon ? byIcon.get(m.pictogram.icon) : undefined,
      'image_primary',
      it.english_form,
    );
    for (const [loc, a] of Object.entries(m.audio))
      add(
        a?.object_key ? byPath.get(a.object_key) : undefined,
        loc === 'uk-UA' ? 'ukrainian_audio' : 'audio',
        null,
      );
  }
  const at = q(opt.at);
  const out: string[] = [];
  const assets = [...used.values()].sort((x, y) => x.asset.path.localeCompare(y.asset.path));
  if (assets.length) out.push(contentAssetsInsert(assets, opt.at));
  if (links.length)
    out.push(
      `INSERT INTO learning_item_version_assets (content_version_id, asset_id, role)\nSELECT v.id::uuid, v.asset::uuid, v.role FROM (VALUES\n${links
        .map(([v, a, role]) => `(${q(v)}, ${q(a.asset_id)}, ${q(role)})`)
        .join(
          ',\n',
        )}\n) AS v(id, asset, role)\nWHERE EXISTS (SELECT 1 FROM learning_item_versions x WHERE x.content_version_id = v.id::uuid)\nON CONFLICT DO NOTHING`,
    );
  const digest = createHash('sha256')
    .update(JSON.stringify(links.map(([v, a, r]) => [v, a.sha256, r])))
    .digest('hex');
  const count = (r: string) => links.filter((l) => l[2] === r).length;
  const summary: MediaSeedSummary = {
    assets: assets.length,
    links: {
      image_primary: count('image_primary'),
      audio: count('audio'),
      ukrainian_audio: count('ukrainian_audio'),
    },
    skipped_unapproved: skipped,
  };
  out.push(
    `INSERT INTO audit_events (audit_event_id, actor_user_id, action, target_type, target_id, reason_code, occurred_at, metadata)
VALUES (${q(uuidV5(`audit:ops-media-seed:${opt.target}:${digest}`))}, NULL, 'content.ops_seed_media', 'content_batch', NULL,
  'OPS_SEED_BEFORE_PUBLISHER_TOTP', ${at}, ${j({ reason: opt.reason, target: opt.target, include_unapproved: !!opt.includeUnapproved, content_digest: digest, ...summary })})
ON CONFLICT DO NOTHING`,
  );
  return { statements: out, summary };
}
