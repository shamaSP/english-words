import { describe, expect, it } from 'vitest';
import { buildMediaReport, type MediaItemInput } from '../src/media/media-report.ts';
import { checkPenSvg, circle, flatten, mirrorX, renderPen, scalePath } from '../src/media/pen.ts';
import { matchPictograms, sharedPrimaries, type PictogramInput } from '../src/media/pictograms.ts';
import { EN_GB, PROFILES, planTts, textHash, ttsTexts, type TtsSource } from '../src/media/tts.ts';

const pin = (
  english_form: string,
  image_mode: PictogramInput['image_mode'] = 'direct',
): PictogramInput => ({
  key: english_form,
  english_form,
  image_mode,
});

describe('matchPictograms — pen catalog only (DS §9A: no mixed icon families)', () => {
  const by = Object.fromEntries(
    matchPictograms(
      [pin('apple'), pin('family', 'scene'), pin('unicorn'), pin('idea', 'none')],
      new Set(['apple', 'family']),
    ).map((m) => [m.key, m]),
  );
  it('proposes the pen pictogram; scene words get medium confidence', () => {
    expect(by.apple).toMatchObject({
      status: 'proposed',
      primary: 'pen:apple',
      confidence: 'high',
    });
    expect(by.family).toMatchObject({
      status: 'proposed',
      primary: 'pen:family',
      confidence: 'medium',
    });
  });
  it('never substitutes a missing pictogram (Shared Contract §2) and skips image_mode none', () => {
    expect(by.unicorn).toMatchObject({ status: 'missing_custom_required', primary: null });
    expect(by.idea).toMatchObject({ status: 'not_applicable' });
  });
  it('reports shared primaries (Shared Contract §4)', () => {
    const m = matchPictograms([pin('a'), { ...pin('a'), key: 'b' }], new Set(['a']));
    expect([...sharedPrimaries(m)]).toEqual([['pen:a', ['a', 'b']]]);
  });
});

describe('pen renderer (DS §8–9A)', () => {
  const layers = [
    { hatch: circle(48, 48, 20), spacing: 2 },
    { role: 'outline' as const, d: circle(48, 48, 30), inner: 0.9 },
    { d: 'M20 20 L76 76' },
    { fill: circle(48, 48, 3) },
  ];
  it('is deterministic: same name + spec give identical SVG; another name gives different jitter', () => {
    const a = renderPen('apple', layers);
    expect(renderPen('apple', layers)).toBe(a);
    expect(renderPen('pear', layers)).not.toBe(a);
  });
  it('produces one-colour, background-free SVG (§9A)', () => {
    const svg = renderPen('apple', layers);
    expect(checkPenSvg(svg)).toEqual([]);
    expect(svg).toMatch(/stroke="currentColor"/);
    expect(svg).toMatch(/clip-rule="evenodd"/);
    expect(checkPenSvg(svg.replace('currentColor', '#ff0000'))).toContain('hard-coded colour');
  });
  it('flattens paths, mirrors and scales geometry', () => {
    const [poly] = flatten('M10 10 L20 10 L20 20 Z');
    expect(poly!.closed).toBe(true);
    expect(poly!.pts.at(-1)).toEqual([10, 10]);
    expect(mirrorX('M10 20 C30 40 50 60 70 80')).toBe('M86 20 C66 40 46 60 26 80');
    expect(scalePath('M0 0 L10 0 L10 10 L0 10 Z', 0.5)).toBe(
      'M2.5 2.5 L7.5 2.5 L7.5 7.5 L2.5 7.5 Z',
    );
    expect(() => flatten('m0 0 l1 1')).toThrow(/relative/);
  });
});

const src = (key: string, en: string, uk: string, us: string[] = []): TtsSource => ({
  key,
  english_form: en,
  ukrainian_meaning: uk,
  accepted_answers: [
    { lang: 'uk', value: uk, locale: 'uk-UA' },
    { lang: 'en', value: en, locale: 'en-GB' },
    ...us.map((v) => ({ lang: 'en', value: v, locale: 'en-US' })),
  ],
});

describe('planTts (Dictionary §7, §16; ТЗ §6.5)', () => {
  it('voices en-GB form, en-US variants and the Ukrainian meaning', () => {
    expect(ttsTexts(src('k', 'biscuit', 'печиво', ['cookie']))).toEqual([
      { locale: 'en-GB', text: 'biscuit' },
      { locale: 'en-US', text: 'cookie' },
      { locale: 'uk-UA', text: 'печиво' },
    ]);
  });
  it('dedupes by text + profile and keys files by hash', () => {
    const jobs = planTts([
      src('a', 'bank', 'банк'),
      src('b', 'bank', 'банк'),
      src('c', 'pen', 'ручка'),
    ]);
    expect(jobs).toHaveLength(4);
    expect(jobs.find((j) => j.input_text === 'bank')!.item_keys).toEqual(['a', 'b']);
    expect(
      jobs.every((j) =>
        new RegExp(`^media/audio/${j.locale}/[0-9a-f]{16}\\.mp3$`).test(j.object_key),
      ),
    ).toBe(true);
    expect(textHash(EN_GB, 'bank')).not.toBe(
      textHash({ ...EN_GB, generation_profile_version: 'x' }, 'bank'),
    );
  });
  it('voices Ukrainian with the explicit stress mark only (owner decision 10.11.2026)', () => {
    const jobs = planTts([src('a', 'banana', 'банан')], PROFILES, { банан: 'бана\u0301н' });
    expect(jobs.find((j) => j.locale === 'uk-UA')!.input_text).toBe('бана\u0301н');
    expect(jobs.find((j) => j.locale === 'en-GB')!.input_text).toBe('banana');
    expect(PROFILES['uk-UA'].pad_ms).toBe(400);
  });
});

describe('buildMediaReport (Dictionary §12, §14; ТЗ §6.6, §30)', () => {
  const items: MediaItemInput[] = Array.from({ length: 15 }, (_, i) => ({
    key: `k${i}`,
    english_form: `w${i}`,
    categories: ['c'],
    semantic_group: `g${i}`,
    image_mode: 'direct',
    content_status: 'needs_review',
  }));
  const matches = items.map((it, i) => ({
    key: it.key,
    status: i < 14 ? ('proposed' as const) : ('missing_custom_required' as const),
    primary: i < 14 ? `icon${i}` : null,
    confidence: i < 14 ? ('high' as const) : null,
    candidates: [],
    flags: [],
  }));
  const jobs = planTts(items.map((it) => src(it.key, it.english_form, `у${it.key}`)));
  const results = jobs.map((j, i) => ({
    text_hash: j.text_hash,
    object_key: j.object_key,
    sha256: 'x',
    bytes: 1,
    duration_ms: i === 0 ? 9000 : 700,
    speech_span_ms: 400,
    speech_segments: 1,
    status: 'generated' as const,
  }));

  it('counts category blocks only with image + en audio, never marks media approved', () => {
    const { report, items: media } = buildMediaReport({
      batch_id: 'b',
      items,
      categories: ['c'],
      matches,
      jobs,
      results,
    });
    expect(report.categories.c).toEqual({
      items: 15,
      with_image_and_audio: 14,
      blocks_with_image_and_audio: 2,
      launchable_with_media: false,
    });
    expect(report.approved).toEqual({ pictograms: 0, audio: 0 });
    expect(media.find((m) => m.key === 'k14')!.warnings).toContain('missing_pictogram');
  });
  it('counts as approved only files whose sha256 a human approved', () => {
    const pictogramSha = Object.fromEntries(
      matches.filter((m) => m.primary).map((m) => [m.primary!, `p-${m.primary}`]),
    );
    const approvedSha = new Set(['p-icon0', 'x']);
    const { report, items: media } = buildMediaReport({
      batch_id: 'b',
      items,
      categories: ['c'],
      matches,
      jobs,
      results,
      pictogramSha,
      approvedSha,
    });
    expect(report.approved).toEqual({ pictograms: 1, audio: jobs.length });
    expect(media.find((m) => m.key === 'k0')!.pictogram.approval).toBe('approved');
    expect(media.find((m) => m.key === 'k1')!.pictogram.approval).toBe('proposed');
  });
  it('flags suspicious audio but keeps the channel, and missing audio disables it', () => {
    const { items: media } = buildMediaReport({
      batch_id: 'b',
      items,
      categories: ['c'],
      matches,
      jobs,
      results: results.slice(1),
    });
    const first = jobs[0]!.item_keys[0]!;
    expect(media.find((m) => m.key === first)!.warnings).toContain(
      `missing_audio:${jobs[0]!.locale}`,
    );
    const warned = buildMediaReport({
      batch_id: 'b',
      items,
      categories: ['c'],
      matches,
      jobs,
      results,
    }).items.find((m) => m.key === first)!;
    expect(warned.warnings).toContain(`audio_suspicious:${jobs[0]!.locale}`);
  });
});
