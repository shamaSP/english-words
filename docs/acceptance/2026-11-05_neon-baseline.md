# Докази: baseline-схема на Neon (05.11.2026)

Статус: **PASS**.

| Що | Доказ | Результат |
|---|---|---|
| Проєкт Neon | організація `english-words` (Free, без картки), проєкт `english-words-dev` (`odd-moon-19180078`), eu-central-1 | створено |
| Міграція | GitHub Actions **DB migrate**, run 41939474259 (environment `production`, лише з `main`) | success |
| Таблиці | `information_schema.tables` (public, BASE TABLE) | **64** |
| Часткові унікальні індекси | `pg_indexes … WHERE` | **14** |
| Обмеження | `pg_constraint` у public: Neon **666** = PGlite з дослівним DDL **666** | збіг |
| Журнал міграцій | `drizzle.__drizzle_migrations` | 1 запис (`0000_baseline`) |
| Версія | `version()` | PostgreSQL 18.6 |

Запит виконано через конектор Neon (лише читання). Рядок підключення зберігається тільки в секреті GitHub environment `production`.

Не доведено тут: транзакції з Worker'а (Spike A), CPU-ліміт 10 мс на справжньому Cloudflare.
