# Spike B — вхід без email і відновлення кодом (ADR-0004)

Перевіряє на справжньому Cloudflare + Clerk Hobby (dev-інстанс) + Neon (гілка `spike-a`), лише синтетичні акаунти:

| Перевірка | v1.6 identity vector |
|---|---|
| реєстрація лише з username, без email | 1 |
| справжні сесійні JWT Clerk перевіряються у Worker'і; CPU < 10 мс | 2, 6 |
| підроблений JWT відхиляється | 6 |
| відновлення одноразовим recovery-кодом → новий пароль, старий не діє | 3 |
| повтор коду відхиляється; неіснуючий користувач і невірний код — однакова відповідь | 3, 7 |

Запуск: workflow **Spike B** (environment `spike`: `CLERK_SECRET_KEY`, `SPIKE_DATABASE_URL`, Cloudflare). Тестовий акаунт Clerk і
тимчасовий Worker завжди видаляються. Другий фактор персоналу (vector 4–5) — окремий крок (Cloudflare Access).
