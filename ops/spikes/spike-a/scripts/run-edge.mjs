// Spike A на справжньому Cloudflare: затримка і CPU однієї формальної відповіді.
// Вхід (env): SPIKE_URL, SPIKE_TOKEN, TAIL_FILE (вивід `wrangler tail --format json`), SPIKE_REPORT.
// CPU береться з подій tail (поле cpuTime), а не з годинника Worker'а (у Workers він заморожений під час CPU-роботи).
import { readFileSync, writeFileSync } from 'node:fs';

const {
  SPIKE_URL,
  SPIKE_TOKEN,
  TAIL_FILE,
  SPIKE_REPORT = 'spike-a-edge-report.json',
} = process.env;
if (!SPIKE_URL || !SPIKE_TOKEN || !TAIL_FILE) {
  console.error('SPIKE_URL, SPIKE_TOKEN and TAIL_FILE are required');
  process.exit(2);
}
const N = Number(process.env.SPIKE_N ?? 20);
const headers = { authorization: `Bearer ${SPIKE_TOKEN}`, 'content-type': 'application/json' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(path, body) {
  const t0 = Date.now();
  const res = await fetch(new URL(path, SPIKE_URL), {
    method: 'POST',
    headers,
    body: body && JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${path} → ${res.status}: ${text.slice(0, 200)}`);
  return {
    json: JSON.parse(text),
    clientMs: Date.now() - t0,
    placement: res.headers.get('cf-placement'),
  };
}

const pct = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] : null;
};

// Розбір потоку JSON-об'єктів (tail може друкувати їх багаторядково).
function parseObjects(text) {
  const out = [];
  let depth = 0,
    start = -1,
    inStr = false,
    esc = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') {
      if (depth++ === 0) start = i;
    } else if (ch === '}' && --depth === 0) {
      try {
        out.push(JSON.parse(text.slice(start, i + 1)));
      } catch {
        /* шум */
      }
    }
  }
  return out;
}

// Обидва варіанти підключення в однакових умовах: neon (WebSocket Pool) і hyperdrive (pg через Hyperdrive).
const VARIANTS = (process.env.SPIKE_VARIANTS ?? 'neon,hyperdrive,http').split(',');
// Контрольні заміри CPU без БД.
for (let i = 0; i < 10; i++) {
  await call('/noop');
  await call('/domain');
}
const perVariant = {};
for (const db of VARIANTS) {
  await call(`/rtt?db=${db}`); // прогрів
  const rtt = (await call(`/rtt?db=${db}`)).json.samples;
  const correctness = (await call(`/run?db=${db}&run=edge-${db}-${Date.now()}`)).json.results;
  const answers = [];
  for (let i = 0; i < N; i++) {
    const fixture = (await call(`/fixture?db=${db}&run=edge-${db}-${Date.now()}-${i}`)).json;
    const a = await call(`/answer?db=${db}`, fixture);
    answers.push({
      kind: a.json.result.kind,
      wallMs: a.json.wallMs,
      clientMs: a.clientMs,
      placement: a.placement,
    });
  }
  perVariant[db] = { rtt, correctness, answers };
}

await sleep(15_000); // дати tail дописати події
const events = parseObjects(readFileSync(TAIL_FILE, 'utf8'));
const byKey = {};
for (const e of events) {
  const raw = e?.event?.request?.url;
  if (!raw || typeof e.cpuTime !== 'number') continue;
  const u = new URL(raw);
  const key = ['/noop', '/domain'].includes(u.pathname)
    ? u.pathname
    : `${u.pathname}?db=${u.searchParams.get('db') ?? 'neon'}`;
  (byKey[key] ??= []).push({ cpu: e.cpuTime, wall: e.wallTime, outcome: e.outcome });
}
const cpuStats = Object.fromEntries(
  Object.entries(byKey).map(([k, xs]) => [
    k,
    {
      n: xs.length,
      cpu_p50: pct(
        xs.map((x) => x.cpu),
        50,
      ),
      cpu_p95: pct(
        xs.map((x) => x.cpu),
        95,
      ),
      cpu_max: Math.max(...xs.map((x) => x.cpu)),
      over_10ms: xs.filter((x) => x.cpu > 10).length,
      outcomes: [...new Set(xs.map((x) => x.outcome))],
    },
  ]),
);

const report = {
  worker: new URL(SPIKE_URL).host,
  variants: Object.fromEntries(
    Object.entries(perVariant).map(([db, v]) => [
      db,
      {
        placement: [...new Set(v.answers.map((a) => a.placement))],
        db_rtt_ms: v.rtt,
        correctness: v.correctness,
        answer: {
          n: v.answers.length,
          committed: v.answers.filter((a) => a.kind === 'committed').length,
          wall_p50: pct(
            v.answers.map((a) => a.wallMs),
            50,
          ),
          wall_p95: pct(
            v.answers.map((a) => a.wallMs),
            95,
          ),
          client_p50: pct(
            v.answers.map((a) => a.clientMs),
            50,
          ),
        },
      },
    ]),
  ),
  cpu_from_tail: cpuStats,
  tail_events: events.length,
};
writeFileSync(SPIKE_REPORT, JSON.stringify(report, null, 2));

for (const [db, v] of Object.entries(report.variants)) {
  for (const r of v.correctness)
    console.log(
      `${r.ok ? 'PASS' : 'FAIL'} [${db}] ${r.name.padEnd(30)} ${String(r.ms).padStart(5)} ms  ${r.detail}`,
    );
  console.log(
    `[${db}] placement: ${v.placement.join(', ')}; SELECT 1: ${v.db_rtt_ms.join(', ')} мс`,
  );
  console.log(
    `[${db}] answer ×${v.answer.n}: committed=${v.answer.committed}, wall p50=${v.answer.wall_p50} мс p95=${v.answer.wall_p95} мс`,
  );
}
for (const [k, s] of Object.entries(cpuStats).sort()) {
  console.log(
    `CPU ${k}: n=${s.n} p50=${s.cpu_p50} мс p95=${s.cpu_p95} мс max=${s.cpu_max} мс >10мс=${s.over_10ms} outcomes=${s.outcomes}`,
  );
}

const failed = Object.values(report.variants).reduce(
  (n, v) => n + v.correctness.filter((r) => !r.ok).length + (v.answer.n - v.answer.committed),
  0,
);
if (failed) {
  console.error(`Spike A edge FAILED (${failed})`);
  process.exit(1);
}
console.log('Spike A edge PASS (коректність). CPU — див. рядки CPU вище і поріг 10 мс Free.');
