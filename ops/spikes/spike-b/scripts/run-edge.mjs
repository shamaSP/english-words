// Spike B на справжньому Cloudflare + Clerk (dev-інстанс) + Neon (гілка spike-a). Лише синтетичні акаунти.
// Env: CLERK_SECRET_KEY, SPIKE_DATABASE_URL, SPIKE_URL, SPIKE_TOKEN, TAIL_FILE, SPIKE_REPORT.
// Секрети й паролі не друкуються; тестовий акаунт видаляється наприкінці.
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { generateRecoveryCode, hashRecoveryCode } from '../../../../packages/auth/src/recovery.ts';
import { neon } from '@neondatabase/serverless';

const {
  CLERK_SECRET_KEY,
  SPIKE_DATABASE_URL,
  SPIKE_URL,
  SPIKE_TOKEN,
  TAIL_FILE,
  SPIKE_REPORT = 'spike-b-report.json',
} = process.env;
for (const [k, v] of Object.entries({
  CLERK_SECRET_KEY,
  SPIKE_DATABASE_URL,
  SPIKE_URL,
  SPIKE_TOKEN,
  TAIL_FILE,
})) {
  if (!v) {
    console.error(`${k} is required`);
    process.exit(2);
  }
}
// Розбір потоку JSON-об'єктів з `wrangler tail --format json` (може бути багаторядковим).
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
};

async function clerk(method, path, body) {
  const res = await fetch(`https://api.clerk.com/v1${path}`, {
    method,
    headers: { authorization: `Bearer ${CLERK_SECRET_KEY}`, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  const text = await res.text();
  if (res.status >= 400)
    console.log(`clerk ${method} ${path.split('/').slice(0, 2).join('/')} → ${res.status}`); // без тіла: там можуть бути дані акаунта
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

const worker = (path, init = {}) =>
  fetch(new URL(path, SPIKE_URL), {
    ...init,
    headers: { 'x-spike-token': SPIKE_TOKEN, ...(init.headers ?? {}) },
  });

const sql = neon(SPIKE_DATABASE_URL);
const username = `spikeb_${randomBytes(4).toString('hex')}`;
const password1 = `${randomBytes(18).toString('base64url')}Aa1!`;
const password2 = `${randomBytes(18).toString('base64url')}Bb2!`;
let clerkUserId = null;
const report = { username, checks };

try {
  // 1. Учень: username + пароль, БЕЗ email (ТЗ §3.1; v1.6 vector 1).
  const created = await clerk('POST', '/users', { username, password: password1 });
  clerkUserId = created.json?.id ?? null;
  check(
    'signup_username_only_no_email',
    created.status === 200 && created.json.email_addresses.length === 0,
    `status ${created.status}, emails=${created.json?.email_addresses?.length}`,
  );

  // Продуктовий профіль у нашій БД (рік народження — тут, не в Clerk).
  const userId = randomUUID();
  await sql.query(
    `INSERT INTO user_profiles (user_id, auth_subject, username, username_norm, birth_year, role, profile_timezone, created_at, updated_at)
     VALUES ($1, $2, $3, $3, 2015, 'student', 'Europe/Kyiv', now(), now())`,
    [userId, clerkUserId, username],
  );

  // 2. Сесія → JWT → перевірка у Worker'і (v1.6 vector 2/6).
  const session = await clerk('POST', '/sessions', { user_id: clerkUserId });
  const tokens = [];
  for (let i = 0; i < 20; i++) {
    const t = await clerk('POST', `/sessions/${session.json.id}/tokens`, {});
    tokens.push(t.json.jwt);
  }
  const verified = [];
  for (const t of tokens) {
    const r = await worker('/verify', {
      method: 'POST',
      headers: { authorization: `Bearer ${t}` },
    });
    verified.push(r.status === 200 && (await r.json()).subject === clerkUserId);
  }
  check('verify_real_clerk_jwt', verified.every(Boolean), `${verified.filter(Boolean).length}/20`);
  const [h, p, s] = tokens[0].split('.');
  const tampered = `${h}.${Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p, 'base64url')), sub: 'user_admin' })).toString('base64url')}.${s}`;
  check(
    'reject_forged_jwt',
    (await worker('/verify', { method: 'POST', headers: { authorization: `Bearer ${tampered}` } }))
      .status === 401,
  );

  // 3. Відновлення без email одноразовим кодом (ТЗ §3.1; v1.6 vector 3).
  const code = generateRecoveryCode();
  await sql.query(
    `INSERT INTO recovery_methods (recovery_method_id, user_id, method_type, secret_hash, created_at) VALUES ($1, $2, 'recovery_code', $3, now())`,
    [randomUUID(), userId, await hashRecoveryCode(code)],
  );
  const recover = (c, pw) =>
    worker('/recover', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userId, code: c, newPassword: pw }),
    });
  const wrong = await recover(generateRecoveryCode(), password2);
  check('recovery_wrong_code_rejected', wrong.status === 400);
  const ok = await recover(code.toLowerCase(), password2);
  check('recovery_code_resets_password', ok.status === 200, `status ${ok.status}`);
  const replay = await recover(code, password1);
  check('recovery_code_single_use', replay.status === 400);
  const unknownUser = await worker('/recover', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ userId: randomUUID(), code, newPassword: password1 }),
  });
  check(
    'recovery_no_enumeration',
    unknownUser.status === wrong.status &&
      (await unknownUser.text()) === JSON.stringify({ ok: false, code: 'RECOVERY_REJECTED' }),
  );
  const newPw = await clerk('POST', `/users/${clerkUserId}/verify_password`, {
    password: password2,
  });
  const oldPw = await clerk('POST', `/users/${clerkUserId}/verify_password`, {
    password: password1,
  });
  check(
    'new_password_works_old_does_not',
    newPw.json?.verified === true && oldPw.json?.verified !== true,
    `new=${newPw.status}/${newPw.json?.verified} old=${oldPw.status}`,
  );

  // CPU з tail.
  await sleep(15_000);
  const events = parseObjects(readFileSync(TAIL_FILE, 'utf8'));
  const cpu = {};
  for (const e of events) {
    const u = e?.event?.request?.url;
    if (!u || typeof e.cpuTime !== 'number') continue;
    (cpu[new URL(u).pathname] ??= []).push(e.cpuTime);
  }
  const stats = (xs) => {
    const s = [...xs].sort((a, b) => a - b);
    return {
      n: s.length,
      p50: s[Math.floor(s.length / 2)],
      p95: s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)],
      max: s.at(-1),
      over10: s.filter((x) => x > 10).length,
    };
  };
  report.cpu = Object.fromEntries(Object.entries(cpu).map(([k, v]) => [k, stats(v)]));
  for (const [k, v] of Object.entries(report.cpu))
    console.log(`CPU ${k}: n=${v.n} p50=${v.p50} p95=${v.p95} max=${v.max} >10мс=${v.over10}`);
  const verifyCpu = report.cpu['/verify'];
  check('verify_cpu_under_10ms', !!verifyCpu && verifyCpu.over10 === 0, JSON.stringify(verifyCpu));
} finally {
  if (clerkUserId) {
    const del = await clerk('DELETE', `/users/${clerkUserId}`);
    console.log(`cleanup clerk user: ${del.status}`);
  }
  writeFileSync(SPIKE_REPORT, JSON.stringify(report, null, 2));
}

const failed = checks.filter((c) => !c.ok);
if (failed.length) {
  console.error(`Spike B FAILED: ${failed.map((f) => f.name).join(', ')}`);
  process.exit(1);
}
console.log('Spike B PASS.');
