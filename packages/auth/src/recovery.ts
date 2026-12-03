/**
 * Одноразові recovery-коди учня без email (ТЗ v1.2 §3.1; ADR-0004).
 * Код — 128 біт випадковості (не пароль, який вигадує людина), тож повільний KDF не потрібен:
 * у `recovery_methods.secret_hash` зберігається SHA-256 від нормалізованого коду (CPU < 1 мс у Worker'і).
 * Відкритий код показується користувачу один раз і ніде не зберігається/не логується.
 */

// Crockford Base32: без I, L, O, U — менше плутанини для дітей при переписуванні.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** 26 символів Base32 (130 біт, з них 128 випадкових) групами по 4 через дефіс. */
export function generateRecoveryCode(
  random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n)),
): string {
  const bytes = random(16);
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out.match(/.{1,4}/g)!.join('-');
}

/** Нормалізація введення: регістр, пробіли/дефіси, типові заміни Crockford (O→0, I/L→1). */
export function normalizeRecoveryCode(input: string): string | null {
  const s = input.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (s.length !== 26 || [...s].some((c) => !ALPHABET.includes(c))) return null;
  return s;
}

export async function hashRecoveryCode(input: string): Promise<string | null> {
  const normalized = normalizeRecoveryCode(input);
  if (!normalized) return null;
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`ew-recovery-v1:${normalized}`),
  );
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
