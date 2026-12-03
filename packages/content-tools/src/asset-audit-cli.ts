#!/usr/bin/env node
// CLI для релізу: node --experimental-strip-types asset-audit-cli.ts <dist> --manifest m.json [--required r.txt] [--report out.json] [--max-files N]
// Код виходу 2 = реліз зупинено (як у v1.6 scripts/check_assets.py).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { auditAssets, parseRequiredList } from './asset-audit.ts';

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    manifest: { type: 'string' },
    required: { type: 'string' },
    report: { type: 'string' },
    'max-files': { type: 'string' },
  },
});
const dist = positionals[0];
if (!dist || !values.manifest) {
  console.error(
    'usage: asset-audit <dist> --manifest <file> [--required <file>] [--report <file>] [--max-files N]',
  );
  process.exit(64);
}

let manifest: unknown;
try {
  manifest = JSON.parse(await readFile(values.manifest, 'utf8'));
} catch {
  manifest = undefined;
}
let required: string[] = [];
let requiredError: string | undefined;
if (values.required) {
  try {
    required = parseRequiredList(await readFile(values.required, 'utf8'));
  } catch {
    requiredError = `Cannot read pinned required asset list: ${values.required}`;
  }
}

const report = await auditAssets({
  dist,
  manifest,
  required,
  ...(values['max-files'] ? { maxFiles: Number(values['max-files']) } : {}),
});
const final = requiredError
  ? { ...report, ok: false, errors: [...report.errors, requiredError] }
  : report;
const json = JSON.stringify(final, null, 2);
console.log(json);
if (values.report) {
  await mkdir(dirname(values.report), { recursive: true });
  await writeFile(values.report, json + '\n');
}
process.exit(final.ok ? 0 : 2);
