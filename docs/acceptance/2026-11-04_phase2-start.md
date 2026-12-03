# Докази: старт фази 2 (04.11.2026)

Статус: **PASS** для того, що покрито. Gate'и G-xx цим **не закриваються**. Це проміжні докази для критеріїв «DB» і «canonical TV» з Arch v1.4 §29 / ТЗ v1.2 §20.25.

| Що | Доказ | Результат |
|---|---|---|
| Тулчейн і CI | PR #1, GitHub Actions: verify:sources → format → lint → typecheck → test → build | PASS |
| Baseline DDL (Arch v1.4 App E) на справжньому PostgreSQL | `packages/db/test/baseline-ddl.test.ts` (PGlite = PostgreSQL 18.6), PR #2, CI run 41910831538 | PASS: 64 таблиці, 17 тестів |
| Інваріанти БД з Arch v1.4 §29 | ті самі тести: join credentials, recovery codes, effective consent, same-stage pin FK, active TestCycle, permanent tokens, state_version | PASS |
| Канонічні вектори ТЗ §20.20 у домені | `packages/domain/test/canonical-vectors.test.ts`, PR #3, CI run 41911434315 | PASS: TV-01…TV-07; 13 груп TV — todo |

## Чого ще немає
- Перевірки DDL на **Neon**: PGlite — це той самий PostgreSQL, але не той самий сервіс; Neon перевіряє спайк A.
- Drizzle-схеми з нульовим diff до DDL.
- FSRS (`ts-fsrs` 5.4.2) і TV-17.
- TV-10/TV-14: їх блокує C-01.

## Нові записи в CONFLICTS
- **N-09** закрито.
- **N-10**: у DDL немає CHECK для `item_type`/`sense_id`.
- **N-11**: розбіжність Part I/II щодо READY_FOR_RETEST.
