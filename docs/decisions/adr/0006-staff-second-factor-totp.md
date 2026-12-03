# ADR-0006: Другий фактор персоналу — власний TOTP step-up

- Статус: **accepted** (05.11.2026, власник: «усе, що під питанням, — як рекомендуєш»)
- Дата: 2026-11-05
- Рішення власника: D-04 = B (`docs/DECISIONS.md`); доповнює ADR-0004 п. 3

## Контекст
ТЗ v1.2 §3.2 і Arch v1.4 §11.1: викладач/адмін — MFA/passkey до доступу до чутливих операцій.
Clerk Hobby не має MFA (Pro — $25/міс, суперечить D-01). Cloudflare Zero Trust навіть на Free вимагає платіжні дані
(ADR-0004, «Перегляд 05.11»). У baseline DDL (Arch App E) таблиці для другого фактора немає; схема змінюється лише через ADR (App E.3).

## Рішення
1. **TOTP за RFC 6238:** HMAC-SHA1, крок 30 с, 6 цифр, вікно ±1 крок. Обчислення — WebCrypto у Worker'і (< 1 мс CPU, ADR-0003).
   Сумісний з будь-яким застосунком-автентифікатором (Google Authenticator, Microsoft Authenticator, 1Password тощо).
2. **Нова таблиця** (додаток до App E; міграція + Drizzle + тест інваріантів):
   ```sql
   CREATE TABLE staff_mfa_factors (
     factor_id uuid PRIMARY KEY,
     user_id uuid NOT NULL REFERENCES user_profiles(user_id) ON DELETE RESTRICT,
     factor_type text NOT NULL CHECK (factor_type IN ('totp')),
     status text NOT NULL CHECK (status IN ('pending','active','revoked')),
     secret_ciphertext bytea, encryption_key_version text,
     last_used_step bigint, failed_attempts smallint NOT NULL DEFAULT 0, locked_until timestamptz,
     created_at timestamptz NOT NULL, activated_at timestamptz, revoked_at timestamptz,
     revoked_by uuid REFERENCES user_profiles(user_id) ON DELETE RESTRICT,
     state_version bigint NOT NULL DEFAULT 1,
     CHECK ((status IN ('pending','active') AND secret_ciphertext IS NOT NULL AND encryption_key_version IS NOT NULL)
         OR (status = 'revoked' AND secret_ciphertext IS NULL))
   );
   CREATE UNIQUE INDEX uq_staff_active_mfa ON staff_mfa_factors(user_id, factor_type) WHERE status IN ('pending','active');
   ```
   Секрет зберігається лише зашифрованим (AES-GCM, ключ — секрет Worker'а `MFA_ENCRYPTION_KEY`, з версією для ротації),
   як `class_join_credentials.token_ciphertext` у App E. Після відкликання шифротекст стирається.
3. **Захист від повтору й перебору:** код приймається, лише якщо його крок > `last_used_step` (один код — один раз);
   після 5 невдалих спроб — блокування на 15 хв (`locked_until`). Перевірка й оновлення — один атомарний оператор (ADR-0003).
4. **Step-up прив'язаний до сесії:** після успішного коду сервер видає короткоживучий підписаний (HMAC, секрет Worker'а)
   доказ `{user_id, sid, factor_id, exp ≤ 12 год}`. Staff UI/API приймає запит, лише якщо `sid` доказу збігається
   з `sid` поточної сесії Clerk. Вихід або нова сесія — доказ недійсний. Ролі й статуси, як і раніше, читаються з БД на кожен
   запит, тож відкликання ролі діє одразу (v1.6 identity vector 4–5).
5. **Прив'язка:** персонал (зокрема teacher у стані Pending) створює фактор після входу: сервер генерує 160-бітний секрет,
   показує `otpauth://`-URI / QR один раз, фактор стає `active` лише після першого правильного коду.
6. **Відновлення:** втрачений пристрій — `super_admin` відкликає фактор з audit reason (four-eyes, ТЗ §6.7); якщо активного
   `super_admin` немає — лише break-glass процедура Arch v1.4 §11.3 (поза HTTP API).
7. **Passkeys (WebAuthn)** — пізніше, тим самим `factor_type` і тим самим доказом step-up.

## Наслідки
- Безкоштовно, без картки, без зовнішнього сервісу.
- Новий секрет Worker'а `MFA_ENCRYPTION_KEY` і `MFA_ASSERTION_KEY` (лише Cloudflare secrets, ніколи не git/`VITE_*`/логи).
- Fail closed: без ключів або при збої БД staff-маршрути відповідають 503, а не пропускають без фактора.
- Реалізація — у фазі 5 разом із першими staff-маршрутами; до того staff UI/API не відкривається (лише синтетичні акаунти).

## Відкинуті альтернативи
- Cloudflare Access Free — вимагає платіжні дані (виняток із D-01).
- Clerk Pro ($25/міс) — суперечить D-01.
- SMS / email OTP — вартість і слабший захист; email персоналу не обов'язковий за ТЗ.

## Міграція / шлях відкату
Таблиця додається окремою міграцією; відкат — `status='revoked'` для всіх факторів і вимкнення staff-маршрутів.
Перехід на платний провайдер MFA пізніше не змінює контракти API, лише перевірку доказу step-up у `packages/auth`.
