/**
 * Звіряння списку викладача з базою (ERRATA E-29, docs/CLASS_WORD_LISTS_PLAN.md C2) — чиста функція, синтетичні слова.
 */
import { WordListCheck } from '@ew/contracts/classes';
import { describe, expect, it } from 'vitest';
import {
  type BaseWord,
  checkWordList,
  editDistance,
  normalizeEnglish,
  parseListLine,
} from '../src/classroom/word-list';

let n = 0;
function word(
  english_form: string,
  ukrainian_meaning: string,
  o: Partial<BaseWord> = {},
): BaseWord {
  n += 1;
  return {
    learning_item_id: `00000000-0000-5000-8000-${String(n).padStart(12, '0')}`,
    english_form,
    ukrainian_meaning,
    part_of_speech: 'noun',
    transcription: null,
    has_audio: true,
    has_image: false,
    in_class: false,
    english_variants: [english_form],
    ukrainian_variants: [ukrainian_meaning],
    ...o,
  };
}

const BASE: BaseWord[] = [
  word('cat', 'кіт', { in_class: true }),
  word('colour', 'колір', { english_variants: ['colour', 'color'] }),
  word('save', 'рятувати', { part_of_speech: 'verb' }),
  word('save', 'зберігати', { part_of_speech: 'verb', has_audio: false }),
  word('go', 'йти', { part_of_speech: 'verb' }),
  word('today', 'сьогодні', { has_audio: false, part_of_speech: 'adverb' }),
  word("don't", 'не (роби)'),
  word('graphic designer', 'графічний дизайнер', {
    ukrainian_variants: ['графічний дизайнер', 'графічна дизайнерка'],
  }),
  word('typography', 'типографіка'),
  word('box', 'коробка'),
  word('study', 'вчитися', { part_of_speech: 'verb' }),
];

const check = (text: string) => {
  const r = checkWordList('00000000-0000-5000-8000-0000000000aa', text, BASE);
  WordListCheck.parse(r);
  return r;
};
const one = (text: string) => check(text).lines[0];

describe('parseListLine', () => {
  it('splits word and translation by tab, dash or equals; drops numbering and bullets', () => {
    expect(parseListLine('poster — плакат')).toEqual({ english: 'poster', translation: 'плакат' });
    expect(parseListLine('poster\tплакат')).toEqual({ english: 'poster', translation: 'плакат' });
    expect(parseListLine('1. poster - плакат')).toEqual({
      english: 'poster',
      translation: 'плакат',
    });
    expect(parseListLine('• poster = плакат')).toEqual({
      english: 'poster',
      translation: 'плакат',
    });
    expect(parseListLine('  well-known ')).toEqual({ english: 'well-known', translation: null });
  });

  it.each([
    ['dog: собака', 'dog', 'собака'],
    ['bird, птах', 'bird', 'птах'],
    ['cat- кіт', 'cat', 'кіт'],
    ['cat -кіт', 'cat', 'кіт'],
    ['cat-кіт', 'cat', 'кіт'],
    ['tree дерево', 'tree', 'дерево'],
    ['tree (дерево)', 'tree', 'дерево'],
    ['its — його (про предмет)', 'its', 'його (про предмет)'],
    ['2) well-known: відомий, знаний', 'well-known', 'відомий, знаний'],
    ['graphic designer графічний дизайнер', 'graphic designer', 'графічний дизайнер'],
    ['cat: кіт — тварина', 'cat', 'кіт — тварина'],
    ['T-shirt — футболка', 'T-shirt', 'футболка'],
  ])('splits «%s» where the Ukrainian translation starts', (line, english, translation) => {
    expect(parseListLine(line)).toEqual({ english, translation });
  });

  it('does not guess: mixed alphabets in one word, translation first, several English words', () => {
    // «с» і «а» — кирилиця.
    expect(one('black \u0441at')).toMatchObject({ status: 'invalid' });
    expect(one('c\u0430t')).toMatchObject({ status: 'invalid' });
    expect(one('дім house')).toMatchObject({ status: 'invalid' });
    expect(one('дім — house')).toMatchObject({ status: 'invalid' });
    expect(one('cat, dog')).toMatchObject({ status: 'invalid', translation: null });
  });

  it('a very long run of separators is parsed in linear time', () => {
    const started = performance.now();
    parseListLine(`cat${' -'.repeat(100_000)}кіт`);
    parseListLine(`cat${':'.repeat(200_000)}кіт`);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe('normalizeEnglish', () => {
  it('drops outer quotes and punctuation only', () => {
    expect(normalizeEnglish(' «Don’t stop!» ')).toBe("don't stop");
    expect(normalizeEnglish('!!!')).toBe('');
  });

  it('a very long run of marks is trimmed in linear time (CodeQL polynomial regex)', () => {
    const started = performance.now();
    normalizeEnglish(`${'!'.repeat(200_000)}x`);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe('checkWordList', () => {
  it('ignores case, spaces, typographic apostrophes, final punctuation and leading to/a/the', () => {
    expect(one('  CAT. ')).toMatchObject({ status: 'in_class', english: 'cat' });
    expect(one('Don’t')).toMatchObject({ status: 'found' });
    expect(one('to go')).toMatchObject({ status: 'found', matches: [{ english_form: 'go' }] });
    expect(one('the box')).toMatchObject({ status: 'found' });
    expect(one('Graphic   Designer')).toMatchObject({ status: 'found' });
  });

  it('finds en-US spelling through accepted variants and says so', () => {
    expect(one('color')).toMatchObject({
      status: 'found',
      via_variant: true,
      matches: [{ english_form: 'colour' }],
    });
  });

  it('several meanings: teacher chooses, unless the translation picks one', () => {
    const l = one('save');
    expect(l.status).toBe('choose');
    expect(l.matches.map((m) => m.ukrainian_meaning)).toEqual(['рятувати', 'зберігати']);
    expect(one('save — зберігати')).toMatchObject({
      status: 'found',
      translation_differs: false,
      matches: [{ ukrainian_meaning: 'зберігати', has_audio: false }],
    });
    expect(one('save — економити')).toMatchObject({ status: 'choose', translation_differs: true });
    expect(one('graphic designer — графічна дизайнерка').matches).toHaveLength(1);
  });

  it('a different translation of a single-meaning word is flagged, not dropped', () => {
    expect(one('box - ящик')).toMatchObject({ status: 'found', translation_differs: true });
  });

  it('not found: base form and typo hints, never for very short words', () => {
    expect(one('boxes')).toMatchObject({ status: 'not_found', suggestions: ['box'] });
    expect(one('studies').suggestions).toEqual(['study']);
    expect(one('typografy').suggestions).toEqual(['typography']);
    expect(one('colr')).toMatchObject({ status: 'not_found', suggestions: ['colour'] });
    expect(one('dog')).toMatchObject({ status: 'not_found', suggestions: [] });
    expect(one('serendipity')).toMatchObject({ status: 'not_found', suggestions: [] });
  });

  it('duplicates, invalid lines, empty lines and the summary', () => {
    const r = check(
      ['cat', '', 'Cat', 'today', 'кіт', 'colour', 'save', 'x'.repeat(61), 'nope'].join('\n'),
    );
    expect(r.lines.map((l) => [l.line_no, l.status])).toEqual([
      [1, 'in_class'],
      [3, 'duplicate'],
      [4, 'found'],
      [5, 'invalid'],
      [6, 'found'],
      [7, 'choose'],
      [8, 'invalid'],
      [9, 'not_found'],
    ]);
    expect(r.summary).toEqual({
      lines: 8,
      in_class: 1,
      found_with_audio: 1,
      found_without_audio: 1,
      choose: 1,
      not_found: 1,
      duplicate: 1,
      invalid: 2,
    });
  });

  it('the same word with different translations is not a duplicate', () => {
    const r = check('save — рятувати\nsave — зберігати');
    expect(r.lines.map((l) => l.status)).toEqual(['found', 'found']);
  });
});

describe('editDistance', () => {
  it('counts an adjacent swap as one edit and stops early', () => {
    expect(editDistance('form', 'from', 1)).toBe(1);
    expect(editDistance('colour', 'color', 2)).toBe(1);
    expect(editDistance('abcdef', 'uvwxyz', 1)).toBe(2);
  });
});
