/** Нова версія опублікованого слова з виправленим перекладом (PGlite + baseline DDL): стара → deprecated, зв'язки — копія. */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PGlite } from '@electric-sql/pglite';
import { createBaselineDb } from '@ew/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { EnrichedItem, Taxonomy } from '../src/enrich.ts';
import { reviseStatements, revisionVersionId } from '../src/revise.ts';
import { seedIds, seedStatements } from '../src/seed-stage1.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const read = <T>(p: string) => JSON.parse(readFileSync(join(root, p), 'utf8')) as T;
const fixed = read<EnrichedItem[]>('content/enrichment/stage1/batch-005.enriched.json');
const taxonomy = read<Taxonomy>('content/taxonomy/categories.v2.json');
const key = (en: string) => fixed.find((i) => i.english_form === en)!.candidate_key;
const HAVE_TO = key('have to');
const ACTUALLY = key('actually');
// «Опубліковано раніше» — з хибним перекладом, як було в production.
const wrong: Record<string, string> = { [HAVE_TO]: 'мати змогу', [ACTUALLY]: 'насправжді' };
const published = fixed.map((i) =>
  wrong[i.candidate_key]
    ? {
        ...i,
        ukrainian_meaning: wrong[i.candidate_key]!,
        gloss_uk: wrong[i.candidate_key]!,
        accepted_answers: [
          { ...i.accepted_answers.find((a) => a.lang === 'en')!, lang: 'en' as const },
          { ...i.accepted_answers[0]!, lang: 'uk' as const, value: wrong[i.candidate_key]! },
        ],
      }
    : i,
);
const manifest = { reason: 'test: teacher review', items: [HAVE_TO, ACTUALLY] };
const opt = { at: '2026-12-02T21:00:00Z', target: 'test-branch' };

let pg: PGlite;
const oldId = (k: string) => seedIds({ candidate_key: k }).contentVersionId;
const itemId = (k: string) => seedIds({ candidate_key: k }).learningItemId;
beforeAll(async () => {
  pg = await createBaselineDb();
  await pg.exec(
    seedStatements(published, taxonomy, {
      publishedAt: opt.at,
      reason: 'words',
      target: 'test-branch',
    }).join(';\n') + ';',
  );
  // Медіа старої версії: озвучка англійською (лишається) і українською (стара — промовляє хибний переклад).
  await pg.exec(`
    INSERT INTO content_assets (asset_id, asset_type, storage_key, access_mode, locale, license_type, created_at)
    VALUES ('00000000-0000-4000-8000-000000000001', 'audio', 'media/en.mp3', 'public', 'en-GB', 'test', now()),
           ('00000000-0000-4000-8000-000000000002', 'audio', 'media/uk.mp3', 'public', 'uk-UA', 'test', now());
    INSERT INTO learning_item_version_assets (content_version_id, asset_id, role) VALUES
      ('${oldId(HAVE_TO)}', '00000000-0000-4000-8000-000000000001', 'audio'),
      ('${oldId(HAVE_TO)}', '00000000-0000-4000-8000-000000000002', 'ukrainian_audio');`);
});
afterAll(() => pg.close());
const rows = <T>(sql: string) => pg.query<T>(sql).then((r) => r.rows);
const run = (s: string[]) => pg.exec(`BEGIN;\n${s.join(';\n')};\nCOMMIT;`);

describe('reviseStatements', () => {
  it('publishes a new version with the fixed meaning and deprecates the old one, idempotently', async () => {
    const { statements } = reviseStatements(fixed, manifest, opt);
    await run(statements);
    await run(statements); // повтор нічого не змінює
    const v = await rows<{ version_no: number; content_status: string; ukrainian_meaning: string }>(
      `SELECT version_no, content_status, ukrainian_meaning FROM learning_item_versions
        WHERE learning_item_id = '${itemId(HAVE_TO)}' ORDER BY version_no`,
    );
    expect(v).toEqual([
      { version_no: 1, content_status: 'deprecated', ukrainian_meaning: 'мати змогу' },
      { version_no: 2, content_status: 'published', ukrainian_meaning: 'бути змушеним' },
    ]);
    const [n] = await rows<{ n: number }>(
      `SELECT count(*)::int AS n FROM learning_item_versions WHERE content_status = 'published'
          AND learning_item_id IN ('${itemId(HAVE_TO)}', '${itemId(ACTUALLY)}')`,
    );
    expect(n!.n).toBe(2);
    const [audit] = await rows<{ n: number }>(
      "SELECT count(*)::int AS n FROM audit_events WHERE action = 'content.ops_revision_published'",
    );
    expect(audit!.n).toBe(1);
  });

  it('copies categories and media except the Ukrainian audio of the old meaning', async () => {
    const id = revisionVersionId(fixed.find((i) => i.candidate_key === HAVE_TO)!);
    const cats = await rows<{ n: number }>(
      `SELECT (SELECT count(*) FROM learning_item_categories WHERE content_version_id = '${id}')::int
            - (SELECT count(*) FROM learning_item_categories WHERE content_version_id = '${oldId(HAVE_TO)}')::int AS n`,
    );
    expect(cats[0]!.n).toBe(0);
    const roles = await rows<{ role: string }>(
      `SELECT role FROM learning_item_version_assets WHERE content_version_id = '${id}' ORDER BY role`,
    );
    expect(roles.map((r) => r.role)).toEqual(['audio']);
    const meta = await rows<{ gloss: string; from: string }>(
      `SELECT source_metadata->>'gloss_uk' AS gloss, source_metadata->>'revised_from' AS from
         FROM learning_item_versions WHERE content_version_id = '${id}'`,
    );
    expect(meta[0]!.gloss).toMatch(/I have to go/);
    expect(meta[0]!.from).toBe(oldId(HAVE_TO));
  });

  it('refuses unknown keys and an empty reason', () => {
    expect(() => reviseStatements(fixed, { reason: 'x', items: ['nope'] }, opt)).toThrow(/unknown/);
    expect(() => reviseStatements(fixed, { reason: ' ', items: [HAVE_TO] }, opt)).toThrow(/reason/);
  });
});
