# ADR-0007: `POST /api/v1/me` — створення продуктового профілю після реєстрації

- Статус: **accepted** (05.11.2026, власник: «усе, що під питанням, — як рекомендуєш»)
- Дата: 2026-11-05
- Рішення власника: D-14 = A (`docs/DECISIONS.md`); закриває CONFLICTS N-16; ERRATA E-09 до Arch v1.4 F.1

## Контекст
Arch v1.4 F.1 має лише `GET /api/v1/me` і `PATCH /api/v1/me` (останній вимагає `expected_state_version` наявного профілю).
Arch §11.2: вебхук провайдера — звірка, «не єдиний спосіб створення product profile». ТЗ §3.1–3.2: учень вказує рік
народження, викладач сам обирає роль і отримує статус Pending. Цих даних у Clerk немає.

## Рішення
1. Нова операція `POST /api/v1/me` (`createProfile`, `auth: session`, `Idempotency-Key`, `201/200 UserProfile`).
   Каталог джерела лишається дослівним; операція — у `ERRATA_OPERATIONS` (`packages/contracts`).
2. Тіло (`CreateProfileRequest`): `role` (`student` | `teacher`), `birth_year` (обов'язковий для учня, не з майбутнього),
   `profile_timezone` (IANA), необов'язковий `display_name`. `admin` самостійно не реєструється (ТЗ §2).
3. **Username — лише з провайдера** (Clerk Backend API за subject сесії), за політикою Arch §11.1 (`^[a-z0-9_]+$`);
   клієнт його не передає. Потрібен секрет Worker'а `CLERK_SECRET_KEY`.
4. Викладач → `teacher_status = 'pending'` + `teacher_applications` (pending, `teacher-application-v1`) в одному операторі.
5. Ідемпотентність: той самий ключ і payload → та сама відповідь; інший payload → `IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD`.
   Профіль на subject один (UNIQUE `auth_subject`): повторна реєстрація з новим ключем повертає наявний профіль `200`.
6. Один атомарний SQL-оператор (ADR-0003): профіль → заявка → idempotency-запис.

## Наслідки
- Клієнт після входу в Clerk робить `GET /me`; `404` → показує форму (рік народження / роль) → `POST /me`.
- Username, зайнятий іншим продуктовим профілем, → `400 VALIDATION_ERROR` (`username_taken`), без мовчазної підміни.
- LEGAL (D-09): до юридичного висновку — лише синтетичні акаунти й дорослі тестувальники; згода батьків (`consent_limited`) — окремо.

## Відкинуті альтернативи
- Вебхук `user.created` як єдиний шлях — суперечить Arch §11.2; рік народження довелося б тримати в метаданих Clerk.
- Перший `PATCH /api/v1/me` — суперечить контракту `expected_state_version`.

## Міграція / шлях відкату
Схема не змінюється. Відкат — прибрати маршрут і рядок з `ERRATA_OPERATIONS`.
