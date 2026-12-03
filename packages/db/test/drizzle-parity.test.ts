/**
 * Drizzle-схема ≡ baseline DDL (Arch v1.4 App E.3: «Drizzle schema must generate equivalent
 * PK/FK/CHECK/partial UNIQUE/index behavior»; ROADMAP фаза 2 п. 2 — нульовий diff).
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { readBaselineDdl } from '../src/baseline';
import { catalogSnapshot } from '../src/catalog';

const MIGRATIONS = fileURLToPath(new URL('../drizzle/', import.meta.url));

async function applyMigrations(db: PGlite) {
  for (const f of readdirSync(MIGRATIONS)
    .filter((x) => x.endsWith('.sql'))
    .sort()) {
    for (const stmt of readFileSync(MIGRATIONS + f, 'utf8').split('--> statement-breakpoint')) {
      if (stmt.trim()) await db.exec(stmt);
    }
  }
}

describe('Drizzle migration vs Appendix E baseline DDL', () => {
  it('produces an identical catalog (columns, constraints, indexes)', async () => {
    const a = new PGlite();
    const b = new PGlite();
    await a.exec(readBaselineDdl());
    await applyMigrations(b);
    const [ddl, drizzle] = await Promise.all([catalogSnapshot(a), catalogSnapshot(b)]);
    await Promise.all([a.close(), b.close()]);
    const onlyDdl = ddl.filter((x) => !drizzle.includes(x));
    const onlyDrizzle = drizzle.filter((x) => !ddl.includes(x));
    expect({ onlyDdl, onlyDrizzle }).toEqual({ onlyDdl: [], onlyDrizzle: [] });
    expect(ddl.length).toBeGreaterThan(800);
    expect(ddl.filter((x) => x.startsWith('index ') && x.includes(' WHERE ')).length).toBe(14);
  }, 60_000);
});
