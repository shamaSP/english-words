import { neon } from '@neondatabase/serverless';

/**
 * Мінімальний SQL-порт для команд (ADR-0003): один виклик = один оператор = одна неявна транзакція.
 * Реалізації: Neon HTTP (Worker) і PGlite (тести). Без інтерактивних транзакцій.
 */
export interface SqlClient {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
}

/** Neon HTTP-драйвер (ADR-0003). Рядок підключення — лише з секрету Worker'а. */
export function neonHttpClient(connectionString: string): SqlClient {
  const sql = neon(connectionString);
  return { query: async (text, params) => (await sql.query(text, params ?? [])) as never[] };
}

/** Код помилки PostgreSQL (SQLSTATE) і назва обмеження, якщо є. */
export function pgError(e: unknown): { code?: string; constraint?: string } {
  if (typeof e !== 'object' || e === null) return {};
  const o = e as { code?: unknown; constraint?: unknown };
  return {
    code: o.code == null ? undefined : String(o.code),
    constraint: o.constraint == null ? undefined : String(o.constraint),
  };
}
