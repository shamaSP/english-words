# Захищені області (Design System v1.3 §5A.4)

Візуальна міграція не змінює ці шляхи без окремої задачі й погодження:

| Шлях | Що захищає |
|---|---|
| `packages/domain/**` | стани слів, TEST/RETEST, FSRS-6, Stage unlock, Session Scheduler, Vocabulary Queue, literacy placement |
| `packages/application/**` | команди (idempotency, атомарні оператори), правила доступу |
| `packages/db/**`, `drizzle/**` | схема (Arch App E), міграції, SQL-команди |
| `packages/contracts/**`, `docs/api/openapi.json` | API `/api/v1`, коди помилок, події |
| `packages/auth/**` | перевірка сесії, recovery-коди |
| `apps/api-worker/src/**` | маршрутизація (ADR-0005), сесія, fail-closed |
| `packages/content-tools/**`, `content/sources/**` | джерела контенту, аудит ассетів |
| `docs/sources/**` | нормативні джерела (лише читання) |

UI-код живе в `packages/design-system` і `apps/student-web`.
