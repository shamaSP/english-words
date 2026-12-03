// Smoke-перевірка розгорнутого production (Arch v1.4 «postdeploy: smoke»; ADR-0005; Arch v1.6 §1).
// Ті самі правила маршрутизації, що й smoke.mjs у workerd, але проти справжнього хоста. Лише GET/POST без сесії:
// не створює даних і не будить БД (усі перевірені маршрути відповідають до звернення до Neon).
// node:https, а не fetch: undici перезаписує Sec-Fetch-Mode, і навігацію не відтворити.
import https from 'node:https';

const BASE = process.env.PROD_URL ?? 'https://english-words.sshamap.workers.dev';
const failures = [];

function request(path, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request(new URL(path, BASE), { method, headers, timeout: 15_000 }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (text += c));
      res.on('end', () =>
        resolve({
          status: res.statusCode,
          type: res.headers['content-type'] ?? '',
          text,
          headers: res.headers,
        }),
      );
    });
    req.on('timeout', () => req.destroy(new Error(`timeout ${path}`)));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function check(name, path, expectStatus, expectType, opts, extra) {
  try {
    const t0 = Date.now();
    const res = await request(path, opts);
    const ms = Date.now() - t0;
    let ok = res.status === expectStatus && res.type.includes(expectType);
    let note = '';
    if (ok && extra) {
      note = extra(res) ?? '';
      ok = !note;
    }
    console.log(
      `${ok ? 'PASS' : 'FAIL'} ${name}: ${path} → ${res.status} ${res.type} (${ms} ms)${note ? ` — ${note}` : ''}`,
    );
    if (!ok) failures.push(name);
  } catch (e) {
    console.log(`FAIL ${name}: ${path} → ${e.message}`);
    failures.push(name);
  }
}

const json = (want) => (res) => {
  try {
    const body = JSON.parse(res.text);
    return Object.entries(want).every(([k, v]) => body[k] === v)
      ? ''
      : `body ${res.text.slice(0, 120)}`;
  } catch {
    return 'not JSON';
  }
};
const NAV = { 'sec-fetch-mode': 'navigate', accept: 'text/html' };
const ASSET = { 'sec-fetch-mode': 'no-cors' };

await check('spa shell', '/', 200, 'text/html');
await check('deep link → shell (ADR-0005)', '/learn/deep/route', 200, 'text/html', {
  headers: NAV,
});
await check(
  'missing media → 404, no SPA substitution',
  '/media/image/0123456789ab/missing.svg',
  404,
  'application/json',
  {
    headers: ASSET,
  },
);
await check('worker liveness', '/api/health', 200, 'application/json', {}, json({ status: 'ok' }));
await check('unknown api → JSON 404', '/api/v1/unknown', 404, 'application/json');
await check(
  'me without session → 401',
  '/api/v1/me',
  401,
  'application/json',
  {},
  json({ code: 'UNAUTHENTICATED' }),
);
// ADR-0008: маршрут відновлення розгорнутий; невалідне тіло відхиляється до будь-якої роботи з БД.
await check(
  'recovery redeem validates input',
  '/api/v1/recovery/redeem',
  400,
  'application/json',
  { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' },
  json({ code: 'VALIDATION_ERROR' }),
);

if (failures.length) {
  console.log(`::error::Prod smoke failed: ${failures.join('; ')}`);
  process.exit(1);
}
console.log(`Prod smoke OK (${BASE}).`);
