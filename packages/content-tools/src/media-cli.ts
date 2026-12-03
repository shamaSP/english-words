#!/usr/bin/env node
/**
 * Кроки 6–7 (+ звіт) pipeline для пакета збагачення (Dictionary Data Spec v1.0 §9, §11).
 *
 *   node --experimental-strip-types media-cli.ts <pictograms|audio:plan|report|all>
 *        [--batch content/enrichment/stage1/batch-001.enriched.json] [--check]
 *
 * pictograms  — pen-піктограми (`content/pictograms/pen/svg`, рендер pen-cli) → content/assets/media/pictograms/<sha16>.svg
 * audio:plan  — план TTS (en-GB, en-US, uk-UA); синтез робить `scripts/gemini_tts.py` (GitHub Actions `tts-gemini.yml`)
 * report      — статус медіа кожного item, покриття категорій, маніфест assets
 * review      — HTML-сторінка перегляду медіа `<batch>.media-review.html` (не в git; не входить у `all`)
 * --check     — нічого не пише; код 2, якщо згенеровані файли застаріли (детермінованість у CI, §11.1)
 * Ніщо не публікується й не пишеться в БД.
 */
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import type { EnrichedItem, Taxonomy } from './enrich.ts';
import { buildMediaReport, type MediaItem, type MediaReport } from './media/media-report.ts';
import { buildMediaReviewPage } from './media/review-page.ts';
import { checkPenSvg, PEN_RENDERER_VERSION } from './media/pen.ts';
import {
  MATCHER_VERSION,
  matchPictograms,
  PEN_PREFIX,
  penFileName,
  type PictogramMatch,
} from './media/pictograms.ts';
import {
  PROFILES,
  piperProfile,
  planTts,
  profileByVersion,
  type TtsJob,
  type TtsResult,
} from './media/tts.ts';

const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = join(pkgRoot, '../..');
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    batch: { type: 'string', default: 'content/enrichment/stage1/batch-001.enriched.json' },
    check: { type: 'boolean', default: false },
    /** approve: хто схвалив і дослівне формулювання рішення */
    by: { type: 'string' },
    quote: { type: 'string' },
    /** approve: стан сторінки перегляду (позначки «добре/погано» по кожному слову) — схвалюються лише «добре» */
    from: { type: 'string' },
    /** audio:plan: без uk-UA (рішення власника 18.11.2026: українська озвучка в проєкті не використовується) */
    'no-uk-audio': { type: 'boolean', default: false },
    /** Безкоштовний голос Piper для en-GB (власник 26.11 20:57); з ним українського аудіо немає. */
    'piper-voice': { type: 'string' },
  },
});
const step = positionals[0] ?? 'all';
const batchPath = join(root, values.batch!);
const base = batchPath.replace(/\.enriched\.json$/, '');
const mediaRoot = join(root, 'content/assets');
const penDir = join(root, 'content/pictograms/pen/svg');

/** SVG pen-піктограми (`pen:<english_form>`); перевіряє інваріанти DS §9A. */
const iconSvg = async (name: string) => {
  const svg = await readFile(join(penDir, penFileName(name.slice(PEN_PREFIX.length))), 'utf8');
  return { svg, problems: checkPenSvg(svg) };
};

const sha256 = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
const readJson = async <T>(p: string): Promise<T> => JSON.parse(await readFile(p, 'utf8')) as T;
const json = (d: unknown) => JSON.stringify(d, null, 2) + '\n';

let stale = 0;
async function emit(path: string, text: string) {
  if (values.check) {
    const current = await readFile(path, 'utf8').catch(() => null);
    if (current !== text) {
      stale++;
      console.error(`stale: ${relative(root, path)} — run pnpm --filter @ew/content-tools media`);
    }
    return;
  }
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}

/** Uuid v5-подібний стабільний asset_id від вмісту (той самий файл → той самий id). */
const assetId = (kind: string, hash: string) => {
  const h = sha256(`asset:${kind}:${hash}`);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16]!, 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

const items = await readJson<EnrichedItem[]>(batchPath);
const keyed = items.map((i) => ({ ...i, key: i.candidate_key }));
const batchId = items[0]?.source_trace.batch_id ?? 'unknown';

async function pictograms() {
  const available = new Set(
    (await readdir(penDir)).filter((f) => f.endsWith('.svg')).map((f) => f.slice(0, -4)),
  );
  const matches = matchPictograms(keyed, available);
  const svgs: Record<string, { path: string; sha256: string }> = {};
  const problems: Record<string, string[]> = {};
  for (const icon of [
    ...new Set(matches.map((m) => m.primary).filter((x): x is string => !!x)),
  ].sort()) {
    const { svg, problems: p } = await iconSvg(icon);
    if (p.length) problems[icon] = p;
    const hash = sha256(svg);
    const path = `media/pictograms/${hash.slice(0, 16)}.svg`;
    svgs[icon] = { path, sha256: hash };
    await emit(join(mediaRoot, path), svg);
  }
  await emit(
    `${base}.pictograms.json`,
    json({
      matcher_version: MATCHER_VERSION,
      renderer_version: PEN_RENDERER_VERSION,
      svgs,
      matches,
    }),
  );
  const by: Record<string, number> = {};
  for (const m of matches) by[m.status] = (by[m.status] ?? 0) + 1;
  console.log(
    json({
      step: 'pictograms',
      by_status: by,
      staged_svg: Object.keys(svgs).length,
      svg_problems: problems,
    }),
  );
  if (Object.keys(problems).length) process.exitCode = 2;
}

async function audioPlan() {
  // Явні наголоси для uk-UA (вимога власника 06.11.2026; перевірено на зразках 10.11.2026).
  const stress = await readJson<{ words: Record<string, string> }>(
    join(root, 'content/enrichment/stage1/uk-stress.json'),
  );
  const piper = values['piper-voice'];
  const profiles = piper ? { ...PROFILES, 'en-GB': piperProfile(piper) } : PROFILES;
  const jobs = planTts(keyed, profiles, stress.words).filter((j) =>
    piper ? j.locale === 'en-GB' : !(values['no-uk-audio'] && j.locale === 'uk-UA'),
  );
  await emit(`${base}.tts-plan.json`, json(jobs));
  const by: Record<string, number> = {};
  for (const j of jobs) by[j.locale] = (by[j.locale] ?? 0) + 1;
  console.log(json({ step: 'audio:plan', jobs_by_locale: by }));
}

async function report() {
  const pics = await readJson<{
    renderer_version: string;
    svgs: Record<string, { path: string; sha256: string }>;
    matches: PictogramMatch[];
  }>(`${base}.pictograms.json`);
  const jobs = await readJson<TtsJob[]>(`${base}.tts-plan.json`);
  const results = await readJson<TtsResult[]>(`${base}.tts-results.json`).catch(
    () => [] as TtsResult[],
  );
  const taxonomy = await readJson<Taxonomy>(join(root, 'content/taxonomy/categories.v1.json'));
  const approvals = await readJson<{ assets: { sha256: string }[] }>(
    `${base}.media-approvals.json`,
  ).catch(() => ({ assets: [] }));
  const approvedSha = new Set(approvals.assets.map((a) => a.sha256));
  const { items: media, report } = buildMediaReport({
    batch_id: batchId,
    items: keyed,
    categories: taxonomy.categories.map((c) => c.slug),
    matches: pics.matches,
    jobs,
    results,
    pictogramSha: Object.fromEntries(Object.entries(pics.svgs).map(([k, v]) => [k, v.sha256])),
    approvedSha,
  });
  await emit(`${base}.media.json`, json({ report, items: media }));

  // Маніфест у форматі asset-audit (path, sha256, asset_id, license) + метадані ліцензії (ТЗ §24.4, Dictionary §6–7).
  const used = new Set(pics.matches.map((m) => m.primary).filter(Boolean));
  const assets: unknown[] = Object.entries(pics.svgs)
    .filter(([icon]) => used.has(icon))
    .map(([icon, s]) => {
      const name = icon.slice(PEN_PREFIX.length);
      return {
        asset_id: assetId('image', s.sha256),
        asset_type: 'image',
        path: s.path,
        sha256: s.sha256,
        license: 'project-owned',
        source: 'pen',
        icon_name: name,
        source_version: pics.renderer_version,
        source_url: `content/pictograms/pen/svg/${penFileName(name)}`,
        license_evidence: 'content/pictograms/pen/README.md',
        author: 'content pipeline (claude-opus-5-5), 2026-11-06',
        approval_status: approvedSha.has(s.sha256) ? 'approved' : 'proposed',
      };
    });
  const resultBy = new Map(results.map((r) => [r.text_hash, r]));
  for (const j of jobs) {
    const r = resultBy.get(j.text_hash);
    if (r?.status !== 'generated') continue;
    const p = profileByVersion(j.generation_profile_version) ?? PROFILES[j.locale];
    assets.push({
      asset_id: assetId('audio', r.sha256),
      asset_type: 'audio',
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
      approval_status: approvedSha.has(r.sha256) ? 'approved' : 'qa_required',
    });
  }
  await emit(`${base}.assets.json`, json({ batch_id: batchId, assets }));

  // Маніфест статики сайту (ADR-0005, asset-audit): лише СХВАЛЕНЕ медіа потрапляє в реліз (`/media/…`);
  // файли копіює з `content/assets` збірка student-web (vite-плагін media-from-content).
  type Published = {
    path: string;
    sha256: string;
    asset_id: string;
    license: string;
    approval_status: string;
  };
  // Маніфест накопичується між пакетами: записи інших пакетів не губляться (batch-002 не стирає batch-001).
  const manifestPath = join(root, 'apps/student-web/media-manifest.json');
  type ManifestAsset = { path: string; sha256: string; asset_id: string; license: string };
  const previous = await readJson<{ assets: ManifestAsset[] }>(manifestPath).catch(() => ({
    assets: [] as ManifestAsset[],
  }));
  const merged = new Map<string, ManifestAsset>(previous.assets.map((a) => [a.path, a]));
  for (const a of assets as Published[])
    if (a.approval_status === 'approved')
      merged.set(a.path, {
        path: a.path,
        sha256: a.sha256,
        asset_id: a.asset_id,
        license: a.license,
      });
  await emit(
    manifestPath,
    json({
      source: 'content/assets',
      assets: [...merged.values()].sort((x, y) => x.path.localeCompare(y.path)),
    }),
  );
  console.log(json({ step: 'report', ...report }));
}

async function review() {
  const pics = await readJson<{ matches: PictogramMatch[] }>(`${base}.pictograms.json`);
  const { report, items: media } = await readJson<{ report: MediaReport; items: MediaItem[] }>(
    `${base}.media.json`,
  );
  const taxonomy = await readJson<Taxonomy>(join(root, 'content/taxonomy/categories.v1.json'));
  const svgs: Record<string, string> = {};
  for (const m of pics.matches)
    for (const name of [m.primary, ...m.candidates.map((c) => c.icon)].filter(
      (x): x is string => !!x,
    ))
      svgs[name] ??= (await iconSvg(name)).svg;
  const audio: Record<string, string> = {};
  for (const m of media)
    for (const a of Object.values(m.audio))
      if (a?.object_key && !audio[a.object_key]) {
        // ще не синтезовано (квота TTS) — у перегляді без програвача
        const buf = await readFile(join(mediaRoot, a.object_key)).catch(() => null);
        if (buf) audio[a.object_key] = `data:audio/mpeg;base64,${buf.toString('base64')}`;
      }
  const html = buildMediaReviewPage({
    batch_id: batchId,
    items: items.map((i) => ({
      key: i.candidate_key,
      en: i.english_form,
      uk: i.ukrainian_meaning,
      gloss: i.gloss_uk,
      categories: i.categories,
      image_mode: i.image_mode,
      answers_uk: i.accepted_answers.filter((a) => a.lang === 'uk').map((a) => a.value),
      answers_en: i.accepted_answers.filter((a) => a.lang === 'en').map((a) => a.value),
      group: i.semantic_group,
    })),
    categoryNames: Object.fromEntries(taxonomy.categories.map((c) => [c.slug, c.name_uk])),
    matches: pics.matches,
    media,
    report,
    svgs,
    audio,
  });
  const out = `${base}.media-review.html`;
  if (!values.check) await writeFile(out, html);
  console.log(json({ step: 'review', file: relative(root, out), bytes: html.length }));
}

/**
 * Фіксує рішення людини про медіа (Dictionary §8, §13; ТЗ §24.5). Схвалення прив'язане до sha256 кожного файлу:
 * змінений або новий файл знову потребує перегляду. Автор медіа — pipeline, рецензент — людина (four-eyes, ТЗ §6.7).
 * Не входить в `all` і не перегенеровується — це запис рішення, а не похідний файл.
 */
async function approve() {
  if (!values.by || !values.quote)
    throw new Error('approve: потрібні --by і --quote (дослівне рішення)');
  const manifest = await readJson<{
    assets: { asset_type: string; path: string; sha256: string; approval_status: string }[];
  }>(`${base}.assets.json`);
  let chosen = manifest.assets;
  let scope =
    'Усі запропоновані піктограми та все згенероване аудіо пакета на момент рішення (sha256 нижче).';
  if (values.from) {
    // Поштучно зі сторінки перегляду: файл схвалено, якщо його позначено «добре» хоча б в одному слові й ніде —
    // «погано» (одна піктограма може належати кільком словам).
    type Marks = Record<string, string | boolean | undefined>;
    const raw = await readJson<{
      state?: { items: Record<string, Marks> };
      items?: Record<string, Marks>;
    }>(join(root, values.from));
    const marks = raw.state?.items ?? raw.items ?? {};
    const { items: media } = await readJson<{ items: MediaItem[] }>(`${base}.media.json`);
    const pics = await readJson<{ svgs: Record<string, { path: string }> }>(
      `${base}.pictograms.json`,
    );
    const verdict = new Map<string, boolean>();
    const mark = (path: string | undefined | null, v: string | boolean | undefined) => {
      if (!path || v === undefined) return;
      const good = v === true || v === 'ok';
      verdict.set(path, (verdict.get(path) ?? true) && good);
    };
    for (const m of media) {
      const d = marks[m.key] ?? {};
      if (d.word === 'reject') continue;
      const icon = m.pictogram?.icon;
      mark(icon ? pics.svgs[icon]?.path : null, d.picOk);
      for (const [loc, a] of Object.entries(m.audio)) mark(a?.object_key, d[`a_${loc}`]);
    }
    chosen = manifest.assets.filter((a) => verdict.get(a.path) === true);
    scope = `Поштучно: файли, позначені «добре» на сторінці перегляду (${values.from}); «погано» і без позначки — не схвалено.`;
  }
  const record = {
    schema: 'media-approvals-v1',
    batch_id: batchId,
    reviewer: values.by,
    statement: values.quote,
    decided_at: new Date().toISOString(),
    scope,
    assets: chosen.map((a) => ({ asset_type: a.asset_type, path: a.path, sha256: a.sha256 })),
  };
  if (!values.check) await writeFile(`${base}.media-approvals.json`, json(record));
  console.log(json({ step: 'approve', reviewer: record.reviewer, assets: record.assets.length }));
}

const steps: Record<string, () => Promise<void>> = {
  approve,
  review,
  pictograms,
  'audio:plan': audioPlan,
  report,
  all: async () => {
    await pictograms();
    await audioPlan();
    await report();
  },
};
const run = steps[step];
if (!run) {
  console.error(`unknown step ${step}; steps: ${Object.keys(steps).join(', ')}`);
  process.exit(64);
}
await run();
if (stale) process.exit(2);
