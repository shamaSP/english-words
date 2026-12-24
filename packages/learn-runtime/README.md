# learn-runtime

Спільний runtime для 5 LEARN-ігор: preflight контенту, PCG32 deterministic RNG, pause-aware game clock,
input ownership, interaction_token, analytics envelope. Самі ігри — окремими модулями поверх нього.

- Джерела: LEARN Games Shared Runtime & Content Contract v1.0 + GAME-01…05 FINAL specs.
- Гра надсилає факти взаємодії, ніколи не mastery. LEARN ≠ TEST.
- HTML-прототипи — еталон поведінки, їхній код не копіюється в production.
## Що вже є

- `src/prng/pcg32.ts` — `Pcg32`: `pcg32-xsh-rr-64-32-v1` (set-sequence, `pcg32_srandom_r`), `nextUint32`, `u01`, `uniform`, `boundedUint32` (rejection sampling за `pcg32_boundedrand_r`).
- `src/prng/sha256.ts` — синхронний SHA-256 (Web Crypto асинхронний, а симуляція чиста).
- `src/prng/seed.ts` — формат `<game_code>:v1:<rng_seed_hex>:<domain_label>` (ADR-0009 §7, ERRATA E-13), перелік доменів п'яти ігор, `createDomainRng`.
- `fixtures/prng/pcg32_kat_v1.json` — known-answer вектори (Shared §7.2). Генерує незалежний `generate_kat.py`; сирі та bounded-вектори звірені з еталонним C (`pcg_basic`), перші значення збігаються з офіційним демо pcg32 (`42, 54` → `a15c02b7 7b47f409 …`).

Припущення, яке закріплює `prng_algorithm_version`: специфікації вимагають «unbiased rejection sampling», але не називають точний алгоритм; взято еталонний `pcg32_boundedrand_r`. Зміна = нова версія алгоритму.

- `src/clock/active-clock.ts` — `ActiveGameClock` (Shared §8, §16; Catch §4.1): активний час лише без жодної причини зупинки (`manual_pause`, `hidden`, `background`, `interruption`, `game_state`); кадр rAF → кроки симуляції ≤ 16,67 мс, сира дельта ≤ 50 мс; після паузи час не наздоганяється. `ActiveTimers` — таймери переходів на активному часі, залишок зберігається через паузу, детермінований порядок спрацювання.

- `src/input/ownership.ts` — `InputOwnership` (Shared §9; Catch §5): керує остання gameplay-modality (`keyboard` / `pointer` / `touch`); UI-контроли ownership не змінюють; синтетичні mouse events під час touch-drag ігноруються; `ownerChanged` сигналізує грі скинути стан попередньої modality.
- `src/attempt/attempt-scope.ts` — `AttemptScope` (GAME-04 §9, GAME-05 §11, Shared §6): колбеки, привʼязані до attempt, не спрацьовують після старту нового.

- `src/content/preflight.ts` — спільний preflight пакета (Shared §2–§3): кількість, унікальність `learning_item_id`/`sense_id`, EN/UA display-форми, `CONTENT_AMBIGUOUS`, обов'язкові asset; модель помилок: загальний код `LEARN_GAME_INPUT_NOT_READY` або код гри (`CATCH_INPUT_NOT_READY`); у `reason_codes` — лише коди Shared §3.3, структурні порушення позначені назвою перевірки (Catch §2.2); правила дистракторів (§4; синоніми — з `accepted_answers`, ТЗ §6.5); contain-scale і `VIEWPORT_NOT_ELIGIBLE` (§10). Нормалізація — профіль `typed-v1`, той самий, що в `@ew/content-tools` (перевіряє тест).

## Ігри

- `src/games/catch/round-plan.ts` — GAME-01 Catch, план 10 раундів (Catch §3, §3.1, §14): канонічне сортування → Fisher–Yates на потоці `round_order` → повтор, поки порядок не задовольнить обмеження (item не сусідить сам із собою, ≤ 2 раунди одного напрямку поспіль). Версія `catch-round-order-v1`: специфікація не називає алгоритм перемішування, rejection дає рівномірний розподіл серед допустимих порядків. Еталони звірені з незалежним `fixtures/catch/round_plan_ref.py`.

- `src/games/catch/spawn-scheduler.ts` — GAME-01 Catch, fair spawn scheduler `spawn_scheduler_version = 1` (Catch §4.1–4.4, §6–§6.5, §13): що падає (бомба / correct / wrong, примусовий correct після 3 wrong, guard і cooldown бомби), дистрактор, піктограма чи текст (§6.2–6.3), X і швидкість із перевіркою верхньої зони та arrival gap 300 мс, відкладення на 120 мс. Специфікація не дає псевдокоду; порядок draw і семантика відкладення визначені в шапці модуля — зміна будь-якого пункту = нова версія. Ширину тексту вимірює клієнт (`MeasureFallingText`).

- `src/games/catch/round-engine.ts` — GAME-01 Catch, рушій раунду ACTIVE_PLAY (Catch §4.1–4.2, §5, §7, §9): платформа (keyboard 290 LU/s, pointer/touch — слідування за X, clamp 0…278), колізія за centerX у момент перетину catch-line з інтерполяцією позиції платформи в кроці, стабільний порядок подій, прогрес (40 %, +10 / −10, бомба × 0.10, clamp, ROUND_SUCCESS / GAME_OVER), події `object_caught` / `object_missed`.

- `src/games/catch/attempt.ts` — GAME-01 Catch, перебіг спроби (Catch §2.4, §5.1–5.2, §8.1, §9, §11.1, §12, §15): ROUND_INTRO 1200 мс → ACTIVE_PLAY → reinforcement 1700 мс → transition 300 мс × 10 → RECALL_SELECTION; GAME_OVER при 0 %; PAUSED (кнопка й auto-pause на hidden, відновлення лише явною дією) і VIEWPORT_BLOCKED з `suspended_from_state`; ABANDONED з `failure_reason`; події `catch_attempt_started`, `round_started`, `round_completed`, `catch_attempt_failed` / `_abandoned`; `catchAccuracy`.

- `src/games/catch/recall.ts` + `attempt.ts` — GAME-01 Catch, перевірка пам'яті й результат (Catch §10–§11, §15): 12 англійських тегів (5 target + 7 дистракторів поза сесією, однозначні й не синоніми target), рівно 5 виборів, «Готово» → feedback correct / wrong / missed без тайм-ауту → «Продовжити» → RESULT_SUCCESS (≥ 4/5, `next_game_unlocked`) або RESULT_RETRY; події `recall_submitted`, `catch_attempt_completed` / `_failed (recall_below_threshold)`; дані фінального екрана `result`. Порядок тегів — з CSPRNG застосунку для кожного показу (окремого PRNG-домену для recall контракт не має).

- `src/games/pop-rush/target-plan.ts` — GAME-02 Pop Rush, план 10 target-сесій (Pop Rush §3, §16): кожен із 5 item раз UA→EN і раз EN→UA, той самий item не в сусідніх сесіях (обмеження на напрямок поспіль у Pop Rush немає). `pop-rush-target-order-v1`: канонічне сортування → Fisher–Yates на `pop_rush:v1:<seed>:target_order` → rejection.

- `src/games/pop-rush/wave-scheduler.ts` — GAME-02 Pop Rush, wave scheduler `scheduler_version = 2` (Pop Rush §6–§10, §14): wave кожні 680 мс, перша — correct, ≤ 2 wrong base waves поспіль, extra wrong, modality 80/20, BASE → EXPANDED pool після 10 s, recency 1 / 4, той самий wrong-вираз не стоїть на полі двічі (E-39), no-overlap placement у зоні з gap 14 LU (40 спроб, потім defer 120 мс), lifetime 1,8–2,6 s. Порядок draw — у шапці модуля. Тлумачення агента: extra wrong p = 0.30, зона спавну x 12…378, y 168…608 LU.

- `src/games/pop-rush/target-engine.ts` — GAME-02 Pop Rush, рушій target-сесії (Pop Rush §5, §5.1, §8, §11): 20,0 s, correct +1 s із cap 20, wrong 0; tap із timestamp ≤ deadline обробляється до expiry; EXPANDED рівно один раз на 10 s активного часу; TARGET_END очищує об'єкти; події `object_spawned` / `_tapped` / `_expired`, `distractor_pool_expanded`, `target_session_completed`; відображення `ceil(remaining × 10) / 10`.

- `src/games/pop-rush/attempt.ts` — GAME-02 Pop Rush, перебіг спроби (Pop Rush §4, §4.1, §12, §12.1, §13): TARGET_PREVIEW 1000 мс → ACTIVE_TARGET × 10 → RECALL_SELECT → RECALL_CHECKED → RESULT_SUCCESS / RESULT_FAILED (`recall_failed`, `circle_incomplete` при навмисному виході до 10/10) або ABANDONED (технічне переривання); PAUSED / VIEWPORT_BLOCKED нічого не скидають; BASE = інші item блоку + зовнішні дистрактори; recall — спільні правила з Catch; `pop_accuracy`.

- `src/evidence/game-evidence.ts` — `game-evidence-v1` (ADR-0009 §1–§2): `CatchEvidenceCollector` (fact на ROUND_SUCCESS) і `PopRushEvidenceCollector` (fact на TARGET_END із ≥ 1 правильним tap). Факт містить `led` (`ua` / `en`), `representation` (`text` + `pictogram`, якщо правильна піктограма), активний час вікна і `visible_throughout`. Поля конверта (`interaction_token`, `learn_game_session_id`, `content_version`, `assets_loaded`) додає застосунок — `completeGameExposureFact`. Qualified exposure вирішує сервер (ТЗ §8.5). Тест на повних симуляціях підтверджує припущення (a) D-18: у кожній грі на слово рівно 1 UA-led і 1 EN-led.

- `src/games/lane-runner/` — GAME-03 Lane Runner (Spec v1.0): `typo.ts` — `typo-ruleset-v1` (1–2 внутрішні заміни візуально схожих літер, перша й остання незмінні, semantic safety через лексикон оркестратора); `attempt.ts` — eligibility (§2.2, pool ≥ 5 за ADR-0009 §5), вибір цілі за tier (§5) без повтору EN-форми, gate snapshot, speed ramp 77 → 92,4 LU/s, точний crossing на Y 454 з інтерполяцією runner (520 LU/s), 8 m/s, 3 помилки → GAME_OVER_PENDING 900 мс → GAME_OVER із final distance у crossing третьої помилки, review помилок ×N, outcome за ADR-0009 §4. Факти — `LaneRunnerEvidenceCollector` (`led = ua`).

- `src/games/platform-jump/attempt.ts` — GAME-04 Platform Jump (Spec v1.0): маршрут `pj-route-v1` (reference segment §5.1, повтор угору +1136 LU), фізика §6 (інерція, air control, drag як степінь від 60 Гц), landing sweep лише на спуску з найвищою поверхнею, камера monotonic-up `1 − exp(−4.2·dt)`, safe → answer, collapse + DEAD_FALL, GAME OVER за порогом екрана, `walked_off` / `missed_support` / `wrong_answer`, outcome за ADR-0009 §4. Факти — `PlatformJumpEvidenceCollector` (`led = ua`).

- `src/games/word-wheels/attempt.ts` — GAME-05 Word Wheels (Spec v1.0): розкладки лише з `fixtures/word-wheels/layout_catalog_v1.json` (24 бази + H/V дзеркалення), порядок scheduler §12 на доменах `layout` / `mirror` / `pairs` / `language_side` / `initial_rotations`, legal rotations з фактичних контактів, старт ≥ 12° від кожного snap (0 aligned), snap / клавіатурний крок, оцінка контакту ±7°, SOLVED лише коли всі контакти правильні, без проміжного фідбеку; `placeWheelWords` — слова всередині кола (inset 7 LU, gap 5 LU). Факти — `WordWheelsEvidenceCollector` (SOLVED → fact на кожну пару, `led = pair`).

## Чого ще немає

`interaction_token` (видає сервер), analytics envelope, надсилання фактів на `recordExposure`. Pop Rush: демо-сторінка. Підключення до `visibilitychange` / rAF — у `apps/student-web`.

- Статус: **спільне ядро і Catch готові; усі п'ять ігор мають runtime і демо-сторінки**.

## Фікстури та перевірки
- `fixtures/word-wheels/layout_catalog_v1.json` — каталог із 24 розкладок GAME-05, дослівний витяг із прототипу v14.
  Перевіряється `pnpm verify:games` (SHA прототипу, відповідність фікстури, обмеження Spec §4/§16).
- Контракт доказів exposure, outcome Lane Runner/Platform Jump, вхідні пакети й домени RNG — `docs/decisions/adr/0009-learn-games-evidence-contract.md` (accepted, D-17; зріз — D-18).
