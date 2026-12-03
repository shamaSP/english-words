// Аудит статичного білда перед релізом. Перенесення нормативного скрипта
// Architecture v1.6 `scripts/check_assets.py` (v1.6 §5, gate G-05 / V16-06) без зміни правил:
// - жорстка зупинка до ліміту Cloudflare 20 000 файлів (консервативно 19 999) і 25 MiB на файл;
// - заборонені публічні файли (секрети, бази, source maps);
// - кожен запис маніфесту: стабільний asset_id, точний SHA-256, ліцензія, файл присутній;
// - кожен закріплений (активний snapshot / горизонт відкату) ассет присутній і задекларований.
// Якщо безкоштовний ліміт не дає зберегти закріплені ассети — реліз контенту зупиняється (v1.6 §5).
import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, posix, relative, sep } from 'node:path';

export const LIMIT_FILES = 19_999;
export const LIMIT_BYTES = 25 * 1024 * 1024;
const FORBIDDEN_SUFFIXES = new Set([
  '.key',
  '.pem',
  '.p12',
  '.pfx',
  '.sqlite',
  '.db',
  '.sql',
  '.bak',
  '.map',
]);
const FORBIDDEN_NAMES = new Set([
  '.env',
  '.env.production',
  '.env.local',
  'credentials.json',
  'secrets.json',
]);
const HASH = /^[0-9a-f]{64}$/;

export interface ManifestAsset {
  readonly path: string;
  readonly sha256: string;
  readonly asset_id: string;
  readonly license: string;
  readonly [extra: string]: unknown;
}

export interface AuditInput {
  /** Тека статичного білда (те, що вантажиться як Workers Static Assets). */
  readonly dist: string;
  /** Розібраний JSON маніфесту `{ assets: [...] }` або `undefined`, якщо його не вдалося прочитати. */
  readonly manifest: unknown;
  /** Відносні шляхи закріплених ассетів (з експорту БД: опубліковане + активні snapshot + відкат). */
  readonly required?: readonly string[];
  readonly maxFiles?: number;
}

export interface AuditReport {
  readonly ok: boolean;
  readonly file_count: number;
  readonly max_allowed_before_stop: number;
  readonly largest_file_bytes: number;
  readonly media_manifest_count: number;
  readonly retained_asset_count: number;
  readonly errors: readonly string[];
}

async function listFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true, recursive: true })) {
    if (entry.isFile()) out.push(join(entry.parentPath, entry.name));
  }
  return out;
}

function suffix(name: string): string {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i) : '';
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function isSafeRelative(path: string): boolean {
  return (
    path !== '' && !path.startsWith('/') && !path.includes('\\') && !path.split('/').includes('..')
  );
}

export async function auditAssets(input: AuditInput): Promise<AuditReport> {
  const maxFiles = input.maxFiles ?? LIMIT_FILES;
  const errors: string[] = [];
  const empty = (msg: string): AuditReport => ({
    ok: false,
    file_count: 0,
    max_allowed_before_stop: maxFiles,
    largest_file_bytes: 0,
    media_manifest_count: 0,
    retained_asset_count: 0,
    errors: [msg],
  });

  let files: string[];
  try {
    if (!(await stat(input.dist)).isDirectory())
      return empty(`Missing asset build directory: ${input.dist}`);
    files = await listFiles(input.dist);
  } catch {
    return empty(`Missing asset build directory: ${input.dist}`);
  }

  const found = new Map<string, string>();
  for (const abs of files) found.set(relative(input.dist, abs).split(sep).join(posix.sep), abs);
  if (files.length > maxFiles)
    errors.push(`Asset file count ${files.length} exceeds conservative build max ${maxFiles}`);

  let largest = 0;
  for (const [rel, abs] of [...found].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const size = (await stat(abs)).size;
    largest = Math.max(largest, size);
    if (size > LIMIT_BYTES) errors.push(`${rel}: ${size} > 25 MiB`);
    const name = posix.basename(rel).toLowerCase();
    if (
      FORBIDDEN_NAMES.has(name) ||
      FORBIDDEN_SUFFIXES.has(suffix(name)) ||
      name.includes('.env.')
    ) {
      errors.push(`Forbidden public file: ${rel}`);
    }
  }

  let records: unknown[] = [];
  const m = input.manifest as { assets?: unknown } | undefined;
  if (!m || typeof m !== 'object' || !Array.isArray(m.assets)) {
    errors.push('Invalid/missing asset manifest: assets must be a list');
  } else {
    records = m.assets;
  }

  const paths = new Set<string>();
  const ids = new Set<string>();
  for (const item of records) {
    if (!item || typeof item !== 'object') {
      errors.push('Manifest asset entry must be an object');
      continue;
    }
    const { path, sha256, asset_id: assetId, license } = item as Partial<ManifestAsset>;
    if (typeof path !== 'string' || !isSafeRelative(path)) {
      errors.push(`Invalid manifest path: ${JSON.stringify(path)}`);
      continue;
    }
    if (paths.has(path)) errors.push(`Duplicate manifest path: ${path}`);
    paths.add(path);
    if (!assetId || ids.has(assetId))
      errors.push(`Missing or duplicate stable asset_id at ${path}`);
    if (assetId) ids.add(assetId);
    const abs = found.get(path);
    if (typeof sha256 !== 'string' || !HASH.test(sha256)) {
      errors.push(`Invalid sha256 for ${path}`);
    } else if (abs) {
      if (sha256Hex(await readFile(abs)) !== sha256) errors.push(`SHA256 mismatch for ${path}`);
    } else {
      errors.push(`Published media missing: ${path}`);
    }
    if (!license) errors.push(`Published media lacks license reference: ${path}`);
  }

  const required = input.required ?? [];
  for (const rel of required) {
    if (!found.has(rel)) errors.push(`Pinned active/rollback asset missing: ${rel}`);
    else if (!paths.has(rel)) errors.push(`Pinned asset not declared in current manifest: ${rel}`);
  }

  return {
    ok: errors.length === 0,
    file_count: files.length,
    max_allowed_before_stop: maxFiles,
    largest_file_bytes: largest,
    media_manifest_count: records.length,
    retained_asset_count: required.length,
    errors,
  };
}

/** Формат списку закріплених: один відносний шлях на рядок, `#` — коментар (як у check_assets.py). */
export function parseRequiredList(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('#'));
}
