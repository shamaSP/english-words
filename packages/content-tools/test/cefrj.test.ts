import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { importCefrj, parseCsv } from '../src/cefrj.ts';

const HEADER = 'headword,pos,CEFR,CoreInventory 1,CoreInventory 2,Threshold';

describe('parseCsv (RFC 4180)', () => {
  it('handles quotes, escaped quotes, commas, CRLF and BOM', () => {
    expect(parseCsv('﻿a,"b,c","d ""e"""\r\nx,,\n')).toEqual([
      ['a', 'b,c', 'd "e"'],
      ['x', '', ''],
    ]);
  });
});

describe('importCefrj (Dictionary Spec §9, §9.1)', () => {
  const sample = [
    HEADER,
    'apple,noun,A1,Food and drink,,',
    'airplane/aeroplane,noun,A1,,,Travel',
    'be,be-verb,A1,,,',
    'mysterious,adjective,B1,,,',
    'thing,gizmo,A1,,,',
    'odd,noun,C1,,,',
  ].join('\n');
  const { records, report } = importCefrj(sample);
  const by = (h: string) => records.find((r) => r.headword_raw === h)!;

  it('keeps raw row, normalizes separately, stable source key', () => {
    expect(by('apple')).toMatchObject({
      source_record_key: 'cefrj-vocabulary-profile@1.5:apple|noun',
      raw: { headword: 'apple', pos: 'noun', CEFR: 'A1', 'CoreInventory 1': 'Food and drink' },
      headword_norm: 'apple',
      pos: 'noun',
      external_cefr: 'A1',
      topic_seeds: ['Food and drink'],
      flags: [],
    });
    expect(importCefrj(sample).records.map((r) => r.source_record_key)).toEqual(
      records.map((r) => r.source_record_key),
    );
  });
  it('slash forms are variant candidates for review, not split into items', () => {
    expect(by('airplane/aeroplane')).toMatchObject({
      variant_forms: ['airplane', 'aeroplane'],
      headword_norm: 'airplane',
      flags: ['variant_candidates'],
    });
    expect(records.filter((r) => r.headword_raw.includes('airplane'))).toHaveLength(1);
  });
  it('be-verb maps to verb but is flagged grammar_special (no auto-collapse)', () => {
    expect(by('be')).toMatchObject({ pos: 'verb', flags: ['grammar_special'] });
  });
  it('unknown POS / CEFR are not guessed', () => {
    expect(by('thing')).toMatchObject({ pos: null, flags: ['unknown_pos'] });
    expect(by('odd')).toMatchObject({ external_cefr: null, flags: ['unknown_cefr'] });
  });
  it('report counts and duplicate key detection', () => {
    expect(report).toMatchObject({ rows: 6, by_cefr: { A1: 4, B1: 1, unknown: 1 }, errors: [] });
    const dup = importCefrj(`${HEADER}\napple,noun,A1,,,\napple,noun,A2,,,`);
    expect(dup.report.errors).toEqual([
      'Row 3: duplicate source_record_key cefrj-vocabulary-profile@1.5:apple|noun',
    ]);
  });
});

describe('pinned CEFR-J 1.5 file (content/sources/cefrj-1.5)', () => {
  const dir = join(__dirname, '../../../content/sources/cefrj-1.5');
  const meta = JSON.parse(readFileSync(join(dir, 'SOURCE.json'), 'utf8'));
  const bytes = readFileSync(join(dir, meta.file));

  it('matches the recorded SHA-256 and imports all 7 799 rows without errors', () => {
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(meta.sha256);
    const { report } = importCefrj(bytes.toString('utf8'));
    expect(report.errors).toEqual([]);
    expect(report.rows).toBe(7799);
    expect(report.by_cefr).toEqual({ A1: 1164, A2: 1411, B1: 2446, B2: 2778 });
    expect(report.flags.unknown_pos ?? 0).toBe(0);
    expect(report.flags.variant_candidates).toBe(167);
  });
});
