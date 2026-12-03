#!/usr/bin/env node
/**
 * SQL службового створення класу (D-40, ADR-0014) → stdout.
 *   node --experimental-strip-types class-setup-cli.ts --config content/classes/d21-designers.json \
 *     --teacher <username> --reason "<чиє рішення>" [--link-out <file>] [--site https://…]
 * Якщо задано змінну JOIN_KEY_B64 (32 байти base64) — генерує перше посилання-запрошення: у SQL ідуть лише hash,
 * fingerprint і ciphertext (ТЗ §4.2), а саме посилання — у файл --link-out (не в stdout і не в журнал SQL).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { classSetupSql, joinCredentialSeed, loadClassConfig } from './class-setup.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const { values } = parseArgs({
  options: {
    config: { type: 'string', default: 'content/classes/d21-designers.json' },
    teacher: { type: 'string' },
    reason: { type: 'string' },
    'link-out': { type: 'string' },
    site: { type: 'string', default: 'https://english-words.sshamap.workers.dev' },
    /** Clerk user id нового акаунта викладача — створити профіль викладача (крок bootstrap). */
    'teacher-subject': { type: 'string' },
  },
});
if (!values.teacher || !values.reason) {
  console.error('usage: --teacher <username> --reason "<reason>" [--config …] [--link-out file]');
  process.exit(2);
}
const cfg = await loadClassConfig(root, values.config!);

/** UUIDv7 (RFC 9562): 48 біт часу + випадкові біти. */
function uuidv7(): string {
  const b = randomBytes(16);
  const t = BigInt(Date.now());
  for (let i = 0; i < 6; i++) b[i] = Number((t >> BigInt(8 * (5 - i))) & 0xffn);
  b[6] = (b[6]! & 0x0f) | 0x70;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

let credential = null;
const keyB64 = process.env.JOIN_KEY_B64;
if (keyB64) {
  const token = randomBytes(16).toString('base64url');
  credential = joinCredentialSeed(keyB64, token, randomUUID());
  if (values['link-out'])
    await writeFile(values['link-out'], `${values.site!.replace(/\/$/, '')}/join/${token}\n`);
}

process.stdout.write(
  classSetupSql(cfg, {
    teacherUsername: values.teacher,
    bootstrap: values['teacher-subject']
      ? { userId: uuidv7(), authSubject: values['teacher-subject'], timezone: 'Europe/Kyiv' }
      : null,
    reason: values.reason,
    now: new Date().toISOString(),
    credential,
  }),
);
