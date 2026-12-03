/** Shared content preflight (Shared Contract v1.0 §2–§4, §10). Лише синтетичні fixtures. */
import {
  NORMALIZATION_PROFILE as TOOLS_PROFILE,
  normalizeTypedAnswer,
} from '@ew/content-tools/enrich';
import { describe, expect, it } from 'vitest';
import {
  NORMALIZATION_PROFILE,
  containScale,
  filterDistractorPool,
  isEligibleDistractor,
  normalizeForm,
  preflightContentPackage,
  viewportEligibility,
  type GameContentItem,
} from '../src/index';

const item = (
  n: number,
  en: string,
  uk: string,
  extra: Partial<GameContentItem> = {},
): GameContentItem => ({
  learning_item_id: `li-${n}`,
  sense_id: `s-${n}`,
  english_display_form: en,
  ukrainian_display_form: uk,
  accepted_forms: [
    { lang: 'en', value: en },
    { lang: 'uk', value: uk },
  ],
  pictogram_id: `p-${n}`,
  audio_asset_id: `a-${n}`,
  ...extra,
});

const five = [
  item(1, 'cat', 'кіт'),
  item(2, 'dog', 'собака'),
  item(3, 'sun', 'сонце'),
  item(4, 'tree', 'дерево'),
  item(5, 'house', 'будинок'),
];

describe('normalizeForm', () => {
  it('той самий профіль, що в content-tools (ТЗ §6.8)', () => {
    expect(NORMALIZATION_PROFILE).toBe(TOOLS_PROFILE);
    for (const s of ['  Don’t  Stop ', 'ICE cream', 'éclair', 'п`ять', 'Кіт']) {
      expect(normalizeForm(s)).toBe(normalizeTypedAnswer(s));
    }
  });
});

describe('preflightContentPackage', () => {
  it('валідний пакет із 5 item проходить (Catch: рівно 5)', () => {
    expect(preflightContentPackage(five, { count: { exact: 5 } })).toEqual({ ok: true });
  });

  it('неправильна кількість і мінімум', () => {
    const r = preflightContentPackage(five.slice(0, 4), { count: { exact: 5 } });
    expect(r).toEqual({
      ok: false,
      code: 'LEARN_GAME_INPUT_NOT_READY',
      reason_codes: [],
      issues: [
        {
          check: 'item_count',
          reason: null,
          detail: 'item count 4, expected 5',
          learning_item_ids: [],
        },
      ],
    });
    expect(preflightContentPackage(five, { count: { min: 5 } }).ok).toBe(true);
    expect(preflightContentPackage(five.slice(0, 4), { count: { min: 5 } }).ok).toBe(false);
  });

  it('дублі learning_item_id і sense_id', () => {
    const r = preflightContentPackage(
      [...five.slice(0, 4), { ...five[0]!, english_display_form: 'kitty' }],
      {
        count: { exact: 5 },
      },
    );
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe('LEARN_GAME_INPUT_NOT_READY');
      expect(r.issues.map((i) => i.detail)).toEqual(
        expect.arrayContaining(['duplicate learning_item_id li-1', 'duplicate sense_id s-1']),
      );
    }
  });

  it('гра повертає власний код помилки (Catch §2.2: CATCH_INPUT_NOT_READY)', () => {
    const r = preflightContentPackage(five.slice(0, 4), {
      count: { exact: 5 },
      errorCode: 'CATCH_INPUT_NOT_READY',
    });
    expect(r.ok === false && r.code).toBe('CATCH_INPUT_NOT_READY');
  });

  it('порожня display-форма', () => {
    const r = preflightContentPackage([...five.slice(0, 4), item(5, '  ', 'будинок')], {
      count: { exact: 5 },
    });
    expect(r.ok).toBe(false);
  });

  it('CONTENT_AMBIGUOUS: видима відповідь одного item прийнятна для іншого sense', () => {
    const hand = item(6, 'hand', 'рука');
    const arm = item(7, 'arm', 'рука');
    const r = preflightContentPackage([...five.slice(0, 3), hand, arm], { count: { exact: 5 } });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason_codes).toEqual(['CONTENT_AMBIGUOUS']);
      expect(r.issues[0]!.check).toBe('cross_sense_conflict');
      expect(r.issues[0]!.learning_item_ids).toEqual(['li-6', 'li-7']);
    }
    const viaAccepted = item(8, 'big', 'великий', {
      accepted_forms: [
        { lang: 'en', value: 'big' },
        { lang: 'en', value: 'Large' },
        { lang: 'uk', value: 'великий' },
      ],
    });
    const large = item(9, 'large', 'величезний');
    expect(preflightContentPackage([viaAccepted, large], { count: { exact: 2 } }).ok).toBe(false);
  });

  it('ASSET_NOT_READY лише коли гра вимагає asset', () => {
    const noPic = [
      ...five.slice(0, 4),
      item(5, 'house', 'будинок', { pictogram_id: null, audio_asset_id: null }),
    ];
    expect(preflightContentPackage(noPic, { count: { exact: 5 } }).ok).toBe(true);
    const r = preflightContentPackage(noPic, {
      count: { exact: 5 },
      requirePictogram: true,
      requireAudio: true,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason_codes).toEqual(['ASSET_NOT_READY']);
      expect(r.issues).toHaveLength(2);
    }
  });

  it('детермінований результат незалежно від повторного виклику', () => {
    const bad = [item(6, 'hand', 'рука'), item(7, 'arm', 'рука')];
    expect(preflightContentPackage(bad, { count: { exact: 2 } })).toEqual(
      preflightContentPackage(bad, { count: { exact: 2 } }),
    );
  });
});

describe('дистрактори (Shared §4; синоніми — з accepted_answers, ТЗ §6.5)', () => {
  const cat = five[0]!;

  it('не correct sense, не синонім, не та сама піктограма', () => {
    expect(isEligibleDistractor(cat, cat, 'text_en')).toBe(false);
    expect(isEligibleDistractor(cat, { ...five[1]!, sense_id: 's-1' }, 'text_en')).toBe(false);
    const kitty = item(10, 'kitty', 'котик', {
      accepted_forms: [
        { lang: 'en', value: 'kitty' },
        { lang: 'en', value: 'cat' },
        { lang: 'uk', value: 'котик' },
      ],
    });
    expect(isEligibleDistractor(cat, kitty, 'text_en')).toBe(false);
    expect(isEligibleDistractor(cat, five[1]!, 'text_en')).toBe(true);
    expect(isEligibleDistractor(cat, { ...five[1]!, pictogram_id: 'p-1' }, 'pictogram')).toBe(
      false,
    );
    expect(isEligibleDistractor(cat, { ...five[1]!, pictogram_id: null }, 'pictogram')).toBe(false);
    expect(isEligibleDistractor(cat, { ...five[1]!, pictogram_id: null }, 'text_uk')).toBe(true);
  });

  it('filterDistractorPool прибирає дублі видимої форми та sense і звітує про нестачу', () => {
    const dupDog = item(11, 'Dog', 'пес');
    const pool = [five[1]!, dupDog, five[2]!, five[3]!];
    const r = filterDistractorPool(cat, pool, 'text_en', 3);
    expect(r).toEqual({ ok: true, candidates: [five[1], five[2], five[3]] });
    expect(filterDistractorPool(cat, pool, 'text_en', 4)).toEqual({
      ok: false,
      reason: 'DISTRACTOR_POOL_INSUFFICIENT',
    });
  });
});

describe('viewport (Shared §10)', () => {
  const scene = { width: 390, height: 620 };

  it('contain-scale без stretch', () => {
    expect(containScale({ width: 390, height: 620 }, scene)).toBe(1);
    expect(containScale({ width: 780, height: 620 }, scene)).toBe(1);
    expect(containScale({ width: 195, height: 1000 }, scene)).toBe(0.5);
  });

  it('нижче minPlayScale гри — VIEWPORT_NOT_ELIGIBLE (Catch: 0.80)', () => {
    expect(viewportEligibility({ width: 390, height: 496 }, scene, 0.8)).toEqual({
      ok: true,
      scale: 0.8,
    });
    const low = viewportEligibility({ width: 800, height: 360 }, scene, 0.8);
    expect(low.ok).toBe(false);
    expect(() => containScale({ width: 1, height: 1 }, { width: 0, height: 1 })).toThrow(
      RangeError,
    );
  });
});
