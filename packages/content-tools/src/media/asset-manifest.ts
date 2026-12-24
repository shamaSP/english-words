/** Записи маніфестів медіа (`*.assets.json`, `media-manifest.json` сайту) — спільні для пакетів і черги озвучення. */
import { createHash } from 'node:crypto';
import { PROFILES, profileByVersion, type TtsJob, type TtsResult } from './tts.ts';

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** Uuid v5-подібний стабільний asset_id від вмісту (той самий файл → той самий id). */
export function assetId(kind: string, hash: string): string {
  const h = sha256(`asset:${kind}:${hash}`);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16]!, 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export function audioAsset(j: TtsJob, r: TtsResult, approved: boolean) {
  const p = profileByVersion(j.generation_profile_version) ?? PROFILES[j.locale];
  return {
    asset_id: assetId('audio', r.sha256),
    asset_type: 'audio' as const,
    path: r.object_key,
    sha256: r.sha256,
    license: p.license.dataset_license,
    locale: j.locale,
    input_text: j.input_text,
    text_hash: j.text_hash,
    duration_ms: r.duration_ms,
    bytes: r.bytes,
    provider: p.provider,
    model: p.model,
    voice: p.voice,
    engine_version: p.engine_version,
    generation_profile_version: p.generation_profile_version,
    license_evidence: p.license,
    human_or_tts: 'tts',
    approval_status: approved ? 'approved' : 'qa_required',
  };
}

export interface SiteAsset {
  readonly path: string;
  readonly sha256: string;
  readonly asset_id: string;
  readonly license: string;
}

/** Маніфест сайту накопичується: лише схвалене (Dictionary §8), записи інших пакетів не губляться. */
export function mergeSiteAssets(
  previous: readonly SiteAsset[],
  assets: readonly (SiteAsset & { readonly approval_status: string })[],
): SiteAsset[] {
  const merged = new Map<string, SiteAsset>(previous.map((a) => [a.path, a]));
  for (const a of assets)
    if (a.approval_status === 'approved')
      merged.set(a.path, {
        path: a.path,
        sha256: a.sha256,
        asset_id: a.asset_id,
        license: a.license,
      });
  return [...merged.values()].sort((x, y) => x.path.localeCompare(y.path));
}
