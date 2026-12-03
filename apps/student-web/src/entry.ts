/**
 * Точки входу за посиланням (D-40, ADR-0014):
 *  - `/join/<токен>` — посилання для учнів класу: роль не вибирається (лише учень), після входу — вступ до класу;
 *  - `/teacher` — посилання викладача: роль не вибирається (лише викладач), після входу — кабінет.
 * Токен зберігається в sessionStorage до успішного вступу, щоб пережити реєстрацію й перезавантаження сторінки.
 * Учень не має шляху прочитати токен після вступу (ТЗ §4.2) — токен прибирається з адреси й сховища.
 */
export type Entry = { kind: 'join'; token: string } | { kind: 'teacher' } | null;

const KEY = 'ew.join_token';
const TOKEN_RE = /^[A-Za-z0-9_-]{20,64}$/;

function storage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function readEntry(pathname: string): Entry {
  const m = /^\/join\/([^/?#]+)\/?$/.exec(pathname);
  if (m && TOKEN_RE.test(m[1])) {
    storage()?.setItem(KEY, m[1]);
    return { kind: 'join', token: m[1] };
  }
  if (pathname === '/teacher' || pathname === '/teacher/') return { kind: 'teacher' };
  const saved = storage()?.getItem(KEY);
  return saved && TOKEN_RE.test(saved) ? { kind: 'join', token: saved } : null;
}

export function clearJoinEntry() {
  storage()?.removeItem(KEY);
  if (/^\/join\//.test(window.location.pathname)) window.history.replaceState(null, '', '/');
}

export function isEntryPath(pathname: string): boolean {
  return /^\/join\/[^/]+\/?$/.test(pathname) || pathname === '/teacher' || pathname === '/teacher/';
}
