# contracts

Версіоновані wire-контракти: OpenAPI 3.1, JSON Schema 2020-12, Zod, error model, event envelope.

- Джерела: **Architecture v1.4 Appendix F — каталог операцій `/api/v1`, спільні схеми, базовий каталог помилок**; App G — реєстр подій;
  Arch §10; ТЗ v1.2 §20.3 (enums), §20.6 (event envelope), §20.17 (API), §20.18 (error model), §20.23 (OpenAPI governance).
- Типи для клієнта і сервера генеруються звідси, а не пишуться окремо з прози.
- Статус:
  - `src/operations.ts` — усі 52 операції Arch F.1 дослівно; тест звіряє з джерелом рядок у рядок.
  - `src/errors.ts` — помилки ТЗ §20.18 ∪ Arch F.3 (розбіжності — N-13).
  - `src/common.ts` — Zod: enums ТЗ §20.3, ErrorResponse, MutationMeta, ExpectedVersion, Page.
  - `docs/api/openapi.json` — згенерований OpenAPI 3.1 (`pnpm --filter @ew/contracts openapi`), валідний; CI ламається, якщо файл застарів.
  - Тіла запитів і відповідей, яких F.2 не описує, мають позначку `x-schema-status: pending`: їх додаємо разом з відповідними фічами, без вигадування.
