import type { PGlite } from '@electric-sql/pglite';

/**
 * Нормалізований знімок схеми public: колонки, обмеження, індекси.
 * Використовується, щоб довести нульовий diff між baseline DDL (Arch v1.4 App E) і Drizzle-міграцією.
 */
export async function catalogSnapshot(db: PGlite): Promise<string[]> {
  const rows: string[] = [];
  const cols = await db.query<{ r: string }>(`
    SELECT format('column %s.%s %s%s%s', c.relname, a.attname, format_type(a.atttypid, a.atttypmod),
                  CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END,
                  coalesce(' DEFAULT ' || pg_get_expr(d.adbin, d.adrelid), '')) AS r
    FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped`);
  const cons = await db.query<{ r: string }>(`
    SELECT format('constraint %s %s', c.relname, pg_get_constraintdef(k.oid, true)) AS r
    FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'`);
  const idx = await db.query<{ r: string }>(`
    SELECT format('index %s %s', i.tablename,
                  regexp_replace(i.indexdef, '^CREATE (UNIQUE )?INDEX \\S+ ON ', 'CREATE \\1INDEX ON ')) AS r
    FROM pg_indexes i WHERE i.schemaname = 'public'`);
  for (const q of [cols, cons, idx]) for (const x of q.rows) rows.push(x.r);
  return rows.sort();
}
