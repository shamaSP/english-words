# ops

- `infra/` — шаблони wrangler-конфігурації (без секретів). Приклад: `docs/sources/architecture_delta_v1.6/examples/`.
- `backup/` — `restore-drill.sh`: dump production → відновлення в порожню ізольовану БД → звірка (workflow «Restore drill»).
  Зашифровані копії на стороні власника — після рішення власника. Runbook: `docs/ops/RECOVERY.md` (gate G-09).
- `privacy/` — `delete-account.sh`: видалення акаунта учня на запит (запускає власник). Порядок: `docs/ops/ACCOUNT_DELETION.md`.
- `reports/` — локальні QA-звіти без PII.

Секрети ніколи не комітяться. Перелік змінних — `docs/sources/architecture_delta_v1.6/examples/.env.example`.
