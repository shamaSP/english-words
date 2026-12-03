import { Pool } from 'pg';
import type { Db, Tx } from './db';

/**
 * Варіант через Cloudflare Hyperdrive + node-postgres (рекомендований Cloudflare драйвер для Postgres).
 * Hyperdrive тримає теплі з'єднання до Neon, тож Worker не робить TLS + SCRAM на кожен запит.
 * Пул Hyperdrive працює в transaction mode — інтерактивні транзакції зберігаються.
 */
export function hyperdriveDb(connectionString: string): Db & { end(): Promise<void> } {
  const pool = new Pool({ connectionString, max: 4 });
  const query: Tx['query'] = async (sql, params) => ({
    rows: (await pool.query(sql, params as unknown[])).rows,
  });
  return {
    query,
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn({
          query: async (sql, params) => ({
            rows: (await client.query(sql, params as unknown[])).rows,
          }),
        });
        await client.query('COMMIT');
        return result;
      } catch (e) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw e;
      } finally {
        client.release();
      }
    },
    end: () => pool.end(),
  };
}
