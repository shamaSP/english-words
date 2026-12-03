/** D-42, N-43: транскрипції для карток — формат файлів, омографи, ідемпотентний SQL. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { EnrichedItem } from '../src/enrich.ts';
import { seedIds } from '../src/seed-stage1.ts';
import {
  mergeTranscriptions,
  transcriptionFor,
  transcriptionStatements,
  type TranscriptionsFile,
} from '../src/transcriptions.ts';

const DIR = join(import.meta.dirname, '../../../content/enrichment/stage1');
const files = readdirSync(DIR).sort();
const load = <T>(f: string) => JSON.parse(readFileSync(join(DIR, f), 'utf8')) as T;
const tr = mergeTranscriptions(
  files.filter((f) => f.endsWith('.transcriptions.json')).map((f) => load<TranscriptionsFile>(f)),
);
const items = files
  .filter((f) => f.endsWith('.enriched.json'))
  .flatMap((f) => load<EnrichedItem[]>(f))
  .filter((i) => i.content_status !== 'blocked');

const file = (
  words: Record<string, string>,
  senses?: Record<string, string>,
): TranscriptionsFile => ({
  schema: 'transcriptions-v1',
  variant: 'en-GB',
  batch_id: 't',
  approval: { status: 'proposed' },
  words,
  senses,
});

describe('transcriptions (D-42, N-43)', () => {
  const dict = load<TranscriptionsFile>('dictionary.transcriptions.json');

  it('транскрипції лише зі словників: одне джерело — dictionary.transcriptions.json', () => {
    expect(files.filter((f) => f.endsWith('.transcriptions.json'))).toEqual([
      'dictionary.transcriptions.json',
    ]);
    for (const w of Object.keys(dict.words))
      expect(dict.provenance?.[w], w).toMatch(/britfone|wiktionary/);
    for (const s of Object.keys(dict.senses ?? {}))
      expect(dict.provenance?.[`#${s}`], s).toMatch(/britfone|wiktionary/);
  });

  it('слово без словникової транскрипції — лише зі списку unverified (не вигадується)', () => {
    const without = [
      ...new Set(items.filter((i) => !transcriptionFor(tr, i)).map((i) => i.english_form)),
    ];
    expect(without.sort()).toEqual([...(dict.unverified ?? [])].sort());
    expect(without.length).toBeLessThan(items.length * 0.01);
  });

  it('омограф use: дієслово /juːz/, іменник /juːs/', () => {
    expect(transcriptionFor(tr, { english_form: 'use', sense_key: 'use.verb.general' })).toBe(
      '/juːz/',
    );
    expect(transcriptionFor(tr, { english_form: 'use', sense_key: 'use.noun.general' })).toBe(
      '/juːs/',
    );
  });

  it('різні транскрипції однієї форми без senses — слово лишається без транскрипції', () => {
    const t = mergeTranscriptions([file({ read: '/riːd/' }), file({ read: '/red/' })]);
    expect(transcriptionFor(t, { english_form: 'read', sense_key: 'read.verb' })).toBeUndefined();
  });

  it('відкидає не-IPA і HTML', () => {
    expect(() => mergeTranscriptions([file({ cat: 'kæt' })])).toThrow();
    expect(() => mergeTranscriptions([file({ cat: '/<b>kæt</b>/' })])).toThrow();
  });

  it('SQL прибирає раніше записану транскрипцію слова, якого немає в словниках', () => {
    const sw = items.find((i) => i.english_form === 'swimsuit');
    if (!sw) return;
    const { statements } = transcriptionStatements([sw], tr, { at: 'x', reason: 'r', target: 't' });
    expect(statements[0]).toContain("source_metadata - 'transcription'");
    expect(statements[0]).toContain(seedIds(sw).contentVersionId);
  });

  it('SQL оновлює лише змінені рядки за детермінованими id і пише audit', () => {
    const cat = items.find((i) => i.english_form === 'cat')!;
    const { statements, linked } = transcriptionStatements([cat], tr, {
      at: '2026-11-26T00:00:00.000Z',
      reason: 'test',
      target: 'test-branch',
    });
    expect(linked).toBe(1);
    expect(statements[0]).toContain(seedIds(cat).contentVersionId);
    expect(statements[0]).toContain("'/kæt/'");
    expect(statements[0]).toContain('IS DISTINCT FROM');
    expect(statements[1]).toContain('content.transcriptions');
    expect(() =>
      transcriptionStatements([cat], tr, { at: 'x', reason: ' ', target: 't' }),
    ).toThrow();
  });
});

describe('transcriptions у Postgres (PGlite + baseline DDL)', () => {
  it('записує source_metadata.transcription ідемпотентно, не чіпаючи інших полів', async () => {
    const { createBaselineDb } = await import('@ew/db');
    const { seedStatements } = await import('../src/seed-stage1.ts');
    const batch = load<EnrichedItem[]>('batch-001.enriched.json');
    const taxonomy = JSON.parse(
      readFileSync(join(DIR, '../../taxonomy/categories.v1.json'), 'utf8'),
    ) as Parameters<typeof seedStatements>[1];
    const pg = await createBaselineDb();
    try {
      const at = '2026-11-26T00:00:00.000Z';
      await pg.exec(
        seedStatements(batch, taxonomy, { publishedAt: at, reason: 'w', target: 't' }).join(';\n') +
          ';',
      );
      const sql = transcriptionStatements(batch, tr, {
        at,
        reason: 'test',
        target: 't',
      }).statements;
      for (let i = 0; i < 2; i++) await pg.exec(`BEGIN;\n${sql.join(';\n')};\nCOMMIT;`);
      const rows = await pg.query<{ t: string; g: string; n: number }>(
        `SELECT source_metadata->>'transcription' AS t, source_metadata->>'gloss_uk' AS g,
                (SELECT count(*)::int FROM audit_events WHERE action = 'content.transcriptions') AS n
           FROM learning_item_versions WHERE english_form = 'cat'`,
      );
      expect(rows.rows[0]).toMatchObject({ t: '/kæt/', n: 1 });
      expect(rows.rows[0]!.g).toBeTruthy();
      const missing = await pg.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM learning_item_versions WHERE NOT source_metadata ? 'transcription'`,
      );
      expect(missing.rows[0]!.n).toBe(
        batch.filter((i) => i.content_status !== 'blocked' && !transcriptionFor(tr, i)).length,
      );
    } finally {
      await pg.close();
    }
    // PGlite + baseline DDL + 185 слів: на CI довше за типові 5 с
  }, 60_000);
});
