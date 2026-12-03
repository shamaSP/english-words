#!/usr/bin/env node
/**
 * План озвучки для слів БЕЗ зображення (рішення власника 17.11.2026): лише аудіо, без публікації й без БД.
 *   node --experimental-strip-types audio-only-cli.ts [--words content/enrichment/stage1/audio-only-001.words.json]
 * Вхід: `{ items: [{ en, us[], pos, cefr, uk (з наголосом U+0301), head }] }`.
 * Вихід: `<words без .words.json>.tts-plan.json` — той самий формат, що `batch-*.tts-plan.json`
 * (синтез — `scripts/gemini_tts.py`, workflow `tts-gemini.yml`, параметр `plan`).
 * Ключ item: `ew:<batch_id>:<head>.<pos>` (на майбутнє для прив'язки, коли власник затвердить категорії).
 */
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { NORMALIZATION_PROFILE } from './enrich.ts';
import { PROFILES, planTts, type TtsSource } from './media/tts.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const { values } = parseArgs({
  options: {
    words: { type: 'string', default: 'content/enrichment/stage1/audio-only-001.words.json' },
  },
});
const path = join(root, values.words!);
const doc = JSON.parse(await readFile(path, 'utf8')) as {
  batch_id: string;
  items: { en: string; us: string[]; pos: string; cefr: string; uk: string; head: string }[];
};
const items: TtsSource[] = doc.items.map((w) => ({
  key: `ew:${doc.batch_id}:${w.head}.${w.pos}`,
  english_form: w.en,
  ukrainian_meaning: w.uk,
  accepted_answers: w.us.map((value) => ({
    lang: 'en' as const,
    value,
    locale: 'en-US' as const,
    normalization_profile: NORMALIZATION_PROFILE,
  })),
}));
const jobs = planTts(items, PROFILES, {});
await writeFile(
  path.replace(/\.words\.json$/, '.tts-plan.json'),
  JSON.stringify(jobs, null, 2) + '\n',
);
const by: Record<string, number> = {};
for (const j of jobs) by[j.locale] = (by[j.locale] ?? 0) + 1;
console.log(JSON.stringify({ words: items.length, jobs_by_locale: by }));
