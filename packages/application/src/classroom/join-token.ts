/**
 * Токен посилання-запрошення (ТЗ v1.2 §4.2, Arch v1.4 §15 «Class join credential», секрет JOIN_CREDENTIAL_KEY_V<n>).
 * - plaintext: 16 випадкових байтів (128 біт) у base64url — достатня ентропія для online credential;
 * - token_hash: SHA-256 hex — перевірка під час вступу;
 * - token_fingerprint: HMAC-незалежний короткий відбиток (SHA-256 з префіксом, 24 hex) — dedupe/audit;
 * - ciphertext: AES-256-GCM, конверт `iv(12) ‖ ciphertext+tag`, ключ версії `v<n>` — лише для повторного показу викладачу.
 * Лише WebCrypto: однаково в Workers і Node.
 */

const enc = new TextEncoder();
const dec = new TextDecoder();

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(s.length));
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
const toBase64Url = (bytes: Uint8Array) =>
  toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const hex = (buf: ArrayBuffer) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export function generateJoinToken(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
}

export async function hashJoinToken(token: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', enc.encode(token)));
}

export async function fingerprintJoinToken(token: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', enc.encode(`fp:v1:${token}`))).slice(0, 24);
}

/** Ключ шифрування токенів: версія і 32 байти в base64 (секрет Worker'а, у клієнт не потрапляє). */
export interface JoinKey {
  readonly version: string;
  readonly keyB64: string;
}

async function importKey(k: JoinKey): ReturnType<typeof crypto.subtle.importKey> {
  const raw = fromBase64(k.keyB64);
  if (raw.length !== 32) throw new Error('JOIN_CREDENTIAL_KEY must be 32 bytes (base64)');
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function encryptJoinToken(k: JoinKey, token: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await importKey(k), enc.encode(token)),
  );
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv);
  out.set(ct, iv.length);
  return toBase64(out);
}

export async function decryptJoinToken(k: JoinKey, envelopeB64: string): Promise<string> {
  const env = fromBase64(envelopeB64);
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: env.subarray(0, 12) },
    await importKey(k),
    env.subarray(12),
  );
  return dec.decode(pt);
}
