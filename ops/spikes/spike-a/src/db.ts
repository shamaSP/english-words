/** Мінімальний порт БД для спайка: один і той самий код сценаріїв працює на PGlite (CI) і Neon (workerd). */
export interface Tx {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}
export interface Db extends Tx {
  /** Справжня транзакція БД: BEGIN … COMMIT, ROLLBACK при будь-якій помилці (Arch v1.6 §3). */
  tx<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
}

export function pgCode(e: unknown): string | undefined {
  return typeof e === 'object' && e !== null && 'code' in e
    ? String((e as { code: unknown }).code)
    : undefined;
}
