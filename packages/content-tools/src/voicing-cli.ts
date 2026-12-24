#!/usr/bin/env node
/**
 * Черга озвучення (ERRATA E-37). До бази не підключається: SQL друкується, виконує його той, хто запускає.
 *   queue-sql                                          SELECT черги (лише читання) → stdout
 *   plan    --name voicing-001 --rows rows.json [--limit N]   план синтезу для gemini_tts.py / workflow «TTS · Gemini»
 *   review  --name voicing-001                         сторінка прослуховування (не в git)
 *   approve --name voicing-001 --marks marks.json --by … --quote …   рішення людини (Dictionary §8), лише «добре»
 *   report  --name voicing-001                         маніфест озвучки й сайту: схвалене потрапляє в наступний Deploy
 *   attach-sql --target <test-branch|production> --reason …   ПІСЛЯ Deploy: прив'язка всієї схваленої озвучки за написанням
 */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { audioAsset, mergeSiteAssets, type SiteAsset } from './media/asset-manifest.ts';
import type { TtsJob, TtsResult } from './media/tts.ts';
import type { ManifestAsset } from './media-seed.ts';
import {
  planVoicing,
  type QueueRow,
  voicingAttachStatements,
  voicingQueueSql,
  voicingReviewPage,
} from './voicing.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const enrichment = join(root, 'content/enrichment');
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    name: { type: 'string' },
    rows: { type: 'string' },
    limit: { type: 'string' },
    marks: { type: 'string' },
    by: { type: 'string' },
    quote: { type: 'string' },
    target: { type: 'string' },
    reason: { type: 'string' },
    at: { type: 'string' },
  },
});
const json = (d: unknown) => JSON.stringify(d, null, 2) + '\n';
const readJson = async <T>(p: string): Promise<T> => JSON.parse(await readFile(p, 'utf8')) as T;
const optional = async <T>(p: string, empty: T): Promise<T> => {
  try {
    return await readJson<T>(p);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return empty;
    throw e;
  }
};
const need = (key: 'name' | 'rows' | 'marks' | 'by' | 'quote' | 'target' | 'reason'): string => {
  const v = values[key]?.trim();
  if (!v) throw new Error(`потрібен --${key}`);
  return v;
};
const base = () => {
  const name = need('name');
  if (!/^[a-z0-9-]+$/.test(name)) throw new Error('--name: лише a–z, 0–9 і дефіс');
  return join(enrichment, 'voicing', name);
};
/** Усі файли `*.<suffix>` збагачення: пакети Stage 1 і попередні черги. */
const all = async <T>(suffix: string): Promise<T[]> =>
  Promise.all(
    (await readdir(enrichment, { recursive: true }))
      .filter((f) => f.endsWith(suffix))
      .sort()
      .map((f) => readJson<T>(join(enrichment, f))),
  );
type Approvals = { assets: { sha256: string }[] };

const steps: Record<string, () => Promise<void>> = {
  'queue-sql': async () => {
    process.stdout.write(`${voicingQueueSql()};\n`);
  },
  plan: async () => {
    const raw = await readJson<QueueRow[] | { queue: QueueRow[] } | [{ queue: QueueRow[] }]>(
      need('rows'),
    );
    const first = Array.isArray(raw) ? raw[0] : raw;
    const rows = first && 'queue' in first ? first.queue : (raw as QueueRow[]);
    const limit = values.limit === undefined ? Infinity : Number(values.limit);
    if (!(limit > 0)) throw new Error('--limit: додатне число');
    const generated = new Set(
      (await all<TtsResult[]>('.tts-results.json'))
        .flat()
        .filter((r) => r.status === 'generated')
        .map((r) => r.text_hash),
    );
    const plan = planVoicing(rows, generated, limit);
    const path = `${base()}.tts-plan.json`;
    await mkdir(dirname(path), { recursive: true });
    // Не затирати план, за яким уже синтезували.
    await writeFile(path, json(plan.jobs), { flag: 'wx' });
    console.log(json({ ...plan, jobs: plan.jobs.length }));
  },
  review: async () => {
    const jobs = await readJson<TtsJob[]>(`${base()}.tts-plan.json`);
    const text = new Map(jobs.map((j) => [j.text_hash, j.input_text]));
    const items = [];
    for (const r of await readJson<TtsResult[]>(`${base()}.tts-results.json`)) {
      if (r.status !== 'generated' || !text.has(r.text_hash)) continue;
      const mp3 = await readFile(join(root, 'content/assets', r.object_key));
      items.push({
        text: text.get(r.text_hash)!,
        sha256: r.sha256,
        audio: `data:audio/mpeg;base64,${mp3.toString('base64')}`,
      });
    }
    const out = `${base()}.media-review.html`;
    await writeFile(out, voicingReviewPage(need('name'), items));
    console.log(json({ file: out, words: items.length }));
  },
  approve: async () => {
    const { name, marks } = await readJson<{ name?: string; marks?: Record<string, string> }>(
      need('marks'),
    );
    if (name !== need('name') || !marks) throw new Error('--marks: рішення для іншої черги');
    const good = (await readJson<TtsResult[]>(`${base()}.tts-results.json`)).filter(
      (r) => r.status === 'generated' && marks[r.sha256] === 'ok',
    );
    await writeFile(
      `${base()}.media-approvals.json`,
      json({
        schema: 'media-approvals-v1',
        batch_id: name,
        reviewer: need('by'),
        statement: need('quote'),
        decided_at: new Date().toISOString(),
        scope: 'Поштучно: файли, позначені «добре»; «погано» і без позначки — не схвалено.',
        assets: good.map((r) => ({ asset_type: 'audio', path: r.object_key, sha256: r.sha256 })),
      }),
    );
    console.log(json({ approved: good.length }));
  },
  report: async () => {
    const jobs = await readJson<TtsJob[]>(`${base()}.tts-plan.json`);
    const results = new Map(
      (await readJson<TtsResult[]>(`${base()}.tts-results.json`)).map((r) => [r.text_hash, r]),
    );
    const { assets: ok } = await optional<Approvals>(`${base()}.media-approvals.json`, {
      assets: [],
    });
    const approved = new Set(ok.map((a) => a.sha256));
    const assets = jobs.flatMap((j) => {
      const r = results.get(j.text_hash);
      return r?.status === 'generated' ? [audioAsset(j, r, approved.has(r.sha256))] : [];
    });
    await writeFile(`${base()}.assets.json`, json({ batch_id: need('name'), assets }));
    const site = join(root, 'apps/student-web/media-manifest.json');
    const previous = await readJson<{ assets: SiteAsset[] }>(site);
    await writeFile(
      site,
      json({ source: 'content/assets', assets: mergeSiteAssets(previous.assets, assets) }),
    );
    console.log(json({ assets: assets.length, approved: approved.size }));
  },
  'attach-sql': async () => {
    const target = need('target');
    const manifests = await all<{ assets: ManifestAsset[] }>('.assets.json');
    const { statements, approved } = voicingAttachStatements(
      manifests.flatMap((m) => m.assets),
      { at: values.at ?? new Date().toISOString(), reason: need('reason'), target },
    );
    console.error(json({ target, approved_files: approved }));
    process.stdout.write(`BEGIN;\n${statements.join(';\n\n')};\nCOMMIT;\n`);
  },
};
const run = steps[positionals[0] ?? ''];
if (!run) {
  console.error(`voicing-cli <${Object.keys(steps).join('|')}>`);
  process.exit(64);
}
await run();
