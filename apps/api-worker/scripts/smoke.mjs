// Smoke-тест у справжньому workerd (локальний runtime Cloudflare) через Wrangler API.
// Перевіряє маршрутизацію Arch v1.6 §1 / gate V16-01 і ADR-0005: статичні файли без Worker, /api/* — Worker,
// JSON 404; промах статики — оболонка лише для навігації, інакше 404.
// Потрібен зібраний apps/student-web/dist.
import http from 'node:http';
import { unstable_startWorker } from 'wrangler';

process.env.WRANGLER_SEND_METRICS = 'false';
const worker = await unstable_startWorker({
  config: new URL('../wrangler.jsonc', import.meta.url).pathname,
  dev: {
    server: { hostname: '127.0.0.1', port: 0 },
    inspector: false,
    remote: false,
    logLevel: 'warn',
  },
});

const failures = [];
// node:http, а не fetch: undici перезаписує Sec-Fetch-Mode на «cors», і навігацію не відтворити.
function request(url, headers) {
  return new Promise((resolve, reject) => {
    http
      .get(url, { headers }, (res) => {
        res.resume();
        res.on('end', () =>
          resolve({ status: res.statusCode, type: res.headers['content-type'] ?? '' }),
        );
      })
      .on('error', reject);
  });
}

async function check(path, expectStatus, expectType, headers = {}) {
  const res = await request(new URL(path, await worker.url), headers);
  const ok = res.status === expectStatus && res.type.includes(expectType);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${path} → ${res.status} ${res.type}`);
  if (!ok) failures.push(path);
}

try {
  await worker.ready;
  await check('/', 200, 'text/html'); // SPA shell зі Static Assets
  const NAV = { 'sec-fetch-mode': 'navigate', accept: 'text/html' };
  await check('/learn/some/deep/route', 200, 'text/html', NAV); // deep link → оболонка (ADR-0005)
  // ADR-0005 / Spike C: промах файла — 404, жодної підміни на index.html.
  await check('/media/image/0123456789ab/missing.svg', 404, 'application/json', {
    'sec-fetch-mode': 'no-cors',
  });
  await check('/assets/app-old.js', 404, 'application/json', { 'sec-fetch-mode': 'no-cors' });
  await check('/api', 404, 'application/json', NAV);
  await check('/api/health', 200, 'application/json'); // Worker
  await check('/api/v1/unknown', 404, 'application/json'); // JSON 404, не SPA
  await check('/api/v1/me', 401, 'application/json'); // без сесії — UNAUTHENTICATED (ТЗ §20.18), без звернення до БД
} finally {
  await worker.dispose();
}
if (failures.length) {
  console.error(`Smoke failed: ${failures.join(', ')}`);
  process.exit(1);
}
console.log('Smoke OK (workerd).');
