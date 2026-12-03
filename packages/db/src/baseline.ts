import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

/**
 * Baseline DDL — нормативний контракт Architecture v1.4 Appendix E.2 (64 таблиці).
 * Байт-у-байт копія `docs/sources/originals/architecture/…` з приватного репозиторію специфікацій
 * (ADR-0017): збіг SHA-256 перевіряє `pnpm verify:sources` у штабі. Файл — read-only; будь-яка зміна схеми —
 * через ADR/errata (Arch v1.4 E.3).
 */
export const BASELINE_DDL_PATH = fileURLToPath(
  new URL('../baseline/Architecture_v1.4_AppendixE_baseline_DDL.sql', import.meta.url),
);

export function readBaselineDdl(): string {
  return readFileSync(BASELINE_DDL_PATH, 'utf8');
}

/** In-memory PostgreSQL (PGlite) зі застосованою baseline-схемою — для тестів контрактів. */
export async function createBaselineDb(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(readBaselineDdl());
  return db;
}
