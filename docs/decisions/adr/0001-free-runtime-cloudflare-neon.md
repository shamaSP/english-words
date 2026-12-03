# ADR-0001: Безкоштовний runtime — Cloudflare Workers + Neon (варіант B)

- Статус: accepted
- Дата: 2026-11-04
- Рішення власника: D-01

## Контекст
Architecture v1.4 (Next.js + Vercel + Clerk Pro + Upstash + Sentry) для публічної бети закладає платні тарифи (App L).
Дельта v1.5→v1.6 описує той самий продукт без картки й платних сервісів. Схема БД (App E), API (App F), події (App G),
інваріанти, FSRS та idempotency однакові для обох варіантів.

## Рішення
Для розробки та закритого тестування:
- фронтенд — React + TypeScript strict + Vite (SPA, PWA, mobile-first);
- API — Hono на Cloudflare Workers, `/api/v1`, Static Assets для фронтенду, невідомий `/api/*` → JSON 404;
- БД — Neon Free (PostgreSQL) + Drizzle за baseline DDL з Arch v1.4 App E;
- без Redis, Vercel Blob, Sentry; rate limit — Turnstile + ліміти в БД; медіа — незмінні static assets з маніфестом;
- контракти — з Architecture v1.4 і ТЗ v1.2 без змін; runtime-норми — з v1.5/v1.6 (`docs/sources/architecture_delta_v1.6`).

## Наслідки
- Обов'язкові спайки: A (ACID-транзакції Neon у workerd, ≤ 10 мс CPU), B (auth учня без email + другий фактор персоналу), C (static assets між релізами).
- Ліміти Free (100 тис. запитів/день, 10 мс CPU, Neon 1 ГБ / 100 CU-год) — модель, не гарантія; публічний запуск — окремим рішенням.
- Бекап залежить від пристрою власника; RPO/RTO з v1.4 не заявляються до доведення.

## Відкинуті альтернативи
- Варіант A (v1.4 як є): щонайменше ~$40/міс + використання ще до появи користувачів.
- Next.js на будь-якому хостингу: для SPA без SSR не потрібен (обґрунтовано у v1.5).

## Міграція / шлях відкату
Провал спайка A або B, або потреба в PITR/MFA/SLA для публічної бети → новий ADR про перехід відповідного компонента на платний сервіс.
Домен (`packages/domain`, `packages/application`) не залежить від runtime (Arch v1.4 §5–8), тому відкат зачіпає лише адаптери й деплой.
