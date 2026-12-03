# auth

Auth adapter (кандидат — Clerk Hobby), staff step-up (другий фактор), перевірка сесій/прав.

- Джерела: ТЗ v1.2 §3; Architecture v1.4 §11, §23; v1.5 SERVICE_ACCESS_MATRIX; v1.6 §6, SECURITY_AND_OPERATIONS.
- Учень: username + пароль без обов'язкового email; рік народження. Без «фейкових» email.
- Роль/прогрес ніколи не беруться з metadata провайдера.
- Статус: `verifySessionToken` (RS256, WebCrypto) і recovery-коди (ТЗ §3.1) — Spike B PASS на Cloudflare + Clerk Hobby (ADR-0004).
  Другий фактор персоналу — ще ні.
