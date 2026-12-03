#!/usr/bin/env node
// node --experimental-strip-types cefrj-cli.ts [--out records.json] [--report report.json]
// Перевіряє SHA-256 зафіксованого файлу (content/sources/cefrj-1.5/SOURCE.json) і друкує звіт імпорту.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { importCefrj } from './cefrj.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const dir = join(root, 'content/sources/cefrj-1.5');
const { values } = parseArgs({ options: { out: { type: 'string' }, report: { type: 'string' } } });

const meta = JSON.parse(await readFile(join(dir, 'SOURCE.json'), 'utf8')) as {
  file: string;
  sha256: string;
  rows: number;
};
const bytes = await readFile(join(dir, meta.file));
const sha = createHash('sha256').update(bytes).digest('hex');
if (sha !== meta.sha256) {
  console.error(`SHA-256 mismatch for ${meta.file}: ${sha} ≠ ${meta.sha256}`);
  process.exit(2);
}
const { records, report } = importCefrj(bytes.toString('utf8'));
const ok = report.errors.length === 0 && report.rows === meta.rows;
const write = async (path: string, data: unknown) => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(data, null, 2) + '\n');
};
if (values.out) await write(values.out, records);
if (values.report) await write(values.report, report);
console.log(JSON.stringify({ ok, sha256: sha, ...report }, null, 2));
process.exit(ok ? 0 : 2);
