// ADR-0005 (Spike C): `not_found_handling = "none"` — промах статики приходить у Worker, а не підміняється
// SPA-оболонкою платформи. Наявні файли, як і раніше, віддаються без Worker'а (Arch v1.6 §1).

/** Навігація браузера на сторінку (не <img>/<audio>/fetch). Без Sec-Fetch-Mode — за `Accept: text/html`. */
export function isNavigation(headers: Headers): boolean {
  const mode = headers.get('sec-fetch-mode');
  if (mode) return mode === 'navigate';
  return (headers.get('accept') ?? '').includes('text/html');
}

/** Публічні префікси статики (Arch v1.6 §5): медіа і хешовані бандли Vite. Новий префікс додавати сюди. */
const STATIC_PREFIXES = ['/media/', '/assets/', '/images/'];

/** Шлях означає файл, а не маршрут SPA → на промах лише 404, жодної підміни (v1.6 «no hidden fallback»). */
export function looksLikeFile(pathname: string): boolean {
  if (STATIC_PREFIXES.some((p) => pathname.startsWith(p))) return true;
  const last = pathname.slice(pathname.lastIndexOf('/') + 1);
  return /\.[a-z0-9]{1,8}$/i.test(last);
}

/** Чи віддати SPA-оболонку на цей промах (deep link застосунку). */
export function shouldServeShell(method: string, pathname: string, headers: Headers): boolean {
  return (
    (method === 'GET' || method === 'HEAD') && isNavigation(headers) && !looksLikeFile(pathname)
  );
}
