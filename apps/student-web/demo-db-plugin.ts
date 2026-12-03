/**
 * Віртуальний модуль `virtual:ew-demo-db` для прототипу без входу (/demo):
 * baseline DDL (Arch v1.4 Appendix E, копія в packages/db/baseline, лише читається) і SQL завантаження Stage 1
 * (той самий `seedStatements`, що й у тестах та службовому завантаженні Neon). Рахується під час збірки в Node,
 * бо seed використовує node:crypto. У браузер іде готовий SQL; дані — лише синтетичний акаунт + словник.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { gzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';
import type { EnrichedItem, Taxonomy } from '../../packages/content-tools/src/enrich.ts';
import {
  mediaSeedStatements,
  type ManifestAsset,
  type MediaLink,
} from '../../packages/content-tools/src/media-seed.ts';
import { assessmentEligibilityStatements } from '../../packages/content-tools/src/assessment-eligibility.ts';
import { seedStatements } from '../../packages/content-tools/src/seed-stage1.ts';
import {
  mergeTranscriptions,
  transcriptionStatements,
  type TranscriptionsFile,
} from '../../packages/content-tools/src/transcriptions.ts';

const ID = 'virtual:ew-demo-db';
const RESOLVED = '\0' + ID;

const SNAP_ID = 'virtual:ew-demo-snapshot';
const SNAP_RESOLVED = '\0' + SNAP_ID;
const UPG_ID = 'virtual:ew-demo-upgrades';
const UPG_RESOLVED = '\0' + UPG_ID;

function demoSql(root: string): { ddl: string; seed: string[]; upgrades: string[] } {
  const read = (p: string) => readFileSync(join(root, p), 'utf8');
  const ddl = read('packages/db/baseline/Architecture_v1.4_AppendixE_baseline_DDL.sql');
  const items = JSON.parse(
    read('content/enrichment/stage1/batch-001.enriched.json'),
  ) as EnrichedItem[];
  const taxonomy = JSON.parse(read('content/taxonomy/categories.v1.json')) as Taxonomy;
  const seed = seedStatements(items, taxonomy, {
    publishedAt: '2026-11-01T00:00:00.000Z',
    reason: 'demo prototype (synthetic account, browser-only)',
    target: 'demo',
  });
  // Схвалені піктограми й озвучка (той самий `mediaSeedStatements`, що й службове завантаження в Neon):
  // без них картки й ігри прототипу були б лише текстовими (ТЗ §6.5, §6.6).
  const base = 'content/enrichment/stage1/batch-001';
  const media = mediaSeedStatements(
    items,
    (JSON.parse(read(`${base}.media.json`)) as { items: MediaLink[] }).items,
    (JSON.parse(read(`${base}.assets.json`)) as { assets: ManifestAsset[] }).assets,
    {
      at: '2026-11-01T00:00:00.000Z',
      reason: 'demo prototype (synthetic account, browser-only)',
      target: 'demo',
    },
  );
  seed.push(...media.statements);
  // Вхідний контроль (D-31, ADR-0010): ті самі слова — у пулі контролю.
  // Ідемпотентно; виконується й на вже засіяній локальній базі (прогрес учня зберігається).
  const upgrades = assessmentEligibilityStatements({
    at: '2026-11-01T00:00:00.000Z',
    reason: 'demo prototype (synthetic account, browser-only)',
    target: 'demo',
  });
  // Транскрипції для карток (D-42, N-43) — той самий SQL, що й у production; ідемпотентно.
  const dir = 'content/enrichment/stage1';
  const words = mergeTranscriptions(
    readdirSync(join(root, dir))
      .filter((f) => f.endsWith('.transcriptions.json'))
      .sort()
      .map((f) => JSON.parse(read(`${dir}/${f}`)) as TranscriptionsFile),
  );
  upgrades.push(
    ...transcriptionStatements(items, words, {
      at: '2026-11-01T00:00:00.000Z',
      reason: 'demo prototype (synthetic account, browser-only)',
      target: 'demo',
    }).statements,
  );
  return { ddl, seed, upgrades };
}

/**
 * Готовий знімок бази прототипу (каталог даних PGlite, tar.gz): схема, словник, медіа й дозаписи вже всередині.
 * Браузер розпаковує його замість того, щоб на першому запуску виконувати DDL і тисячі INSERT (це займало
 * десятки секунд на звичайному телефоні). Збирається один раз на збірку; у тестах (VITEST) не збирається.
 */
async function buildSnapshot(root: string, outFile: string): Promise<void> {
  const { PGlite } = await import('@electric-sql/pglite');
  const { ddl, seed, upgrades } = demoSql(root);
  const db = new PGlite();
  await db.exec(ddl);
  await db.exec(seed.join(';\n'));
  for (const u of upgrades) await db.exec(u);
  const file = await db.dumpDataDir('gzip');
  await db.close();
  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, Buffer.from(await file.arrayBuffer()));
}

/**
 * Файлова система Postgres для PGlite (`pglite.data`, ~6 МБ) у gzip (~1,8 МБ). Cloudflare не стискає файли `.data`
 * (тип application/octet-stream), тож без цього браузер качав 6 МБ. Розпаковується в браузері (`DecompressionStream`).
 */
function pgliteDist(root: string): string {
  return dirname(
    createRequire(join(root, 'apps/student-web/package.json')).resolve('@electric-sql/pglite'),
  );
}

function buildFsBundle(root: string, outFile: string): void {
  const src = join(pgliteDist(root), 'pglite.data');
  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, gzipSync(readFileSync(src), { level: 9 }));
}

export function demoDbPlugin(root: string): Plugin {
  const snapshotFile = join(root, 'apps/student-web/.generated/demo-db.tgz');
  const fsBundleFile = join(root, 'apps/student-web/.generated/pglite-fs.bin');
  let snapshot: Promise<void> | null = null;
  return {
    name: 'ew-demo-db',
    resolveId: (id) =>
      id === ID ? RESOLVED : id === SNAP_ID ? SNAP_RESOLVED : id === UPG_ID ? UPG_RESOLVED : null,
    async load(id) {
      if (id === SNAP_RESOLVED) {
        if (process.env.VITEST)
          return 'export const SNAPSHOT_URL = null;\nexport const FS_BUNDLE_GZ_URL = null;\nexport const PGLITE_WASM_URL = null;\nexport const INITDB_WASM_URL = null;\n';
        buildFsBundle(root, fsBundleFile);
        // Ті самі файли, що PGlite бере сам (Vite не дублює однаковий файл), — щоб почати їх качати й компілювати
        // одночасно зі знімком бази, а не після нього.
        const url = (f: string) => JSON.stringify(f + '?url');
        const dist = pgliteDist(root);
        const fs = [
          `import fs from ${url(fsBundleFile)};`,
          `import pg from ${url(join(dist, 'pglite.wasm'))};`,
          `import initdb from ${url(join(dist, 'initdb.wasm'))};`,
          'export const FS_BUNDLE_GZ_URL = fs;',
          'export const PGLITE_WASM_URL = pg;',
          'export const INITDB_WASM_URL = initdb;',
          '',
        ].join('\n');
        if (process.env.EW_NO_SNAPSHOT) return `${fs}export const SNAPSHOT_URL = null;\n`;
        snapshot ??= buildSnapshot(root, snapshotFile);
        await snapshot;
        return `${fs}import url from ${JSON.stringify(snapshotFile + '?url')};\nexport const SNAPSHOT_URL = url;\n`;
      }
      // Дозаписи — окремий малий модуль: виконуються на кожному запуску, а великий SQL словника не потрібен.
      if (id === UPG_RESOLVED)
        return `export const UPGRADES = ${JSON.stringify(demoSql(root).upgrades)};\n`;
      if (id !== RESOLVED) return null;
      const { ddl, seed } = demoSql(root);
      return `export const DDL = ${JSON.stringify(ddl)};\nexport const SEED = ${JSON.stringify(seed)};\n`;
    },
  };
}
