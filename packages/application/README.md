# application

Команди й запити: межі транзакцій, permissions (RBAC/ABAC), `expected_state_version`, idempotency,
outbox insert в тій самій транзакції.

- Джерела: Architecture v1.4 §6 (domain boundaries), §10, §12, §14; ТЗ v1.2 §20.7 (межі транзакцій), §20.15 (concurrency, idempotency), §20.16 (snapshots); ТЗ §13 (матриця прав).
- Статус:
  - `answerPractice` (Arch F.1 `POST /api/v1/practice-reviews/{id}/answers`): idempotency (7 днів, хеш запиту), власник контексту,
    активний непрострочений review, домен (перехід + FSRS), один атомарний запис через `@ew/db` (ADR-0003).
    Тести на PostgreSQL (PGlite): TV-01, TV-08, TV-09, TV-18, TV-19, TV-26, прострочений review, чужий контекст.
  - Правильність відповіді (`evaluated`) приходить від серверного валідатора за `question_token`; клієнт її не передає.
  - До API-маршруту не підключено: потрібна автентифікація (AUTH / Spike B).
