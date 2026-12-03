/**
 * Крок 7 pipeline — TTS (Dictionary Data Spec v1.0 §7, §9 крок 7, §16; ТЗ v1.2 §6.5, §24.4).
 * TS-частина лише планує завдання; синтез — `scripts/gemini_tts.py` через Gemini API TTS
 * (безкоштовний ключ AI Studio без картки; рішення власника 10.11.2026, D-01 не порушено).
 * Provider-agnostic: гра бачить лише asset. Дедуплікація за `text_hash` (provider/model/voice/locale/profile/text):
 * той самий вхід не перегенеровується (§11.3, §16 UNIQUE TTS cache).
 * Голос і наголоси — вибір власника 10.11.2026 за зразками (див. `content/enrichment/stage1/AUDIO_QA.md`).
 */
import { createHash } from 'node:crypto';

export type Locale = 'en-GB' | 'en-US' | 'uk-UA';

export interface TtsProfile {
  readonly generation_profile_version: string;
  readonly locale: Locale;
  readonly provider: 'gemini' | 'piper';
  readonly engine_version: string;
  readonly model: string;
  readonly voice: string;
  readonly speaker_id: number | null;
  readonly length_scale: number;
  readonly format: 'mp3';
  readonly bitrate_kbps: number;
  /** Тиша на початку й у кінці кліпу (вимога власника 06.11.2026). */
  readonly pad_ms: number;
  readonly license: {
    readonly model_license: string;
    readonly dataset: string;
    readonly dataset_license: string;
    readonly source_url: string;
    readonly model_revision: string;
    readonly attribution_text: string | null;
  };
}

const ENGINE = 'Gemini API generateContent v1beta (audio)';
const MODEL = 'gemini-3.1-flash-tts-preview';
const VOICE = 'Sulafat';
const LICENSE = {
  model_license: 'Gemini API Terms of Service (Google)',
  dataset: 'n/a — синтетичний голос Google',
  dataset_license: 'AI-generated output (Gemini API ToS)',
  source_url: 'https://ai.google.dev/gemini-api/docs/speech-generation',
  model_revision: 'preview, 2026-11',
  // Dictionary Data Spec §7: повідомляти, що голос згенеровано ШІ.
  attribution_text: 'Озвучку згенеровано ШІ (Google Gemini TTS).',
} as const;

const gemini = (locale: Locale, version: string): TtsProfile => ({
  generation_profile_version: version,
  locale,
  provider: 'gemini',
  engine_version: ENGINE,
  model: MODEL,
  voice: VOICE,
  speaker_id: null,
  length_scale: 1,
  format: 'mp3',
  bitrate_kbps: 64,
  pad_ms: 400,
  license: LICENSE,
});

/** ТЗ §6.5: primary — en-GB. */
export const EN_GB = gemini('en-GB', 'tts-en-gb-v3');
/** ТЗ §6.5: окремий asset для американського варіанта (cookie, candy…). */
export const EN_US = gemini('en-US', 'tts-en-us-v3');
/** ТЗ §6.5, §9.5: `ukrainian_audio_asset_id` — для pre_reader. Наголос задано явно (U+0301). */
export const UK_UA = gemini('uk-UA', 'tts-uk-ua-v3');

export const PROFILES: Readonly<Record<Locale, TtsProfile>> = {
  'en-GB': EN_GB,
  'en-US': EN_US,
  'uk-UA': UK_UA,
};

/**
 * Безкоштовна озвучка Piper (Rhasspy, локальний синтез у GitHub Actions; D-01) — лише en-GB.
 * Власник 26.11.2026 20:57: «Безкоштовним тоді голосом. Тільки англійські слова» (кредити Gemini вичерпано, HTTP 402).
 * Голос обирає власник за зразками (workflow «TTS (Piper)», mode=sample); ліцензія — з MODEL_CARD голосу.
 */
export const PIPER_VOICES: Readonly<Record<string, { readonly dataset_license: string }>> = {
  'en_GB-cori-high': { dataset_license: 'Public domain (LibriVox recordings) — див. MODEL_CARD' },
  'en_GB-alba-medium': {
    dataset_license: 'CC BY 4.0 (CSTR, University of Edinburgh) — див. MODEL_CARD',
  },
  // MODEL_CARD: «License: See URL» (mimic3-voices en_UK/apope_low); дзеркало mimic3-voices — CC BY-SA 4.0. Потребує
  // підтвердження людиною. Голос обрав власник 26.11.2026 21:12 («5»).
  'en_GB-alan-medium': {
    dataset_license: 'CC BY-SA 4.0 (mimic3-voices, Mycroft AI; apope_low) — потребує підтвердження',
  },
  'en_GB-northern_english_male-medium': {
    dataset_license: 'CC BY-SA 4.0 (Google) — див. MODEL_CARD',
  },
  'en_GB-southern_english_female-low': {
    dataset_license: 'CC BY-SA 4.0 (Google) — див. MODEL_CARD',
  },
  'en_GB-semaine-medium': { dataset_license: 'див. MODEL_CARD' },
};

export function piperProfile(voice: string): TtsProfile {
  const v = PIPER_VOICES[voice];
  if (!v) throw new Error(`unknown Piper voice ${voice}`);
  return {
    generation_profile_version: `tts-en-gb-piper-${voice}-v1`,
    locale: 'en-GB',
    provider: 'piper',
    engine_version: 'piper-tts (Rhasspy) 1.x, ONNX',
    model: voice,
    voice,
    speaker_id: null,
    length_scale: 1,
    format: 'mp3',
    bitrate_kbps: 64,
    pad_ms: 400,
    license: {
      model_license: 'MIT (Piper)',
      dataset: `rhasspy/piper-voices ${voice}`,
      dataset_license: v.dataset_license,
      source_url: 'https://huggingface.co/rhasspy/piper-voices',
      model_revision: 'v1.0.0',
      attribution_text: 'Озвучку згенеровано синтезатором мовлення Piper.',
    },
  };
}

/** Профіль за `generation_profile_version` (маніфест медіа): Gemini або Piper. */
export function profileByVersion(version: string): TtsProfile | null {
  for (const p of Object.values(PROFILES)) if (p.generation_profile_version === version) return p;
  const m = /^tts-en-gb-piper-(.+)-v1$/.exec(version);
  return m && PIPER_VOICES[m[1]!] ? piperProfile(m[1]!) : null;
}

export interface TtsSource {
  readonly key: string;
  readonly english_form: string;
  readonly ukrainian_meaning: string;
  readonly accepted_answers: readonly { lang: string; value: string; locale: string }[];
}

export interface TtsJob {
  readonly text_hash: string;
  readonly locale: Locale;
  readonly generation_profile_version: string;
  readonly model: string;
  readonly speaker_id: number | null;
  readonly length_scale: number;
  readonly bitrate_kbps: number;
  readonly input_text: string;
  readonly object_key: string;
  readonly item_keys: string[];
}

export interface TtsResult {
  readonly text_hash: string;
  readonly object_key: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly duration_ms: number;
  readonly speech_span_ms?: number;
  readonly speech_segments?: number;
  readonly speech_ms?: number;
  readonly status: 'generated' | 'failed';
  readonly error?: string;
}

export function textHash(p: TtsProfile, text: string): string {
  return createHash('sha256')
    .update(
      [p.provider, p.model, p.voice, p.locale, p.generation_profile_version, text].join('\u0000'),
    )
    .digest('hex');
}

/** Що озвучуємо для item: en-GB — english_form; en-US — варіанти `en-US`; uk-UA — основне значення. */
export function ttsTexts(it: TtsSource): { locale: Locale; text: string }[] {
  return [
    { locale: 'en-GB', text: it.english_form },
    ...it.accepted_answers
      .filter((a) => a.locale === 'en-US')
      .map((a) => ({ locale: 'en-US' as const, text: a.value })),
    { locale: 'uk-UA', text: it.ukrainian_meaning },
  ];
}

/**
 * Явний наголос для української озвучки: слово → те саме слово з U+0301 після наголошеного голосного
 * (`content/enrichment/stage1/uk-stress.json`). Без цього TTS ставить наголос сам і помиляється.
 */
export type StressMap = Readonly<Record<string, string>>;

export function planTts(
  items: readonly TtsSource[],
  profiles = PROFILES,
  stress: StressMap = {},
): TtsJob[] {
  const jobs = new Map<string, TtsJob>();
  for (const it of items)
    for (const { locale, text: plain } of ttsTexts(it)) {
      const text = locale === 'uk-UA' ? (stress[plain] ?? plain) : plain;
      const p = profiles[locale];
      const h = textHash(p, text);
      const existing = jobs.get(h);
      if (existing) {
        if (!existing.item_keys.includes(it.key)) existing.item_keys.push(it.key);
        continue;
      }
      jobs.set(h, {
        text_hash: h,
        locale,
        generation_profile_version: p.generation_profile_version,
        model: p.model,
        speaker_id: p.speaker_id,
        length_scale: p.length_scale,
        bitrate_kbps: p.bitrate_kbps,
        input_text: text,
        object_key: `media/audio/${locale}/${h.slice(0, 16)}.${p.format}`,
        item_keys: [it.key],
      });
    }
  return [...jobs.values()].sort(
    (a, b) => a.locale.localeCompare(b.locale) || a.input_text.localeCompare(b.input_text),
  );
}

/** QA для одиночного слова/короткої фрази (§7: duration_ms — «контроль UX і QA»). Поза межами → WARN + прослухати. */
export const AUDIO_QA = {
  duration_ms: { min: 250, max: 3000 },
  max_speech_span_ms: { 'en-GB': 1600, 'en-US': 1600, 'uk-UA': 2200 },
  max_extra_segments: 2,
} as const;
