/**
 * Безпечний опис неочікуваної помилки для логу Worker'а (ТЗ v1.2 §20.24 Observability: без PII і сирих відповідей).
 * - ConfigError: message — лише назва змінної оточення.
 * - Помилки БД: SQLSTATE завжди; текст — лише для класів 08 (з'єднання), 28 (автентифікація), 53/57 (ресурси/
 *   адміністративне завершення) і для помилок драйвера без SQLSTATE (HTTP/мережа). Ці повідомлення не містять
 *   значень параметрів запиту; паролі Postgres у текст помилок не включає. Текст обрізається й очищається від URL.
 */
const SAFE_SQLSTATE_CLASSES = new Set(['08', '28', '53', '57']);
const MAX = 200;

function scrub(message: string): string {
  return message
    .replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, '<url>')
    .replace(/npg_[A-Za-z0-9]+/g, '<secret>')
    .slice(0, MAX);
}

export function describeError(err: unknown): Record<string, string> {
  if (!(err instanceof Error)) return { error: typeof err };
  const out: Record<string, string> = { error: err.name };
  if (err.name === 'ConfigError') {
    out.missing = err.message;
    return out;
  }
  const o = err as Error & { code?: unknown; sourceError?: unknown };
  const code = o.code == null ? undefined : String(o.code);
  if (code) out.sqlstate = code;
  if (err.name === 'NeonDbError' || code) {
    if (!code || SAFE_SQLSTATE_CLASSES.has(code.slice(0, 2))) out.detail = scrub(err.message);
    if (o.sourceError instanceof Error) out.source = o.sourceError.name;
  }
  return out;
}
