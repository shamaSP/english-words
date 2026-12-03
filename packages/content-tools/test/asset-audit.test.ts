// Ті самі вектори, що й нормативні v1.6 `tests/test_asset_audit.py`, плюс крайні випадки v1.6 §5.
import { mkdtemp, mkdir, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { auditAssets, LIMIT_BYTES, parseRequiredList, sha256Hex } from '../src/asset-audit.ts';

const BYTES = new TextEncoder().encode('example-audio-fixture');

describe('asset audit (v1.6 check_assets.py)', () => {
  let root: string;
  let dist: string;
  let manifest: { assets: Record<string, unknown>[] };
  let required: string[];

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'ew-audit-'));
    dist = join(root, 'dist');
    await mkdir(join(dist, 'media'), { recursive: true });
    await writeFile(join(dist, 'media/one.ogg'), BYTES);
    manifest = {
      assets: [
        {
          path: 'media/one.ogg',
          asset_id: 'en-audio-001',
          license: 'synthetic-test-license',
          sha256: sha256Hex(BYTES),
        },
      ],
    };
    required = ['media/one.ogg'];
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  const run = (maxFiles?: number) =>
    auditAssets({ dist, manifest, required, ...(maxFiles ? { maxFiles } : {}) });

  it('valid retained', async () => {
    const r = await run();
    expect(r.errors).toEqual([]);
    expect(r).toMatchObject({
      ok: true,
      file_count: 1,
      media_manifest_count: 1,
      retained_asset_count: 1,
    });
  });

  it('broken hash fails', async () => {
    await writeFile(join(dist, 'media/one.ogg'), 'modified');
    expect((await run()).errors).toEqual(['SHA256 mismatch for media/one.ogg']);
  });

  it('missing pinned fails', async () => {
    required = ['media/old.ogg'];
    expect((await run()).errors).toEqual(['Pinned active/rollback asset missing: media/old.ogg']);
  });

  it('public secret fails', async () => {
    await writeFile(join(dist, '.env'), 'SECRET=unsafe');
    expect((await run()).errors).toEqual(['Forbidden public file: .env']);
  });

  it('count gate', async () => {
    await writeFile(join(dist, 'extra.txt'), 'x');
    expect((await run(1)).ok).toBe(false);
  });

  it('file over 25 MiB fails', async () => {
    const big = join(dist, 'media/big.ogg');
    await writeFile(big, '');
    await truncate(big, LIMIT_BYTES + 1);
    expect((await run()).errors).toEqual([`media/big.ogg: ${LIMIT_BYTES + 1} > 25 MiB`]);
  });

  it('source map is forbidden', async () => {
    await writeFile(join(dist, 'app.js.map'), '{}');
    expect((await run()).errors).toEqual(['Forbidden public file: app.js.map']);
  });

  it('published media missing, no license, duplicate id, unsafe path', async () => {
    manifest.assets.push(
      { path: 'media/gone.ogg', asset_id: 'en-audio-001', license: '', sha256: 'a'.repeat(64) },
      { path: '../escape.ogg', asset_id: 'x', license: 'l', sha256: 'a'.repeat(64) },
    );
    expect((await run()).errors).toEqual([
      'Missing or duplicate stable asset_id at media/gone.ogg',
      'Published media missing: media/gone.ogg',
      'Published media lacks license reference: media/gone.ogg',
      'Invalid manifest path: "../escape.ogg"',
    ]);
  });

  it('pinned file present but not declared in manifest', async () => {
    await writeFile(join(dist, 'media/old.ogg'), 'old');
    required = ['media/old.ogg'];
    expect((await run()).errors).toEqual([
      'Pinned asset not declared in current manifest: media/old.ogg',
    ]);
  });

  it('missing manifest and missing dist', async () => {
    expect((await auditAssets({ dist, manifest: undefined })).errors).toEqual([
      'Invalid/missing asset manifest: assets must be a list',
    ]);
    expect((await auditAssets({ dist: join(root, 'nope'), manifest })).ok).toBe(false);
  });

  it('required list parsing skips comments and blanks', () => {
    expect(parseRequiredList('# pinned\nmedia/a.ogg\n\n  media/b.svg  \r\n')).toEqual([
      'media/a.ogg',
      'media/b.svg',
    ]);
  });
});
