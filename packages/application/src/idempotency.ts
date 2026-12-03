/** ТЗ v1.2 §20.14 api.idempotency_retention_days. */
export const IDEMPOTENCY_RETENTION_DAYS = 7;

function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
}

/**
 * Хеш запиту для порівняння повторів з тим самим Idempotency-Key (ТЗ v1.2 §20.15; TV-08/TV-18).
 * Канонічний JSON (відсортовані ключі) → SHA-256 (WebCrypto: однаково у Workers і Node).
 */
export async function requestHash(routeFingerprint: string, payload: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(`${routeFingerprint}\n${canonical(payload)}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
