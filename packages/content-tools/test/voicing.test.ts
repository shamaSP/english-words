/** Черга озвучення (ERRATA E-37) на PGlite + baseline DDL: вивантаження, план, прив'язка, заміна Piper. */
import type { PGlite } from '@electric-sql/pglite';
import { createBaselineDb } from '@ew/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { audioAsset, mergeSiteAssets } from '../src/media/asset-manifest.ts';
import { EN_GB, piperProfile, planTts, textHash, type TtsJob } from '../src/media/tts.ts';
import { contentAssetsInsert, type ManifestAsset } from '../src/media-seed.ts';
import {
  planVoicing,
  type QueueRow,
  voicingAttachStatements,
  voicingQueueSql,
  voicingReviewPage,
} from '../src/voicing.ts';

const at = '2026-12-24T12:00:00Z';
const opt = { at, reason: "власник: «об'єднай»", target: 'test-branch' };
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const job = (text: string): TtsJob =>
  planTts([{ key: text, english_form: text, ukrainian_meaning: '', accepted_answers: [] }]).find(
    (j) => j.locale === 'en-GB',
  )!;
const asset = (j: TtsJob, approved = true) =>
  audioAsset(
    j,
    {
      text_hash: j.text_hash,
      object_key: j.object_key,
      sha256: `sha-${j.object_key}`,
      bytes: 1,
      duration_ms: 900,
      status: 'generated',
    },
    approved,
  ) as ManifestAsset;
const piper = piperProfile('en_GB-alan-medium');
const piperJob = (text: string): TtsJob => ({
  ...job(text),
  text_hash: textHash(piper, text),
  object_key: `media/audio/en-GB/${textHash(piper, text).slice(0, 16)}.mp3`,
  generation_profile_version: piper.generation_profile_version,
});

let pg: PGlite;
const version: Record<string, string> = {};
let next = 1;
/** Слово бази; `owner` — власне слово класу (E-36). */
async function word(key: string, en: string, o: { owner?: string; status?: string } = {}) {
  const n = next++;
  version[key] = id(4000 + n);
  await pg.exec(`
    INSERT INTO lexemes (lexeme_id, english_form, normalized_form, created_at) VALUES ('${id(1000 + n)}', '${en}', '${key}', now());
    INSERT INTO senses (sense_id, lexeme_id, sense_key, gloss_uk) VALUES ('${id(2000 + n)}', '${id(1000 + n)}', '${key}', 'г');
    INSERT INTO learning_items (learning_item_id, sense_id, item_type, created_at) VALUES ('${id(3000 + n)}', '${id(2000 + n)}', 'single_word', now());
    INSERT INTO learning_item_versions (content_version_id, learning_item_id, version_no, content_status, english_form,
      ukrainian_meaning, learning_stage_required, difficulty_level, accepted_answers, assessment_eligible, source_metadata, created_at)
    VALUES ('${version[key]}', '${id(3000 + n)}', 1, '${o.status ?? 'published'}', '${en}', 'переклад', 1, 2, '[]', false,
      '${JSON.stringify(o.owner ? { owner_class_id: o.owner } : {})}', now());`);
}
const link = (key: string, a: ManifestAsset) =>
  pg.exec(
    `${contentAssetsInsert([{ asset: a, alt: null }], at)};
     INSERT INTO learning_item_version_assets VALUES ('${version[key]}', '${a.asset_id}', 'audio');`,
  );
const queue = async () => (await pg.query<{ queue: QueueRow[] }>(voicingQueueSql())).rows[0]!.queue;
const voices = async (key: string) =>
  (
    await pg.query<{ k: string }>(
      `SELECT ca.storage_key AS k FROM learning_item_version_assets la JOIN content_assets ca USING (asset_id)
        WHERE la.content_version_id = '${version[key]}' ORDER BY 1`,
    )
  ).rows.map((r) => r.k);
async function attach(manifest: ManifestAsset[], when = at) {
  const { statements } = voicingAttachStatements(manifest, { ...opt, at: when });
  let last: { attached: number; replaced: number } | undefined;
  for (const s of statements)
    last = (await pg.query<{ attached: number; replaced: number }>(s)).rows[0];
  return last;
}

beforeAll(async () => {
  pg = await createBaselineDb();
  await pg.exec(`
    INSERT INTO user_profiles (user_id, auth_subject, username, username_norm, role, teacher_status, profile_timezone, created_at, updated_at)
      VALUES ('${id(1)}', 's', 'teacher_x', 'teacher_x', 'teacher', 'active', 'Europe/Kyiv', now(), now());
    INSERT INTO classes (class_id, teacher_id, name, class_timezone, enrollment_mode, status, created_at, updated_at)
      VALUES ('${id(2)}', '${id(1)}', 'К', 'Europe/Kyiv', 'automatic', 'active', now(), now());
    INSERT INTO categories (category_id, slug, name_uk) VALUES ('${id(3)}', 'class-x', 'Список');
    INSERT INTO class_category_selections (class_id, category_id) VALUES ('${id(2)}', '${id(3)}');`);
  await word('ascender', 'ascender');
  await word('moodboard', 'Moodboard', { owner: id(2) });
  await word('gone', 'dropped', { owner: id(2) });
  await word('today-n', 'today');
  await word('today-adv', 'today');
  await word('lead', 'lead');
  await word('font', 'font');
  await word('grid', 'grid');
  await word('draft', 'unpublished', { status: 'draft' });
  await pg.exec(
    `INSERT INTO learning_item_categories (content_version_id, category_id) VALUES ('${version.moodboard}', '${id(3)}')`,
  );
  await link('today-adv', asset(job('today')));
  await link('font', asset(piperJob('font')));
  await link('grid', asset(piperJob('grid')));
});
afterAll(() => pg.close());

describe('voicing queue (E-37)', () => {
  it('is the published words without sound: class words first, no class or teacher in it', async () => {
    const row = (english_form: string, o: Partial<QueueRow> = {}) => ({
      english_form,
      in_class: false,
      heteronym: false,
      voice_ready: false,
      ...o,
    });
    expect(await queue()).toEqual([
      row('Moodboard', { in_class: true }),
      row('ascender'),
      row('lead', { heteronym: true }),
      row('today', { voice_ready: true }),
    ]);
  });

  it('plans only English speech that does not exist yet and leaves heteronyms to a person', async () => {
    const rows = await queue();
    const plan = planVoicing(rows, new Set());
    expect(plan.jobs.map((j) => [j.input_text, j.locale])).toEqual([
      ['Moodboard', 'en-GB'],
      ['ascender', 'en-GB'],
    ]);
    expect(plan.jobs[0]!.text_hash).toBe(textHash(EN_GB, 'Moodboard'));
    expect(plan.heteronyms).toEqual(['lead']);
    expect(plan.ready_to_attach).toEqual(['today']);
    expect(planVoicing(rows, new Set([job('ascender').text_hash]))).toMatchObject({
      jobs: [{ input_text: 'Moodboard' }],
      generated_earlier: ['ascender'],
    });
    expect(planVoicing(rows, new Set(), 1).jobs.map((j) => j.input_text)).toEqual(['Moodboard']);
  });

  it('attaches only approved files, to every word with this spelling', async () => {
    const files = [
      asset(job('moodboard')),
      asset(job('ascender'), false),
      asset(job('lead')),
      asset(job('dropped')),
    ];
    expect(await attach(files)).toEqual({ attached: 3, replaced: 0 });
    expect(await voices('moodboard')).toEqual([job('moodboard').object_key]);
    expect(await voices('today-n')).toEqual([job('today').object_key]);
    expect(await voices('ascender')).toEqual([]);
    expect(await voices('lead')).toEqual([]);
    expect((await queue()).map((r) => r.english_form)).toEqual(['ascender', 'lead']);
  });

  it('replaces Piper with the approved Gemini voice, never leaving a word mute or with two voices', async () => {
    expect(await voices('font')).toEqual([piperJob('font').object_key]);
    // `grid` уже має обидва голоси (наслідок окремого media-seed): лишається Gemini.
    await link('grid', asset(job('grid')));
    expect(await attach([asset(job('font'))], '2026-12-24T13:00:00Z')).toEqual({
      attached: 1,
      replaced: 2,
    });
    expect(await voices('font')).toEqual([job('font').object_key]);
    expect(await voices('grid')).toEqual([job('grid').object_key]);
  });

  it('a repeat changes nothing; each real change is audited with the links it made and removed', async () => {
    expect(await attach([asset(job('font'))], '2026-12-24T14:00:00Z')).toEqual({
      attached: 0,
      replaced: 0,
    });
    const audit = await pg.query<{ m: { reason: string; removed_links: unknown[] } }>(
      `SELECT metadata AS m FROM audit_events WHERE action = 'content.ops_attach_voice' ORDER BY occurred_at`,
    );
    expect(audit.rows.map((r) => r.m.removed_links.length)).toEqual([0, 2]);
    expect(audit.rows[0]!.m.reason).toBe(opt.reason);
    expect(() => voicingAttachStatements([], { ...opt, reason: ' ' })).toThrow('reason');
  });

  it('only approved files reach the site manifest; the review page cannot be broken by a word', () => {
    const old = { path: 'media/a.svg', sha256: 'x', asset_id: 'y', license: 'l' };
    const site = mergeSiteAssets([old], [
      asset(job('kern')),
      asset(job('serif'), false),
    ] as Parameters<typeof mergeSiteAssets>[1]);
    expect(site.map((a) => a.path)).toEqual(['media/a.svg', job('kern').object_key]);
    const page = voicingReviewPage('voicing-001', [
      { text: '</script><b>', sha256: 's', audio: 'data:,' },
    ]);
    expect(page.match(/<\/script>/g)).toHaveLength(1);
  });
});
