#!/usr/bin/env node
// node --experimental-strip-types transcriptions-cli.ts --target <test-branch|production> --reason "…" [--dir content/enrichment/stage1] > tr.sql
// Транскрипції для карток (D-42, N-43): SQL для ВСІХ пакетів каталогу (`*.enriched.json` × `*.transcriptions.json`).
// Лише друкує SQL; до БД підключається той, хто запускає (workflow Content media seed / psql).
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import type { EnrichedItem } from './enrich.ts';
import {
  mergeTranscriptions,
  transcriptionStatements,
  type TranscriptionsFile,
} from './transcriptions.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const { values } = parseArgs({
  options: {
    dir: { type: 'string', default: 'content/enrichment/stage1' },
    target: { type: 'string' },
    reason: { type: 'string' },
    at: { type: 'string' },
  },
});
if (!values.target || !values.reason) {
  console.error(
    'usage: transcriptions-cli --target <test-branch|production> --reason "<why>" [--dir …]',
  );
  process.exit(2);
}
const dir = values.dir!;
const files = (await readdir(join(root, dir))).sort();
const readJson = async <T>(f: string): Promise<T> =>
  JSON.parse(await readFile(join(root, dir, f), 'utf8')) as T;
const words = mergeTranscriptions(
  await Promise.all(
    files
      .filter((f) => f.endsWith('.transcriptions.json'))
      .map((f) => readJson<TranscriptionsFile>(f)),
  ),
);
const items = (
  await Promise.all(
    files.filter((f) => f.endsWith('.enriched.json')).map((f) => readJson<EnrichedItem[]>(f)),
  )
).flat();
const { statements, linked, missing } = transcriptionStatements(items, words, {
  at: values.at ?? new Date().toISOString(),
  reason: values.reason,
  target: values.target,
});
console.error(JSON.stringify({ transcriptions: linked, without_transcription: missing }));
process.stdout.write(statements.length ? `BEGIN;\n${statements.join(';\n\n')};\nCOMMIT;\n` : '');
