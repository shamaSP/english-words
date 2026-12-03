// Перевірки Spike C на розгорнутому релізі. Використання: node scripts/run-edge.mjs r1|r2|rollback
// Env: SPIKE_URL, TAIL_FILE (вивід `wrangler tail --format json` за час перевірок), SPIKE_REPORT,
//      SPIKE_MODE = spa (як у продакшні зараз) | fallback (not_found_handling = none + Worker).
// Обов'язкові перевірки (v1.6 §1, §5; gates V16-01, V16-06; Spike C у MIGRATION_GATES):
//   - кожен опублікований / закріплений ассет — 200 і точний SHA-256, без підміни;
//   - статика не викликає Worker (заголовок x-ew-worker відсутній + жодної події в tail);
//   - /api/* — завжди JSON від Worker'а, невідомий /api/* — JSON 404, не SPA HTML;
//   - відсутнє медіа (не-навігаційний запит) — 404 не-HTML (жодного прихованого fallback);
//   - deep link SPA — index.html.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';

const phase = process.argv[2];
const {
  SPIKE_URL,
  TAIL_FILE,
  SPIKE_REPORT = 'spike-c-report.json',
  SPIKE_MODE = 'spa',
} = process.env;
if (!['r1', 'r2', 'rollback'].includes(phase) || !SPIKE_URL || !TAIL_FILE) {
  console.error('usage: SPIKE_URL=… TAIL_FILE=… node scripts/run-edge.mjs r1|r2|rollback');
  process.exit(64);
}
const live = phase === 'rollback' ? 'r1' : phase;
const manifest = JSON.parse(readFileSync(`out/${live}/manifest.json`, 'utf8'));
const catalog = JSON.parse(readFileSync('out/catalog.json', 'utf8'));
const r1 = JSON.parse(readFileSync('out/r1/manifest.json', 'utf8'));

const checks = [];
const info = [];
const staticPaths = new Set();
const check = (name, ok, detail = '') => {
  checks.push({ name, ok, detail });
  console.log(
    `${ok ? 'PASS' : 'FAIL'} [${SPIKE_MODE}/${phase}] ${name}${detail ? ` — ${detail}` : ''}`,
  );
};
const note = (name, detail) => {
  info.push({ name, detail });
  console.log(`INFO [${SPIKE_MODE}/${phase}] ${name} — ${detail}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const NAV = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', accept: 'text/html' };
const SUB = { 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image', accept: '*/*' };
// node:http(s), а не fetch: undici перезаписує Sec-Fetch-Mode на «cors», і навігацію не відтворити.
function get(path, headers = SUB) {
  const url = new URL(path, SPIKE_URL);
  const lib = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = lib.get(url, { headers: { 'user-agent': 'ew-spike-c', ...headers } }, (res) => {
      const parts = [];
      res.on('data', (d) => parts.push(d));
      res.on('end', () => {
        const body = Buffer.concat(parts);
        resolve({
          status: res.statusCode,
          type: res.headers['content-type'] ?? '',
          cache: res.headers['cache-control'] ?? '',
          worker: res.headers['x-ew-worker'] === '1',
          sha: createHash('sha256').update(body).digest('hex'),
          text: body.toString('utf8', 0, Math.min(body.length, 200)),
        });
      });
    });
    req.on('error', reject);
    req.setTimeout(20_000, () => req.destroy(new Error(`timeout ${path}`)));
  });
}
const brief = (r) => `${r.status} ${r.type.split(';')[0]}${r.worker ? ' (worker)' : ''}`;
const isHtml = (r) => r.type.includes('text/html') || /^\s*<!doctype html/i.test(r.text);

// Після деплою кеш краю може ще віддавати попередню версію — чекаємо, поки index.html покаже цей реліз.
const expectApp = live === 'r1' ? 'r1' : 'r2';
for (let i = 0; i < 30; i++) {
  const r = await get('/', NAV);
  if (r.text.includes(`spike-c ${expectApp}`)) break;
  await sleep(2000);
}

// 1. Кожен ассет поточного маніфесту: 200, точний хеш, без Worker'а, правильний тип і кеш.
for (const a of manifest.assets) {
  const r = await get(`/${a.path}`);
  staticPaths.add(`/${a.path}`);
  const wantType = a.path.endsWith('.svg') ? 'image/svg+xml' : 'audio/ogg';
  check(
    `asset_exact_${a.asset_id}`,
    r.status === 200 && r.sha === a.sha256 && !r.worker && r.type.startsWith(wantType),
    brief(r) + (r.sha === a.sha256 ? ' sha ok' : ' SHA MISMATCH'),
  );
  check(
    `asset_immutable_cache_${a.asset_id}`,
    /immutable/.test(r.cache) && /max-age=31536000/.test(r.cache),
    r.cache,
  );
}

// 2. SPA-оболонка і deep link — статика, без Worker'а.
{
  const root = await get('/', NAV);
  staticPaths.add('/');
  check('spa_root_static', root.status === 200 && isHtml(root) && !root.worker, brief(root));
  // Deep link: у spa-режимі віддає платформа; у fallback — Worker з ASSETS (дозволено v1.6 G-02: «deep links okay»).
  const deep = await get('/learn/block/1', NAV);
  if (SPIKE_MODE === 'spa') staticPaths.add('/learn/block/1');
  check(
    'spa_deep_link',
    deep.status === 200 && isHtml(deep) && deep.text.includes(`spike-c ${expectApp}`),
    brief(deep),
  );
}
{
  const r = await get(`/${manifest.app_js}`, {
    accept: '*/*',
    'sec-fetch-mode': 'no-cors',
    'sec-fetch-dest': 'script',
  });
  staticPaths.add(`/${manifest.app_js}`);
  check('hashed_js_static', r.status === 200 && !r.worker && /javascript/.test(r.type), brief(r));
}

// 3. API: лише Worker, лише JSON, ніколи SPA HTML (навіть для навігаційного запиту).
{
  const h = await get('/api/health', { accept: 'application/json' });
  check(
    'api_health_worker_json',
    h.status === 200 && h.worker && h.type.startsWith('application/json'),
    brief(h),
  );
  for (const [name, headers] of [
    ['api_unknown_json_404', { accept: 'application/json' }],
    ['api_unknown_navigate_json_404', NAV],
  ]) {
    const r = await get('/api/v1/does-not-exist', headers);
    check(
      name,
      r.status === 404 && r.worker && !isHtml(r) && r.type.startsWith('application/json'),
      brief(r),
    );
  }
  const bare = await get('/api', NAV);
  note(
    'api_without_slash',
    `${brief(bare)} — /api не входить у патерн /api/*; у контракті лише /api/v1/* (Arch F.1)`,
  );
}

// 4. Відсутнє медіа (запит із <img>/<audio>/fetch) — 404 не-HTML, без прихованої підміни.
const missing = ['/media/image/000000000000/nope.svg'];
for (const [id, a] of Object.entries(catalog))
  if (!manifest.assets.some((m) => m.asset_id === id)) missing.push(`/${a.path}`);
for (const p of missing) {
  const r = await get(p);
  check(`missing_media_404_${p.split('/').pop()}`, r.status === 404 && !isHtml(r), brief(r));
  const n = await get(p, NAV);
  note(
    `missing_media_navigate_${p.split('/').pop()}`,
    `${brief(n)} — пряма навігація браузером на URL медіа`,
  );
}

// 5. Старий хешований JS попереднього релізу (вкладка, відкрита до деплою).
if (phase === 'r2') {
  const r = await get(`/${r1.app_js}`, {
    accept: '*/*',
    'sec-fetch-mode': 'no-cors',
    'sec-fetch-dest': 'script',
  });
  note(
    'previous_release_js',
    `${brief(r)} — старий JS не зберігається між релізами; клієнт має перезавантажити оболонку`,
  );
  check('previous_release_js_not_html', !(r.status === 200 && isHtml(r)), brief(r));
}

// 6. Tail: жодна статична відповідь не викликала Worker.
await sleep(15_000);
const tail = existsSync(TAIL_FILE) ? readFileSync(TAIL_FILE, 'utf8') : '';
const invoked = {};
for (const m of tail.matchAll(/"url"\s*:\s*"([^"]+)"/g)) {
  const p = new URL(m[1]).pathname;
  invoked[p] = (invoked[p] ?? 0) + 1;
}
const staticHits = [...staticPaths].filter((p) => invoked[p]);
// CPU Worker'а (для fallback: ціна deep link / промаху).
const cpu = {};
for (const m of tail.matchAll(/"cpuTime"\s*:\s*(\d+(?:\.\d+)?)/g))
  (cpu.all ??= []).push(Number(m[1]));
check(
  'static_never_invokes_worker',
  staticHits.length === 0,
  staticHits.length
    ? staticHits.join(', ')
    : `Worker викликано лише для: ${Object.keys(invoked).join(', ') || '—'}`,
);
check(
  'tail_captured_api',
  (invoked['/api/health'] ?? 0) > 0,
  'tail бачить виклики Worker (інакше перевірка вище нічого не доводить)',
);

const report = existsSync(SPIKE_REPORT) ? JSON.parse(readFileSync(SPIKE_REPORT, 'utf8')) : {};
report[`${SPIKE_MODE}/${phase}`] = {
  cpu_ms_max: cpu.all ? Math.max(...cpu.all) : null,
  at: new Date().toISOString(),
  checks,
  info,
  worker_invocations: invoked,
};
writeFileSync(SPIKE_REPORT, JSON.stringify(report, null, 2));
const failed = checks.filter((c) => !c.ok);
console.log(`[${SPIKE_MODE}/${phase}] ${checks.length - failed.length}/${checks.length} PASS`);
process.exit(failed.length ? 1 : 0);
