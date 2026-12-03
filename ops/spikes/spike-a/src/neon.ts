import { Pool } from '@neondatabase/serverless';
import type { Db, Tx } from './db';

/**
 * Neon serverless driver через WebSocket Pool — єдиний варіант з інтерактивними транзакціями
 * в Workers (Arch v1.5 §12: не робити multi-step транзакцію незалежними HTTP-запитами).
 */
export function neonDb(connectionString: string): Db & { end(): Promise<void> } {
  const pool = new Pool({ connectionString, max: 4 });
  const query: Tx['query'] = async (sql, params) => {
    const r = await pool.query(sql, params as unknown[]);
    return { rows: r.rows };
  };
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
