# ADR-0014: Класи Stage 1 — вступ за посиланням, кабінет викладача, окрема база слів класу

- Статус: запропоновано (зливає агент за дорученням власника 26.11: «Дозволяю push і деплой»)
- Дата: 26.11.2026
- Зона: «Класи / викладач» (новий чат «Клас Дизайнери Д-21»)
- Джерела: ТЗ v1.2 §2–5, §7.6, §12–14; Arch v1.4 F.1 (listContexts, joinClass, rotateJoinCredential,
  getTeacherClassAnalytics), §15 «Class join credential», App E `classes`, `class_join_credentials`,
  `class_memberships`, `class_category_selections`, App G (MEMBERSHIP_CHANGED, CONTEXT_CREATED, LITERACY_MODE_SET,
  JOIN_CREDENTIAL_ROTATED, CLASS_CREATED, TEACHER_APPLICATION_DECIDED); ADR-0003, ADR-0007, D-22
- Рішення власника: 26.11.2026 13:47 — «потрібно створити клас "Дизайнери Д-21" та викладача Шама Сергій. відібрати
  слова тільки ті що належать до професійного напрямку і створити для них окрему базу, зробити 2 посилання 1 для учнів
  де вони не вибирають учень ви вчитель 2 для вчителя». Вибір у чаті: push і деплой дозволено; «наявні + нові
  терміни»; «так, це я — активувати одразу» (викладач = власник); «усі повнолітні (18+)».

## Контекст

Класи, вступ і викладач — фаза 5 ROADMAP; у коді були лише таблиці App E. Штатних екранів адміністратора (підтвердження
викладача, створення класу) немає. Потрібен перший реальний клас із власною базою слів і двома посиланнями.

## Рішення

1. **Посилання учня — `/join/<токен>`.** Токен — поточний active `class_join_credentials` (ТЗ §4.2): 128 біт
   base64url; у БД лише `token_hash` (SHA-256), `token_fingerprint` і `token_ciphertext` (AES-256-GCM,
   `iv ‖ ct ‖ tag`, ключ `JOIN_CREDENTIAL_KEY_V1` — секрет Worker'а, Arch §15). Сторінка не пропонує вибору ролі:
   реєстрація → профіль учня (лише рік народження) → `POST /api/v1/class-joins` → класний контекст. Токен живе в
   sessionStorage до успішного вступу й прибирається з адреси; учень не має шляху прочитати його згодом (ТЗ §4.2).
2. **`POST /api/v1/class-joins` (joinClass, student, Idempotency-Key)** — автоматичний вступ (ТЗ §4.3) одним
   оператором (ADR-0003): Membership → Active (новий або відновлений з left/archived), класний LearningContext,
   події App G, `last_active_context_id` → класний контекст. Відповідь `JoinOutcome {outcome, class, context}`.
   Відмови: невідомий/відкликаний токен → `JOIN_CREDENTIAL_REVOKED` (не розкриває, чи був клас); archived /
   `enrollment_open = false` → `STATE_TRANSITION_NOT_ALLOWED`; активний інший клас → `DUPLICATE_ACTIVE_MEMBERSHIP`
   (перехід між класами з підтвердженням — N-41); `removed` → `FORBIDDEN`; режим `approval` — ще не реалізовано (N-41).
3. **Literacy класного контексту — `independent_reader`** (подія LITERACY_MODE_SET, `source: class_default`).
   ТЗ §7.6.1 описує capability check лише для Self Mode; перший клас — дорослі (D-40). Інші класи — N-41.
4. **`GET /api/v1/contexts` (listContexts)** — `ContextSummary[]` (`context`, `class {name, teacher_name}`,
   `last_active`). Клієнт відкриває last_active_context (ТЗ §5); архівований клас → Self.
5. **Посилання викладача — `/teacher`.** Без вибору ролі: профіль викладача з ім'ям (для вивіски класу, DS §9B) →
   Pending (ТЗ §3.2) → після підтвердження — кабінет: класи (`GET /api/v1/teacher/classes`, ERRATA E-20), посилання
   для учнів (повторний показ лише викладачу, ТЗ §4.2) з кнопками «Копіювати» і «Нове посилання»
   (`POST /api/v1/classes/{id}/join-credential/rotate`: старий credential → revoked з витертим ciphertext, новий
   active, JOIN_CREDENTIAL_ROTATED + audit), прогрес учнів лише класного контексту
   (`GET /api/v1/teacher/classes/{id}/analytics`, ТЗ §5: Self-прогрес викладач не бачить).
6. **Окрема база слів класу = категорія.** ТЗ §4.1 «активні тематичні категорії слів»: кандидати нових слів
   (Vocabulary Queue), пул вхідного контролю й «extra»-слова ігор у класному контексті беруться лише з
   `class_category_selections` класу (`contextWordFilterSql`). Self Mode і клас без категорій — без обмеження.
   Для «Дизайнери Д-21» — категорія `design`: 98 опублікованих слів основної бази (`content/classes/d21-designers.json`)
   + пакет нових термінів `batch-design-001` (56 слів; публікується після перегляду власником).
7. **Службове створення класу — workflow «Class setup»** (як D-22 для контенту): одна транзакція psql,
   ідемпотентна (UUID v5): підтвердження викладача (Pending → Active, TEACHER_APPLICATION_DECIDED,
   `reason_code = OPS_OWNER_APPROVED`), категорія і прив'язка опублікованих слів, клас + settings + категорії
   (CLASS_CREATED), перше посилання; audit_events з причиною на кожен крок. Ключ `JOIN_CREDENTIAL_KEY_V1`, якщо його
   немає, генерується в раннері, шифрує перше посилання і йде лише в секрет Worker'а.

## Наслідки

- Прив'язка нової категорії до вже опублікованих версій — без нової версії контенту (як медіа в N-33). Записано в N-41.
- Другий фактор викладача (ТЗ §2, D-13 B) ще не реалізовано — кабінет лише читає дані класу й ротує посилання (N-41).
- `LearningContext.class_id` і id класу в контрактах — будь-який UUID: службова процедура створює UUID v5.
- Нових таблиць і колонок немає; схема App E без змін.
