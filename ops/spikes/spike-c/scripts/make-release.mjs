// Збирає синтетичний статичний реліз для Spike C (без даних дітей, детерміновано — без Math.random()).
// Використання: node scripts/make-release.mjs r1|r2|r3-bad
//   → dist/ (те, що деплоїться), out/<release>/manifest.json, out/<release>/required.txt
// Шлях медіа — Arch v1.6 §5: /media/{asset_type}/{sha256-prefix}/{asset_id}.{ext}
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const release = process.argv[2];
const sha = (b) => createHash('sha256').update(b).digest('hex');

// Синтетичні ассети. Вміст залежить лише від id → однаковий у кожному релізі.
const svg = (word, color) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><title>${word}</title>` +
  `<circle cx="32" cy="32" r="24" fill="none" stroke="${color}" stroke-width="3"/></svg>\n`;
const audio = (id) => {
  // Детерміновані «аудіо»-байти 4 KiB (синтетика: перевіряємо доставку байтів, не кодек).
  const out = Buffer.alloc(4096);
  let block = Buffer.from(id);
  for (let i = 0; i < out.length; i += 32) {
    block = createHash('sha256').update(block).digest();
    block.copy(out, i);
  }
  return out;
};
const ASSETS = {
  'img-apple-v1': { type: 'image', ext: 'svg', bytes: Buffer.from(svg('apple', '#2b6cb0')) },
  'img-apple-v2': { type: 'image', ext: 'svg', bytes: Buffer.from(svg('apple', '#c53030')) },
  'audio-apple-v1': { type: 'audio', ext: 'ogg', bytes: audio('audio-apple-v1') },
  'img-cat-v1': { type: 'image', ext: 'svg', bytes: Buffer.from(svg('cat', '#2f855a')) },
  'img-dog-v1': { type: 'image', ext: 'svg', bytes: Buffer.from(svg('dog', '#975a16')) },
};
const pathOf = (id) => {
  const a = ASSETS[id];
  return `media/${a.type}/${sha(a.bytes).slice(0, 12)}/${id}.${a.ext}`;
};

// r1: перша публікація. r2: apple оновлено до v2, але v1 (зображення + аудіо) закріплені активним snapshot
// і лишаються; cat пройшов retention review і прибраний; dog — новий. r3-bad: кандидат, який загубив
// закріплений apple-v1 — аудит мусить зупинити реліз до деплою.
const RELEASES = {
  r1: { media: ['img-apple-v1', 'audio-apple-v1', 'img-cat-v1'], pinned: [], app: 'r1' },
  r2: {
    media: ['img-apple-v1', 'img-apple-v2', 'audio-apple-v1', 'img-dog-v1'],
    pinned: ['img-apple-v1', 'audio-apple-v1'],
    app: 'r2',
  },
  'r3-bad': {
    media: ['img-apple-v2', 'audio-apple-v1', 'img-dog-v1'],
    pinned: ['img-apple-v1', 'audio-apple-v1'],
    app: 'r3',
  },
};
const spec = RELEASES[release];
if (!spec) {
  console.error('usage: make-release.mjs r1|r2|r3-bad');
  process.exit(64);
}

const dist = release === 'r3-bad' ? join('out', 'r3-bad', 'dist') : 'dist';
rmSync(dist, { recursive: true, force: true });
const put = (rel, bytes) => {
  const p = join(dist, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, bytes);
};

// SPA-оболонка з хешованим JS (як Vite-білд).
const js = Buffer.from(`document.body.dataset.release=${JSON.stringify(spec.app)};\n`);
const jsPath = `assets/app-${sha(js).slice(0, 8)}.js`;
put(jsPath, js);
put(
  'index.html',
  `<!doctype html><html lang="uk"><head><meta charset="utf-8"><title>spike-c ${spec.app}</title>` +
    `<script type="module" src="/${jsPath}"></script></head><body data-spa="1"></body></html>\n`,
);
// Медіа незмінні за шляхом (хеш у шляху) → кешуються назавжди (Workers Static Assets `_headers`).
put('_headers', '/media/*\n  Cache-Control: public, max-age=31536000, immutable\n');

const assets = spec.media.map((id) => {
  const a = ASSETS[id];
  put(pathOf(id), a.bytes);
  return {
    asset_id: id,
    path: pathOf(id),
    sha256: sha(a.bytes),
    bytes: a.bytes.length,
    asset_type: a.type,
    license: 'synthetic-test-license',
  };
});

const out = join('out', release);
mkdirSync(out, { recursive: true });
writeFileSync(
  join(out, 'manifest.json'),
  JSON.stringify({ release, app_js: jsPath, assets }, null, 2) + '\n',
);
writeFileSync(
  join(out, 'required.txt'),
  ['# закріплені активним snapshot / горизонтом відкату', ...spec.pinned.map(pathOf)].join('\n') +
    '\n',
);
// Повний каталог (для перевірок «прибраний ассет → 404»).
writeFileSync(
  join('out', 'catalog.json'),
  JSON.stringify(
    Object.fromEntries(
      Object.keys(ASSETS).map((id) => [id, { path: pathOf(id), sha256: sha(ASSETS[id].bytes) }]),
    ),
    null,
    2,
  ) + '\n',
);
console.log(`${release}: ${assets.length} media, app ${jsPath}, dist=${dist}`);
