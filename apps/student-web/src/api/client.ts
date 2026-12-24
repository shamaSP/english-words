/**
 * Клієнт `/api/v1` (Arch v1.4 F.2, ТЗ §20.15, §20.18, §22.2).
 * - Сесія — `Authorization: Bearer` з AuthPort.
 * - Write-команди — з `Idempotency-Key`; повтор тієї самої команди (retry) використовує той самий ключ (§22.2).
 * - Помилка — машинний `code` з тіла; повідомлення локалізує UI (`messages.ts`).
 */
import { ErrorResponse } from '@ew/contracts';

export type ApiResult<T> =
  | { ok: true; status: number; data: T }
  | {
      ok: false;
      status: number;
      code: string;
      retryable: boolean;
      details?: Record<string, unknown>;
    };

export interface ApiClient {
  get<T>(path: string): Promise<ApiResult<T>>;
  command<T>(path: string, body: unknown, idempotencyKey: string): Promise<ApiResult<T>>;
  /** Читання з тілом запиту: POST із сесією, без Idempotency-Key — сервер нічого не записує (ERRATA E-29). */
  read<T>(path: string, body: unknown): Promise<ApiResult<T>>;
  /** Публічна операція без сесії й без Idempotency-Key (ERRATA E-10: відновлення доступу). */
  publicPost<T>(path: string, body: unknown): Promise<ApiResult<T>>;
}

export function createApiClient(
  getToken: () => Promise<string | null>,
  fetchFn: typeof fetch = fetch,
): ApiClient {
  async function call<T>(path: string, init: RequestInit, auth = true): Promise<ApiResult<T>> {
    let res: Response;
    try {
      const token = auth ? await getToken() : null;
      const headers = new Headers(init.headers);
      headers.set('accept', 'application/json');
      if (token) headers.set('authorization', `Bearer ${token}`);
      res = await fetchFn(path, { ...init, headers });
    } catch {
      return { ok: false, status: 0, code: 'NETWORK', retryable: true };
    }
    const json: unknown = await res.json().catch(() => null);
    if (res.ok) return { ok: true, status: res.status, data: json as T };
    const err = ErrorResponse.safeParse(json);
    return err.success
      ? {
          ok: false,
          status: res.status,
          code: err.data.code,
          retryable: err.data.retryable,
          ...(err.data.details ? { details: err.data.details } : {}),
        }
      : { ok: false, status: res.status, code: 'UNKNOWN', retryable: res.status >= 500 };
  }
  return {
    get: (path) => call(path, { method: 'GET' }),
    command: (path, body, idempotencyKey) =>
      call(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': idempotencyKey },
        body: JSON.stringify(body),
      }),
    read: (path, body) =>
      call(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    publicPost: (path, body) =>
      call(
        path,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
        false,
      ),
  };
}

/** Збій, після якого невідомо, чи виконано команду: немає мережі або сервер тимчасово недоступний. */
const isTransient = (r: ApiResult<unknown>) =>
  !r.ok && (r.code === 'NETWORK' || r.code === 'DEPENDENCY_UNAVAILABLE' || r.status >= 500);

/**
 * Команда з одним повтором після тимчасового збою. Повтор — тим самим Idempotency-Key і тілом (ТЗ §20.15, §22.2):
 * якщо сервер уже виконав перший запит, він поверне ту саму відповідь, а не виконає команду вдруге.
 */
export async function commandWithRetry<T>(
  api: Pick<ApiClient, 'command'>,
  path: string,
  body: unknown,
  delayMs = 800,
): Promise<ApiResult<T>> {
  const key = newIdempotencyKey();
  const first = await api.command<T>(path, body, key);
  if (!isTransient(first)) return first;
  await new Promise((done) => setTimeout(done, delayMs));
  return api.command<T>(path, body, key);
}

/** Новий ключ для нової команди; той самий — для повтору тієї ж команди. */
export const newIdempotencyKey = () => crypto.randomUUID();
