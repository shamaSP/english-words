/**
 * Кроки 8 і 11 для медіа (Dictionary Data Spec v1.0 §6, §7, §12, §14; ТЗ v1.2 §6.6, §24.4, §30).
 * Зводить піктограми й аудіо пакета: статус медіа кожного item, канали IMAGE/AUDIO, покриття категорій блоками з
 * медіа і маніфест assets (формат `asset-audit`: path, sha256, asset_id, license). Відсутнє медіа не блокує item —
 * вимикає лише залежні канали й вправи (Dictionary §7, §14; ТЗ §6.6).
 */
import { MIN_BLOCKS_PER_CATEGORY, maxSemanticBlocks } from '../enrich.ts';
import { sharedPrimaries, type PictogramMatch, type PictogramStatus } from './pictograms.ts';
import { AUDIO_QA, type Locale, type TtsJob, type TtsResult } from './tts.ts';

export interface MediaItemInput {
  readonly key: string;
  readonly english_form: string;
  readonly categories: readonly string[];
  readonly semantic_group: string;
  readonly image_mode: 'direct' | 'scene' | 'none';
  readonly content_status: string;
}

export type AudioStatus = 'approved' | 'qa_required' | 'qa_warning' | 'failed' | 'missing';

export interface MediaItem {
  readonly key: string;
  readonly pictogram: {
    readonly status: PictogramStatus;
    readonly icon: string | null;
    readonly approval: 'proposed' | 'approved' | null;
  };
  readonly audio: Readonly<
    Partial<
      Record<
        Locale,
        { readonly status: AudioStatus; readonly object_key: string | null; readonly note?: string }
      >
    >
  >;
  /** Канали, доступні ПІСЛЯ approve медіа (до approve — жоден не дозволений, §8). */
  readonly channels_if_approved: {
    readonly image: boolean;
    readonly audio_en: boolean;
    readonly audio_uk: boolean;
  };
  readonly warnings: readonly string[];
}

export interface MediaReport {
  readonly report_version: 'media-report-v1';
  readonly batch_id: string;
  readonly items_total: number;
  readonly pictograms: Readonly<Record<string, number>>;
  readonly pictograms_shared: number;
  readonly audio: Readonly<Record<string, Readonly<Record<string, number>>>>;
  /** Схвалено людиною (sha256 файлу збігається зі схваленим). */
  readonly approved: { readonly pictograms: number; readonly audio: number };
  readonly categories: Readonly<
    Record<
      string,
      {
        items: number;
        with_image_and_audio: number;
        blocks_with_image_and_audio: number;
        launchable_with_media: boolean;
      }
    >
  >;
  readonly warnings_by_code: Readonly<Record<string, number>>;
}

const inc = (o: Record<string, number>, k: string) => (o[k] = (o[k] ?? 0) + 1);

export function buildMediaReport(input: {
  batch_id: string;
  items: readonly MediaItemInput[];
  categories: readonly string[];
  matches: readonly PictogramMatch[];
  jobs: readonly TtsJob[];
  results: readonly TtsResult[];
  /** icon → sha256 нормалізованого SVG */
  pictogramSha?: Readonly<Record<string, string>>;
  /** sha256 файлів, схвалених людиною (`*.media-approvals.json`) */
  approvedSha?: ReadonlySet<string>;
}): { items: MediaItem[]; report: MediaReport } {
  const approvedSha = input.approvedSha ?? new Set<string>();
  const picSha = input.pictogramSha ?? {};
  let approvedPics = 0;
  let approvedAudio = 0;
  const matchBy = new Map(input.matches.map((m) => [m.key, m]));
  const resultBy = new Map(input.results.map((r) => [r.text_hash, r]));
  const shared = sharedPrimaries(input.matches);
  const sharedKeys = new Map<string, string>();
  for (const [icon, keys] of shared) for (const k of keys) sharedKeys.set(k, icon);

  const audioBy = new Map<
    string,
    Partial<Record<Locale, { status: AudioStatus; object_key: string | null; note?: string }>>
  >();
  const audioStats: Record<string, Record<string, number>> = {};
  for (const j of input.jobs) {
    const r = resultBy.get(j.text_hash);
    let status: AudioStatus = 'missing';
    let note: string | undefined;
    if (r?.status === 'failed') status = 'failed';
    else if (r?.status === 'generated' && approvedSha.has(r.sha256)) {
      status = 'approved';
      approvedAudio++;
    } else if (r?.status === 'generated') {
      const span = r.speech_span_ms ?? 0;
      const segs = r.speech_segments ?? 1;
      const words = j.input_text.trim().split(/\s+/).length;
      const bad =
        r.duration_ms < AUDIO_QA.duration_ms.min ||
        r.duration_ms > AUDIO_QA.duration_ms.max ||
        span > AUDIO_QA.max_speech_span_ms[j.locale] ||
        segs > words + AUDIO_QA.max_extra_segments - 1;
      status = bad ? 'qa_warning' : 'qa_required';
      if (bad) note = `тривалість ${r.duration_ms} мс, мовлення ${span} мс, сегментів ${segs}`;
    }
    inc((audioStats[j.locale] ??= {}), status);
    for (const k of j.item_keys) {
      const a = audioBy.get(k) ?? {};
      // en-US: кілька варіантів на item — достатньо, щоб усі були; показуємо найгірший.
      const prev = a[j.locale];
      if (!prev || prev.status === 'approved' || prev.status === 'qa_required')
        a[j.locale] = { status, object_key: r?.object_key ?? null, ...(note ? { note } : {}) };
      audioBy.set(k, a);
    }
  }

  const warnings: Record<string, number> = {};
  const items: MediaItem[] = input.items.map((it) => {
    const m = matchBy.get(it.key);
    const audio = audioBy.get(it.key) ?? {};
    const w: string[] = [];
    if (m?.status === 'missing_custom_required') w.push('missing_pictogram');
    if (m?.status === 'ambiguous') w.push('ambiguous_pictogram');
    if (sharedKeys.has(it.key)) w.push(`shared_pictogram:${sharedKeys.get(it.key)}`);
    for (const [loc, a] of Object.entries(audio)) {
      if (a.status === 'missing') w.push(`missing_audio:${loc}`);
      if (a.status === 'failed') w.push(`audio_failed:${loc}`);
      if (a.status === 'qa_warning') w.push(`audio_suspicious:${loc}`);
    }
    for (const x of w) inc(warnings, x.split(':')[0]!);
    const ok = (s?: AudioStatus) => s === 'approved' || s === 'qa_required' || s === 'qa_warning';
    const sha = m?.primary ? picSha[m.primary] : undefined;
    const picApproved = !!sha && approvedSha.has(sha);
    if (picApproved) approvedPics++;
    return {
      key: it.key,
      pictogram: {
        status: m?.status ?? 'missing_custom_required',
        icon: m?.primary ?? null,
        approval: m?.primary ? (picApproved ? 'approved' : 'proposed') : null,
      },
      audio,
      channels_if_approved: {
        image: m?.status === 'proposed',
        audio_en: ok(audio['en-GB']?.status),
        audio_uk: ok(audio['uk-UA']?.status),
      },
      warnings: w,
    };
  });

  const pictograms: Record<string, number> = {};
  for (const m of input.matches) inc(pictograms, m.status);

  const valid = input.items.filter((i) => i.content_status === 'needs_review');
  const mediaBy = new Map(items.map((i) => [i.key, i]));
  const categories: Record<string, MediaReport['categories'][string]> = {};
  for (const c of input.categories) {
    const inCat = valid.filter((i) => i.categories.includes(c));
    const withMedia = inCat.filter((i) => {
      const ch = mediaBy.get(i.key)!.channels_if_approved;
      return ch.image && ch.audio_en;
    });
    const groups: Record<string, number> = {};
    for (const i of withMedia) inc(groups, i.semantic_group);
    const blocks = maxSemanticBlocks(Object.values(groups));
    categories[c] = {
      items: inCat.length,
      with_image_and_audio: withMedia.length,
      blocks_with_image_and_audio: blocks,
      launchable_with_media: blocks >= MIN_BLOCKS_PER_CATEGORY,
    };
  }

  return {
    items,
    report: {
      report_version: 'media-report-v1',
      batch_id: input.batch_id,
      items_total: input.items.length,
      pictograms,
      pictograms_shared: shared.size,
      audio: audioStats,
      // Затверджує лише людина (Dictionary §8, §13): рахуємо лише файли зі схваленим sha256.
      approved: { pictograms: approvedPics, audio: approvedAudio },
      categories,
      warnings_by_code: Object.fromEntries(
        Object.entries(warnings).sort(([a], [b]) => a.localeCompare(b)),
      ),
    },
  };
}
