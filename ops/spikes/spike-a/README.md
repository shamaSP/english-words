# Spike A — Worker + Neon ACID

Мета (Arch v1.6 MIGRATION_GATES «Spike A», v1.5 DB-01/DB-02): довести, що формальна відповідь — одна справжня
транзакція PostgreSQL з Cloudflare Worker через Neon serverless driver (WebSocket Pool), з row locks,
optimistic `state_version`, постійним `question_token` і outbox у тій самій транзакції.

| Сценарій | Що доводить |
|---|---|
| `atomic_practice_commit` | AnswerEvent + StudentWordState + MemoryState + PracticeReview + domain event + outbox — атомарно (TV-01) |
| `rollback_on_failure` | збій після проміжних записів → нічого не збережено |
| `optimistic_conflict` | застарілий `expected_state_version` → конфлікт без мутацій (TV-09) |
| `token_replay_after_retention` | повтор token через 8 днів → duplicate, подія одна (TV-19, V16-05) |
| `concurrent_same_token` | дві одночасні доставки одного token → один commit (TV-26) |
| `concurrent_double_submit` | дві вкладки, різні token → один commit |
| `outbox_skip_locked_claim` | два воркери отримують різні задачі (`FOR UPDATE SKIP LOCKED`) |

- `pnpm test` — ті самі сценарії на PGlite (CI, одне з'єднання: логіка й SQL).
- `pnpm run:neon` — справжній workerd + Neon, гілка `spike-a` (workflow **Spike A**, environment `spike`).
- Лише синтетичні дані. Worker не деплоїться (`workers_dev: false`, без маршрутів).
- `scripts/run-edge.mjs` + workflow **Spike A edge** — справжній Cloudflare: тимчасовий деплой (`wrangler.edge.jsonc`, placement `aws:eu-central-1`), 20 окремих відповідей, CPU з `wrangler tail`, потім `wrangler delete`.
- Результати запусків — артефакт `spike-a-report` у workflow **Spike A**; висновок — `docs/acceptance/`.
