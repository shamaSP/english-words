import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { importCefrj, type SourceRecord } from '../src/cefrj.ts';
import {
  type AuthoredBatch,
  type AuthoredItem,
  enrichBatch,
  maxSemanticBlocks,
  normalizeTypedAnswer,
  reviewQueueMarkdown,
  type Taxonomy,
} from '../src/enrich.ts';

const root = join(__dirname, '../../..');
const records: SourceRecord[] = importCefrj(
  readFileSync(join(root, 'content/sources/cefrj-1.5/cefrj-vocabulary-profile-1.5.csv'), 'utf8'),
).records;
const taxonomy: Taxonomy = {
  taxonomy_version: 't1',
  categories: [{ slug: 'animals', name_uk: 'Тварини' }],
};
const item = (o: Partial<AuthoredItem> = {}): AuthoredItem => ({
  en: 'cat',
  sense: 'animal',
  gloss: 'тварина',
  uk: 'кіт',
  cat: ['animals'],
  group: 'pets',
  img: 'direct',
  icons: ['cat'],
  d: 1,
  ...o,
});
const batch = (items: AuthoredItem[]): AuthoredBatch => ({
  batch_id: 'b1',
  enrichment_run_id: 'r1',
  enrichment_model: 'm',
  prompt_version: 'p1',
  taxonomy_version: 't1',
  items,
});

describe('normalizeTypedAnswer (ТЗ §6.8)', () => {
  it('NFC, trim, collapse spaces, case-fold, apostrophes', () => {
    expect(normalizeTypedAnswer('  Ice   Cream ')).toBe('ice cream');
    expect(normalizeTypedAnswer('м’ясо')).toBe("м'ясо");
    expect(normalizeTypedAnswer('мʼясо')).toBe("м'ясо");
    expect(normalizeTypedAnswer('é')).toBe('é');
  });
});

describe('maxSemanticBlocks (ТЗ §8.3, §30)', () => {
  it('a block of 5 never holds two items of one semantic group', () => {
    expect(maxSemanticBlocks([5, 5, 5])).toBe(0);
    expect(maxSemanticBlocks([1, 1, 1, 1, 1])).toBe(1);
    expect(maxSemanticBlocks([3, 3, 3, 3, 3])).toBe(3);
    expect(maxSemanticBlocks([10, 1, 1, 1, 1, 1])).toBe(1);
  });
});

describe('enrichBatch (Dictionary §9 крок 5, §12)', () => {
  it('source-backed: CEFR from CEFR-J, stable keys, status needs_review — never published', () => {
    const { items, report } = enrichBatch(batch([item({ uk_alt: ['кішка'] })]), taxonomy, records);
    expect(items[0]).toMatchObject({
      sense_key: 'cat.noun.animal',
      candidate_key: 'ew:b1:cat.noun.animal',
      external_cefr: 'A1',
      learning_stage_required: 1,
      content_status: 'needs_review',
      frequency_rank: null,
    });
    expect(items[0].source_trace.source_record_key).toBeTruthy();
    expect(items[0].accepted_answers.map((a) => `${a.lang}:${a.value}:${a.locale}`)).toEqual([
      'uk:кіт:uk-UA',
      'uk:кішка:uk-UA',
      'en:cat:en-GB',
    ]);
    expect(report.publish_ready).toBe(0);
  });

  it('en accepted answer shared by two items → BLOCK (they would become interchangeable)', () => {
    const { items, report } = enrichBatch(
      batch([
        item({ en: 'bike', sense: 'vehicle', uk: 'велосипед', en_alt: ['bicycle'] }),
        item({ en: 'bicycle', sense: 'vehicle', uk: 'ровер', group: 'other' }),
      ]),
      taxonomy,
      records,
    );
    expect(items.every((i) => i.content_status === 'blocked')).toBe(true);
    expect(report.answer_collisions.en).toBe(1);
  });

  it('same Ukrainian meaning → WARN uk_meaning_collision; shared alternative → WARN uk_answer_overlap', () => {
    const { items } = enrichBatch(
      batch([
        item({ en: 'hand', sense: 'body_part', uk: 'рука' }),
        item({ en: 'arm', sense: 'body_part', uk: 'рука', group: 'x' }),
        item({ en: 'leg', sense: 'body_part', uk: 'нога', group: 'y' }),
        item({ en: 'foot', sense: 'body_part', uk: 'ступня', uk_alt: ['нога'], group: 'z' }),
      ]),
      taxonomy,
      records,
    );
    const codes = items.map((i) => i.issues.map((x) => `${x.severity}:${x.code}`));
    expect(codes[0]).toContain('WARN:uk_meaning_collision');
    expect(codes[3]).toContain('WARN:uk_answer_overlap');
    expect(items.every((i) => i.content_status === 'needs_review')).toBe(true);
  });

  it('unknown category, bad difficulty, duplicate sense → BLOCK', () => {
    const { items } = enrichBatch(
      batch([item({ cat: ['nope'] }), item({ d: 7 }), item(), item()]),
      taxonomy,
      records,
    );
    expect(items.map((i) => i.content_status)).toEqual([
      'blocked',
      'blocked',
      'blocked',
      'blocked',
    ]);
    expect(items[0].issues.map((x) => x.code)).toContain('unknown_category');
    expect(items[1].issues.map((x) => x.code)).toContain('invalid_difficulty');
    expect(items[2].issues.map((x) => x.code)).toContain('duplicate_sense');
  });

  it('no CEFR-J record → WARN, CEFR stays null (never invented, Dictionary §11.3)', () => {
    const { items } = enrichBatch(
      batch([item({ en: 'axolotl', uk: 'аксолотль' })]),
      taxonomy,
      records,
    );
    expect(items[0].external_cefr).toBeNull();
    expect(items[0].issues.map((x) => x.code)).toContain('missing_source_record');
  });
});

describe('stage 1 pilot batch 001 (committed data)', () => {
  const authored = JSON.parse(
    readFileSync(join(root, 'content/enrichment/stage1/batch-001.authored.json'), 'utf8'),
  ) as AuthoredBatch;
  const tax = JSON.parse(
    readFileSync(join(root, 'content/taxonomy/categories.v1.json'), 'utf8'),
  ) as Taxonomy;
  const result = enrichBatch(authored, tax, records);

  it('no BLOCK issues; every item is source-backed', () => {
    expect(result.report.blocked).toBe(0);
    expect(result.report.missing_source).toBe(0);
  });

  it('ТЗ §30: every launch category yields ≥ 3 NEW blocks after the semantic filter', () => {
    for (const [slug, v] of Object.entries(result.report.coverage.by_category))
      expect(v.max_new_blocks, slug).toBeGreaterThanOrEqual(3);
  });

  it('committed generated files are up to date (deterministic pipeline)', () => {
    const base = join(root, 'content/enrichment/stage1/batch-001');
    expect(readFileSync(`${base}.enriched.json`, 'utf8')).toBe(
      JSON.stringify(result.items, null, 2) + '\n',
    );
    expect(readFileSync(`${base}.review.md`, 'utf8')).toBe(reviewQueueMarkdown(result, tax));
  });
});
