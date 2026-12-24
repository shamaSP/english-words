/** Формальні питання TEST — ТЗ v1.2 §9.5, §9.6, §9.10, §6.8; ADR-0011. */
import { describe, expect, it } from 'vitest';
import {
  ambiguousTranslation,
  type TestItem,
  chooseDistractors,
  evaluateTestAnswer,
  exerciseFor,
  interleave,
  letterTiles,
  misspellings,
  exerciseForQuestion,
  normalizeTyped,
  optionOrder,
  testableIn,
  timeLimitMs,
} from '../src';

const item = (
  id: string,
  en: string,
  uk: string,
  group: string,
  lvl = 1,
  img = true,
): TestItem => ({
  learningItemId: id,
  english: en,
  ukrainian: uk,
  difficultyLevel: lvl,
  semanticGroup: group,
  imageUrl: img ? `/media/${id}.svg` : null,
  audioEnUrl: `/media/${id}.mp3`,
  audioUkUrl: null,
  acceptedEn: [en],
  acceptedUk: [uk],
});
const cat = { ...item('a1', 'cat', 'кіт', 'animals'), acceptedUk: ['кіт', 'кішка'] };
const POOL = [
  cat,
  item('a2', 'dog', 'собака', 'animals'),
  item('b1', 'apple', 'яблуко', 'food'),
  item('b2', 'bread', 'хліб', 'food'),
  item('c1', 'car', 'машина', 'transport', 2),
  item('c2', 'bus', 'автобус', 'transport'),
  item('d1', 'red', 'червоний', 'colors', 1, false),
  { ...item('d2', 'kitty', 'кішка', 'pets'), acceptedUk: ['кішка'] },
];

describe('channels → exercises (§9.5)', () => {
  it('reader / emerging / pre_reader', () => {
    expect(
      ['EN_TO_UA', 'UA_TO_EN', 'IMAGE_OR_AUDIO'].map((c) =>
        exerciseFor(c as never, 'independent_reader', cat),
      ),
    ).toEqual(['EX-02', 'EX-06', 'EX-03']);
    expect(exerciseFor('UA_TO_EN', 'emerging_reader', cat)).toBe('EX-01');
    expect(
      ['EN_TO_UA', 'UA_TO_EN', 'IMAGE_OR_AUDIO'].map((c) =>
        exerciseFor(c as never, 'pre_reader', cat),
      ),
    ).toEqual(['AUDIO-IMAGE', 'UA-AUDIO-EN-AUDIO', 'IMAGE-EN-AUDIO']);
    const noImg = POOL[6]!;
    expect(exerciseFor('IMAGE_OR_AUDIO', 'independent_reader', noImg)).toBe('AUDIO-UA');
    expect(testableIn('pre_reader', noImg)).toBe(false);
    expect(testableIn('independent_reader', noImg)).toBe(true);
  });
});

describe('options', () => {
  it('3 distractors, other groups, never another accepted meaning, deterministic', () => {
    const d = chooseDistractors(cat, POOL, 'EX-02', 'seed-1');
    expect(d).toHaveLength(3);
    for (const x of d) {
      expect(x.semanticGroup).not.toBe('animals');
      expect(x.learningItemId).not.toBe('d2'); // «кішка» — прийнята відповідь для cat
    }
    expect(chooseDistractors(cat, POOL, 'EX-02', 'seed-1')).toEqual(d);
    const o = optionOrder(cat, d, 'seed-1');
    expect(o).toHaveLength(4);
    expect(o).toContain(cat);
  });
  it('picture options only from items with pictures', () => {
    for (const s of ['1', '2', '3', '4'])
      expect(chooseDistractors(cat, POOL, 'AUDIO-IMAGE', s).every((x) => x.imageUrl)).toBe(true);
  });
});

describe('evaluation (§6.8, §9.10)', () => {
  it('choice: only the item itself is correct; late → timeout', () => {
    expect(
      evaluateTestAnswer(cat, 'EX-02', { kind: 'choice', selectedItemId: 'a1' }, false).correctness,
    ).toBe('correct');
    expect(
      evaluateTestAnswer(cat, 'EX-02', { kind: 'choice', selectedItemId: 'b1' }, false).correctness,
    ).toBe('incorrect');
    expect(
      evaluateTestAnswer(cat, 'EX-02', { kind: 'choice', selectedItemId: 'a1' }, true).correctness,
    ).toBe('timeout');
    expect(evaluateTestAnswer(cat, 'EX-02', { kind: 'timeout' }, false).correctness).toBe(
      'timeout',
    );
  });
  it('typed EX-06: normalization, exact match, typo fails', () => {
    expect(normalizeTyped('  Ice  Cream ')).toBe('ice cream');
    expect(normalizeTyped('don’t')).toBe("don't");
    expect(
      evaluateTestAnswer(cat, 'EX-06', { kind: 'typed', text: ' CAT ' }, false).correctness,
    ).toBe('correct');
    expect(
      evaluateTestAnswer(cat, 'EX-06', { kind: 'typed', text: 'kat' }, false).correctness,
    ).toBe('incorrect');
  });
});

describe('adaptive timer (§9.10)', () => {
  const base = {
    exercise: 'EX-02' as const,
    mode: 'adaptive' as const,
    difficultyLevel: 2,
    recent: [],
  };
  it('base × age × difficulty, clamped', () => {
    expect(timeLimitMs({ ...base, age: 15 })).toBe(8000);
    expect(timeLimitMs({ ...base, age: 6 })).toBe(10400);
    expect(timeLimitMs({ ...base, age: 9, difficultyLevel: 4 })).toBe(11520);
    expect(timeLimitMs({ ...base, age: null, difficultyLevel: 1 })).toBe(7200);
    expect(timeLimitMs({ ...base, exercise: 'EX-06', age: 6, difficultyLevel: 4 })).toBe(23400);
    expect(timeLimitMs({ ...base, mode: 'untimed', age: 9 })).toBeNull();
    expect(timeLimitMs({ ...base, mode: 'extended_x2', age: 15 })).toBe(16000);
  });
  it('adapts to the last answers of this type', () => {
    const r = (correct: boolean, ms = 4000) => ({ correct, responseTimeMs: ms, timeLimitMs: 8000 });
    expect(timeLimitMs({ ...base, age: 15, recent: Array(10).fill(r(false)) })).toBe(8800);
    expect(
      timeLimitMs({
        ...base,
        age: 15,
        recent: [...Array(3).fill(r(false)), ...Array(7).fill(r(true))],
      }),
    ).toBe(8400);
    expect(timeLimitMs({ ...base, age: 15, recent: Array(10).fill(r(true, 2000)) })).toBe(7200);
    expect(timeLimitMs({ ...base, age: 15, recent: Array(10).fill(r(true, 4000)) })).toBe(7600);
    expect(timeLimitMs({ ...base, age: 15, recent: Array(4).fill(r(false)) })).toBe(8000);
  });
});

describe('interleave (D-39 п. 2)', () => {
  it('mixes words and formats; the same word or format is never twice in a row when avoidable', () => {
    const q = (itemId: string) =>
      (['EN_TO_UA', 'UA_TO_EN', 'IMAGE_OR_AUDIO'] as const).map((channel, k) => ({
        itemId,
        channel,
        exercise: ['EX-02', 'LETTERS', 'EX-03'][k]!,
      }));
    for (const seed of ['a', 'b', 'c', 'd']) {
      const out = interleave([q('x'), q('y'), q('z')], seed);
      expect(out).toHaveLength(9);
      for (let i = 1; i < out.length; i++) expect(out[i]!.itemId).not.toBe(out[i - 1]!.itemId);
    }
    const orders = new Set(
      ['a', 'b', 'c', 'd', 'e'].map((s) =>
        interleave([q('x'), q('y'), q('z')], s)
          .map((o) => o.itemId + o.channel)
          .join(),
      ),
    );
    expect(orders.size).toBeGreaterThan(1);
  });
});

describe('D-39 formats', () => {
  const isWord = (w: string) => ['apple', 'cat', 'car', 'cut', 'cot', 'act'].includes(w);
  it('misspellings: 3 distinct non-words close in length, deterministic', () => {
    const m = misspellings('apple', 't1', isWord);
    expect(m).toHaveLength(3);
    expect(new Set(m).size).toBe(3);
    for (const x of m) {
      expect(x).not.toBe('apple');
      expect(isWord(x)).toBe(false);
      expect(Math.abs(x.length - 5)).toBeLessThanOrEqual(1);
    }
    expect(misspellings('apple', 't1', isWord)).toEqual(m);
    expect(misspellings('ox', 't1', isWord)).toEqual([]);
  });
  it('misspellings keep the letter case of the word, so a capital never gives the answer away', () => {
    for (let i = 0; i < 20; i++) {
      const lower = misspellings('monday', `t${i}`, isWord);
      expect(lower).toHaveLength(3);
      expect(misspellings('Monday', `t${i}`, isWord)).toEqual(
        lower.map((x) => x[0]!.toUpperCase() + x.slice(1)),
      );
      for (const x of misspellings('JPEG', `t${i}`, isWord)) expect(x).toMatch(/^[A-Z]+$/);
    }
    // Регістр «iPhone» для помилки не відтворити — цей формат слову не дається.
    expect(misspellings('iPhone', 't1', isWord)).toEqual([]);
    const phone = { ...cat, english: 'iPhone' };
    for (let i = 0; i < 20; i++)
      expect(
        exerciseForQuestion('UA_TO_EN', 'independent_reader', phone, `t${i}`, { isWord }),
      ).toBe('LETTERS');
  });
  it('letter tiles: all letters of the word plus 2 extra', () => {
    const t = letterTiles('apple', 's');
    expect(t).toHaveLength(7);
    expect([...t].sort().join('')).toContain('a');
    for (const c of 'apple') expect(t.filter((x) => x === c).length).toBeGreaterThanOrEqual(1);
  });
  it('channel B for readers rotates letters / spelling / choice; no typing in TEST', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++)
      seen.add(exerciseForQuestion('UA_TO_EN', 'independent_reader', cat, `tok${i}`, { isWord })!);
    expect(seen.has('LETTERS')).toBe(true);
    expect(seen.has('SPELLING') || seen.has('EX-01')).toBe(true);
    expect(seen.has('EX-06')).toBe(false);
    const typing = new Set<string>();
    for (let i = 0; i < 40; i++)
      typing.add(
        exerciseForQuestion('UA_TO_EN', 'independent_reader', cat, `tok${i}`, {
          isWord,
          allowTyping: true,
        })!,
      );
    expect(typing.has('EX-06')).toBe(true);
  });
  it('letters are graded like typed text and have no timer', () => {
    expect(
      evaluateTestAnswer(cat, 'LETTERS', { kind: 'typed', text: 'cat' }, false).correctness,
    ).toBe('correct');
    expect(
      timeLimitMs({
        exercise: 'LETTERS',
        mode: 'adaptive',
        age: 9,
        difficultyLevel: 1,
        recent: [],
      }),
    ).toBeNull();
  });
});

describe('ambiguousTranslation: повний друк лише для однозначного перекладу', () => {
  const w = (id: string, english: string, ukrainian: string, acceptedUk: string[] = []) => ({
    learningItemId: id,
    english,
    ukrainian,
    acceptedUk,
  });
  const pool = [
    w('1', 'bike', 'велосипед'),
    w('2', 'bicycle', 'Велосипе\u0301д'),
    w('3', 'cat', 'кіт', ['кішка']),
    w('4', 'she-cat', 'кішка'),
  ];
  it('той самий переклад в іншого слова (і прийнятий варіант, і наголос) — неоднозначно', () => {
    expect(ambiguousTranslation(pool[0]!, pool)).toBe(true);
    expect(ambiguousTranslation(pool[1]!, pool)).toBe(true);
    expect(ambiguousTranslation(pool[3]!, pool)).toBe(true);
    expect(ambiguousTranslation(pool[2]!, pool)).toBe(false);
  });
});
