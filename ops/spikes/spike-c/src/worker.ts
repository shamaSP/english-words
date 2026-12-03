// Spike C. Кожна відповідь Worker'а має заголовок `x-ew-worker`, щоб перевірка бачила, чи статичний запит
// узагалі дійшов до Worker'а (Arch v1.6 §1: наявна статика — без Worker'а).
//
// Дві конфігурації (однаковий код):
//   wrangler.edge.jsonc          — як у продакшні зараз: not_found_handling = SPA, run_worker_first = ["/api/*"].
//                                  Worker бачить лише /api/*.
//   wrangler.edge-fallback.jsonc — not_found_handling = none: Worker бачить /api/* і лише ті запити, для яких
//                                  немає статичного файла, і сам вирішує: SPA-оболонка для навігації на маршрут
//                                  застосунку, 404 для всього, що схоже на файл (медіа, JS) — без підміни.
export interface Env {
  readonly ASSETS: Fetcher;
}

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-ew-worker': '1',
};
const notFound = () =>
  new Response(JSON.stringify({ code: 'RESOURCE_NOT_FOUND' }), {
    status: 404,
    headers: JSON_HEADERS,
  });

function isNavigation(request: Request): boolean {
  const mode = request.headers.get('sec-fetch-mode');
  if (mode) return mode === 'navigate';
  return (request.headers.get('accept') ?? '').includes('text/html');
}

/** Шлях, який означає файл, а не маршрут SPA: медіа, хешовані бандли, будь-що з розширенням. */
function looksLikeFile(pathname: string): boolean {
  if (pathname.startsWith('/media/') || pathname.startsWith('/assets/')) return true;
  return /\.[a-z0-9]{1,8}$/i.test(pathname.slice(pathname.lastIndexOf('/') + 1));
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api/health') {
      return new Response(JSON.stringify({ status: 'ok' }), { headers: JSON_HEADERS });
    }
    // Невідомий /api/* — JSON 404, ніколи не SPA HTML (v1.6 §1).
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return notFound();

    // Сюди доходить лише промах статики (у fallback-конфігурації).
    if (
      (request.method === 'GET' || request.method === 'HEAD') &&
      isNavigation(request) &&
      !looksLikeFile(url.pathname)
    ) {
      const shell = await env.ASSETS.fetch(
        new Request(new URL('/', url), { method: request.method }),
      );
      const headers = new Headers(shell.headers);
      headers.set('x-ew-worker', '1');
      headers.set('cache-control', 'no-cache');
      return new Response(shell.body, { status: shell.status, headers });
    }
    return notFound();
  },
} satisfies ExportedHandler<Env>;
