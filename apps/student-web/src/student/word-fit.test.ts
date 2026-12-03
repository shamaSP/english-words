/** D-42: три кеглі слова на картці LEARN — кожне слово словника влазить у поле картки. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fitWord, WORD_MAX_WIDTH, WORD_SIZES, wordWidthEm } from './word-fit';

const DIR = join(__dirname, '../../../../content/enrichment/stage1');
const words = [
  ...new Set(
    readdirSync(DIR)
      .filter((f) => f.endsWith('.enriched.json'))
      .flatMap((f) =>
        (
          JSON.parse(readFileSync(join(DIR, f), 'utf8')) as {
            english_form: string;
            content_status: string;
          }[]
        )
          .filter((i) => i.content_status !== 'blocked')
          .map((i) => i.english_form),
      ),
  ),
];

describe('fitWord (D-42)', () => {
  it('три кеглі відрізняються помірно: крок 12–18 %', () => {
    for (let i = 1; i < WORD_SIZES.length; i++) {
      const step = WORD_SIZES[i]! / WORD_SIZES[i - 1]!;
      expect(step).toBeGreaterThan(0.82);
      expect(step).toBeLessThan(0.88);
    }
  });

  it('словник не порожній', () => {
    expect(words.length).toBeGreaterThan(1500);
  });

  it('кожне слово словника влазить у поле картки (кожен рядок)', () => {
    const over = words.filter((w) => {
      const fit = fitWord(w);
      const lines = fit.wraps ? w.split(' ') : [w];
      return lines.some((l) => wordWidthEm(l) * fit.fontCqi > WORD_MAX_WIDTH + 1e-9);
    });
    expect(over).toEqual([]);
  });

  it('найдовші слова словника — третім кеглем, без стискання й переносу', () => {
    for (const w of ['communication', 'uncomfortable', 'championship', 'embarrassing']) {
      expect(fitWord(w)).toEqual({ size: 3, fontCqi: WORD_SIZES[2], wraps: false });
    }
  });

  it('короткі й середні слова — найбільшим кеглем, довгі — середнім', () => {
    for (const w of ['cat', 'apple', 'teacher', 'computer', 'butterfly']) {
      expect(fitWord(w).size).toBe(1);
    }
    for (const w of ['grandmother', 'conversation', 'information']) {
      expect(fitWord(w).size).toBe(2);
    }
  });

  it('найбільший кегль має переважна більшість слів (≥ 90 %)', () => {
    const big = words.filter((w) => fitWord(w).size === 1).length;
    expect(big / words.length).toBeGreaterThan(0.9);
  });

  it('фраза, ширша за поле, переноситься; одне надшироке слово — стискається до ширини поля', () => {
    expect(fitWord('graphic designer')).toMatchObject({ size: 3, wraps: true });
    const huge = fitWord('pneumonoultramicroscopicsilicovolcanoconiosis');
    expect(huge.wraps).toBe(false);
    expect(huge.fontCqi).toBeLessThan(WORD_SIZES[2]);
    expect(
      wordWidthEm('pneumonoultramicroscopicsilicovolcanoconiosis') * huge.fontCqi,
    ).toBeLessThanOrEqual(WORD_MAX_WIDTH);
  });
});
