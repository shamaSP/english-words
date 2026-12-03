#!/usr/bin/env node
// Перевіряє, що нормативні джерела в docs/sources не змінені й повні.
//  1. SHA-256 кожного файлу збігається з маніфестом (originals + architecture delta v1.6).
//  2. Текстові .md відтворюються з .docx скриптом scripts/docx_to_md.py (якщо є python3).
//  3. Жоден текст не обрізаний (маркери «PARSED TEXT FOR PAGE n / N» з n < N).
// Архів docs/sources/_archive не перевіряється — він не є джерелом правди.
// Запуск: node scripts/verify-sources.mjs
import { createHash } from 'node:crypto';
import { readFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');

// Специфікації — у приватному репозиторії (ADR-0017). Публічний репозиторій їх не містить: перевірка
// виконується в CI штабу, де docs/sources кладуть поруч із кодом.
if (!existsSync(join(root, 'docs/sources/originals'))) {
  console.log(
    'SKIP verify:sources — docs/sources відсутні (специфікації в приватному репозиторії, ADR-0017)',
  );
  process.exit(0);
}

// Копія DDL у packages/db має збігатися з нормативним файлом байт у байт.
const DDL_SRC = 'docs/sources/originals/architecture/Architecture_v1.4_AppendixE_baseline_DDL.sql';
const DDL_COPY = 'packages/db/baseline/Architecture_v1.4_AppendixE_baseline_DDL.sql';
const ddlMismatch = sha(join(root, DDL_SRC)) !== sha(join(root, DDL_COPY));

const packs = [
  {
    name: 'originals (повні оригінали від 04.11.2026)',
    base: 'docs/sources/originals',
    manifest: 'SOURCES_MANIFEST.json',
    entries: (m) => m.files.map((f) => [f.path, f.sha256, f]),
  },
  {
    name: 'architecture_delta_v1.6 (пропозиція, не затверджена)',
    base: 'docs/sources/architecture_delta_v1.6',
    manifest: 'MANIFEST_SHA256.json',
    entries: (m) => Object.entries(m.files).map(([p, v]) => [p, v.sha256, {}]),
  },
];

let failed = 0;
const fail = (msg) => {
  failed++;
  console.error(msg);
};

const python = spawnSync('python3', ['--version']).status === 0;
const tmp = mkdtempSync(join(tmpdir(), 'ew-verify-'));

for (const pack of packs) {
  const m = JSON.parse(readFileSync(join(root, pack.base, pack.manifest), 'utf8'));
  let ok = 0;
  for (const [rel, expected, meta] of pack.entries(m)) {
    const p = join(root, pack.base, rel);
    if (!existsSync(p)) {
      fail(`MISSING  ${pack.base}/${rel}`);
      continue;
    }
    if (sha(p) !== expected) {
      fail(`CHANGED  ${pack.base}/${rel}`);
      continue;
    }
    if (/\.(md|txt)$/.test(rel)) {
      const pages = [...readFileSync(p, 'utf8').matchAll(/PARSED TEXT FOR PAGE: (\d+) \/ (\d+)/g)];
      const last = pages.at(-1);
      if (last && last[1] !== last[2])
        fail(`TRUNCATED ${pack.base}/${rel} — сторінки 1–${last[1]} з ${last[2]}`);
    }
    if (meta.kind === 'derived_text' && python) {
      const out = join(tmp, 'regen.md');
      const r = spawnSync('python3', [
        join(root, 'scripts/docx_to_md.py'),
        join(root, pack.base, meta.derived_from),
        out,
      ]);
      if (r.status !== 0 || sha(out) !== expected)
        fail(`NOT-DERIVED ${pack.base}/${rel} не відтворюється з ${meta.derived_from}`);
    }
    ok++;
  }
  console.log(`${pack.name}: ${ok} OK`);
}
rmSync(tmp, { recursive: true, force: true });
if (ddlMismatch) fail(`CHANGED  ${DDL_COPY} ≠ ${DDL_SRC} (копія DDL має збігатися байт у байт)`);
if (!python) console.warn('python3 не знайдено — перевірку відтворюваності .md з .docx пропущено.');

if (failed) {
  console.error(
    `\n${failed} проблем(и). Нормативні джерела змінювати заборонено — лише через ERRATA/ADR.`,
  );
  process.exit(1);
}
console.log('Усі нормативні джерела цілі, повні й відтворювані.');
