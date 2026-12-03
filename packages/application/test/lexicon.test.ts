/** Англійський лексикон для пасток Lane Runner (GAME-03 §3, §13; рішення власника 13.11.2026). */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { isEnglishWord } from '../src/learning/lexicon';
import {
  ENABLE1_3TO8,
  ENABLE1_3TO8_COUNT,
  ENABLE1_3TO8_SHA256,
} from '../src/learning/lexicon/enable1-3to8';

describe('ENABLE lexicon', () => {
  it('цілісність: кількість і SHA-256 збігаються з шапкою (файл не редагували вручну)', () => {
    expect(ENABLE1_3TO8.split(' ')).toHaveLength(ENABLE1_3TO8_COUNT);
    expect(createHash('sha256').update(ENABLE1_3TO8).digest('hex')).toBe(ENABLE1_3TO8_SHA256);
  });

  it('слова відсортовані й унікальні (умова бінарного пошуку); кожне слово знаходиться', () => {
    const words = ENABLE1_3TO8.split(' ');
    for (let i = 1; i < words.length; i++) expect(words[i - 1]! < words[i]!).toBe(true);
    for (let i = 0; i < words.length; i += 97) expect(isEnglishWord(words[i]!)).toBe(true);
    expect(isEnglishWord(words[0]!)).toBe(true);
    expect(isEnglishWord(words.at(-1)!)).toBe(true);
    expect(isEnglishWord('aa')).toBe(false);
    expect(isEnglishWord('zzzzzzzzz')).toBe(false);
  });

  it('справжні слова — так (heir, bar, cat), пастки-не-слова — ні (halr, hoir)', () => {
    for (const w of ['heir', 'HAIR', 'bar', 'cat', 'bread']) expect(isEnglishWord(w)).toBe(true);
    for (const w of ['halr', 'hoir', 'bkead']) expect(isEnglishWord(w)).toBe(false);
  });
});
