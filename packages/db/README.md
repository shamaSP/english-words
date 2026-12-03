# db

Drizzle-схема PostgreSQL (Neon), міграції, репозиторії, ACID-тести.

- Джерела: **Architecture v1.4 Appendix E — готовий baseline DDL на 64 таблиці** (`docs/sources/originals/architecture/Architecture_v1.4_AppendixE_baseline_DDL.sql`);
  Arch §12 (Data architecture), App K (бекап/PITR); ТЗ v1.2 §20.22 (persistence, constraints, ERD); Dictionary Data Spec v1.0 §5, §16.
- Перша задача: перевірити DDL на справжньому PostgreSQL (N-09), потім Drizzle-схема з нульовим diff.
- Ключ прогресу: `UNIQUE(context_id, learning_item_id)`; `sense_id` — lineage, nullable для composite (C-09).
- Перший код тут — Spike A (транзакція через Neon driver у workerd). Без нього міграції на edge немає.
- Статус:
  - DDL перевірено на PostgreSQL 18.6 (PGlite) — `test/baseline-ddl.test.ts` (N-09 закрито).
  - `src/schema.ts` (Drizzle) + `drizzle/0000_baseline.sql` — **нульовий diff** з DDL за каталогом (колонки, типи, defaults, PK/FK/UNIQUE/CHECK, 14 partial indexes) — `test/drizzle-parity.test.ts`.
  - `pnpm db:drift` у CI: зміна `schema.ts` без закоміченої міграції ламає збірку.
  - `src/sql.ts` — порт `SqlClient` + Neon HTTP (ADR-0003). `src/commands/practice-answer.ts` — читання стану і ОДИН атомарний запис (CTE + guard + idempotency).
  - Spike A пройдено (`docs/acceptance/2026-11-05_spike-a.md`).
- Команди: `pnpm --filter @ew/db db:generate` (нова міграція — лише з ADR), `pnpm db:drift`.
