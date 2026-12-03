// Spike A у справжньому workerd проти Neon (гілка spike-a). Рядок підключення — лише зі змінної середовища
// SPIKE_DATABASE_URL (GitHub environment `spike`); не друкується й не пишеться у звіт.
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { unstable_startWorker } from 'wrangler';

const url = process.env.SPIKE_DATABASE_URL;
if (!url) {
  console.error('SPIKE_DATABASE_URL is not set');
  process.exit(2);
}
process.env.WRANGLER_SEND_METRICS = 'false';
const token = randomUUID();

const worker = await unstable_startWorker({
  config: new URL('../wrangler.jsonc', import.meta.url).pathname,
  bindings: {
    DATABASE_URL: { type: 'plain_text', value: url },
    SPIKE_TOKEN: { type: 'plain_text', value: token },
  },
  dev: {
    server: { hostname: '127.0.0.1', port: 0 },
    inspector: false,
    remote: false,
    logLevel: 'warn',
  },
});

let report;
try {
  await worker.ready;
  const runId = `gh-${process.env.GITHUB_RUN_ID ?? 'local'}-${Date.now()}`;
  const rounds = [];
  // Кілька проходів: перший включає «холодний» старт Neon compute.
  for (let i = 0; i < 3; i++) {
    const res = await worker.fetch(`http://spike.local/run?run=${runId}-${i}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error(`worker returned ${res.status}: ${await res.text()}`);
    rounds.push((await res.json()).results);
  }
  report = {
    runId,
    runtime: 'workerd (local)',
    database: 'Neon eu-central-1, branch spike-a',
    rounds,
  };
} finally {
  await worker.dispose();
}

const failed = report.rounds.flat().filter((r) => !r.ok);
for (const [i, round] of report.rounds.entries()) {
  for (const r of round)
    console.log(
      `${r.ok ? 'PASS' : 'FAIL'} [${i + 1}] ${r.name.padEnd(30)} ${String(r.ms).padStart(5)} ms  ${r.detail}`,
    );
}
writeFileSync(process.env.SPIKE_REPORT ?? 'spike-a-report.json', JSON.stringify(report, null, 2));
if (failed.length) {
  console.error(`Spike A FAILED: ${failed.length} scenario run(s)`);
  process.exit(1);
}
console.log('Spike A PASS (workerd + Neon).');
