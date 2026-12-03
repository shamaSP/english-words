# api-worker

Hono REST `/api/v1/*` на Cloudflare Worker + `scheduled()` для bounded outbox dispatcher.

- Джерела: Architecture v1.4 §10–14 (API, auth, дані, медіа, outbox) + дельта v1.5 §2–4 і v1.6 §1–4 (runtime).
- Невідомий `/api/v1/*` → JSON 404, ніколи не SPA HTML.
- Доменна логіка тут не живе — лише транспорт, auth guard, валідація і виклик `packages/application`.
- Статус: **каркас**.
  - Один Worker віддає SPA зі Static Assets і `/api/*`; `run_worker_first` лише для `/api/*` (`wrangler.jsonc`).
  - Помилки у форматі ТЗ §20.18 з `@ew/contracts/errors`; невизначений збій → 503 `DEPENDENCY_UNAVAILABLE` (retryable).
  - `pnpm smoke` — перевірка в справжньому workerd; `pnpm deploy:dry` — бандл без доступу до Cloudflare (~16 KiB gzip).
  - Деплой: GitHub Actions → **Deploy** (вручну, environment `production`, секрети `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`).
  - Далі: Spike A (Neon у Worker) — потрібна база Postgres.
