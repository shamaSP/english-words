/**
 * Username акаунта з Clerk Backend API (ADR-0007): сервер не довіряє username від клієнта (Arch v1.4 §11.1).
 * Секретний ключ — лише секрет Worker'а; у відповідь і логи не потрапляє.
 */
export async function clerkUsername(
  secretKey: string,
  userId: string,
  doFetch: typeof fetch = fetch,
): Promise<string | null> {
  if (!/^user_[A-Za-z0-9]+$/.test(userId)) return null;
  const res = await doFetch(`https://api.clerk.com/v1/users/${userId}`, {
    headers: { authorization: `Bearer ${secretKey}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`clerk users ${res.status}`);
  const body = (await res.json()) as { username?: unknown };
  return typeof body.username === 'string' && body.username ? body.username : null;
}

export type SetPasswordResult = 'ok' | 'rejected' | 'not_found';

/**
 * Новий пароль через Clerk Backend API після успішного recovery-коду (ADR-0004 п. 2, ADR-0008).
 * Завершує інші сесії акаунта. `rejected` — пароль не пройшов політику провайдера (слабкий/скомпрометований):
 * код тоді не витрачається (викликач повертає його). Пароль не логується й не повертається.
 */
export async function clerkSetPassword(
  secretKey: string,
  userId: string,
  password: string,
  doFetch: typeof fetch = fetch,
): Promise<SetPasswordResult> {
  if (!/^user_[A-Za-z0-9]+$/.test(userId)) return 'not_found';
  const res = await doFetch(`https://api.clerk.com/v1/users/${userId}`, {
    method: 'PATCH',
    headers: { authorization: `Bearer ${secretKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({ password, sign_out_of_other_sessions: true }),
  });
  if (res.ok) return 'ok';
  if (res.status === 404) return 'not_found';
  if (res.status === 422 || res.status === 400) return 'rejected';
  throw new Error(`clerk users patch ${res.status}`);
}
