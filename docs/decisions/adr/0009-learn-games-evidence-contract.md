# ADR-0009: LEARN-ігри — контракт доказів exposure, умова завершення, вхідні пакети, ідентифікатори RNG

- Статус: **accepted** (05.11.2026). Рішення **D-17** ухвалено агентом за дорученням власника: «прийми рішення самостійно, я тобі довіряю». Тлумачення UA-led / EN-led закрито 10.11.2026 (§1, PR #43).
- Нумерація: у чаті ігор рішення мали номери D-16/D-17; після колізії з дизайном (`claude/REGISTRY.md`, 05.11) контракт = **D-17**, вертикальний зріз = **D-18**.
- Дата: 2026-11-05
- Рішення власника: D-17 (`docs/DECISIONS.md`); закриває CONFLICTS N-20…N-24; пов'язано з ERRATA E-11…E-13 (чинні); вибір вертикального зрізу — D-18 (розділ «Прийняття»)

## Контекст

ТЗ v1.2 §9.3: ігровий клієнт надсилає **факти взаємодії** (`interaction_token`, `game_id`/`game_version`, `item_id`,
`content_version`, representation/modality, timing/visibility, completion/motor_fail), а qualified exposure вирішує сервер
(§8.5, INV-006, INV-020, INV-022). «Document 3 може деталізувати, які telemetry поля доводять meaningful interaction».

Document 3 = Shared Contract v1.0 + GAME-01…05 FINAL (ERRATA E-08). Аудит 05.11.2026 показав, що вони цього не деталізують:

1. У специфікаціях ігор немає слів `interaction_token` та `exposure`; не визначено, яка подія гри дає qualified exposure,
   що таке «EN-led» / «UA-led» (ТЗ §8.5 вживає терміни без визначення) і яка модальність зарахується.
2. GAME-03 Lane Runner і GAME-04 Platform Jump закінчуються лише GAME OVER; Shared §6.1 вимагає outcome
   `completed` / `failed` / `abandoned`, а §5 — «game completed → наступний крок».
3. Вхідні пакети GAME-03 (відомі слова + рівно 10 нових сьогодні) та GAME-04 (склад не заданий) не мають правила на випадок,
   коли відомих слів немає або нових менше 10.
4. Жодна гра не використовує audio як навчальну модальність, а ТЗ §8.5 вимагає ≥1 AUDIO-контакт (якщо в item є audio) і ≥1 IMAGE/context.
5. Catch v1.5 §15 (написана до Shared Contract) називає поля конверта подій інакше, ніж Shared §13.
6. Shared §7 вимагає domain-похідні seed'и, але формат рядка домену задано лише в Catch §3.1.

Арифметика: за пропозицією нижче одне слово дає 1 контакт у картці + по 1 UA-led і 1 EN-led у Catch + по 1 UA-led і 1 EN-led
у Pop Rush = **5 qualified exposures у двох іграх**. Порогу ТЗ (≥6) двома іграми за один прохід не досягти.

## Рішення (прийнято)

### 1. Game exposure fact

Клієнт надсилає не «exposure», а **факт** (ТЗ §9.3, INV-006). Поля:

| Поле | Зміст |
|---|---|
| `interaction_token` | одноразовий, видається сервером при старті раунду/сесії; UNIQUE (INV-020) |
| `game_id`, `game_spec_version`, `shared_contract_version` | як у Shared §13 |
| `learn_game_session_id`, `attempt_id` | як у Shared §6 |
| `learning_item_id`, `sense_id`, `content_version` | ідентичність одиниці (Shared §2) |
| `led` | `ua` \| `en` \| `pair` — див. нижче |
| `representation` | множина з `text` \| `pictogram` \| `audio` |
| `active_game_time_ms`, `visible_throughout`, `assets_loaded` | докази змістовного вікна взаємодії (ТЗ §8.5) |
| `completion` | `completed` \| `motor_fail` (моторна поразка не є словниковою помилкою) |

Сервер застосовує правила ТЗ §8.5 сам: stimulus повністю завантажений, вкладка visible, між двома exposure того самого item —
≥2 інших item або ≥20 с, картка дає не більше 1 exposure. Клієнт `exposure_count` не надсилає.

**Тлумачення (ТЗ його не визначає; ухвалено 10.11.2026 агентом за дорученням власника «прийми рішення самостійно»):** `ua` («UA-led») — стимул, що веде взаємодію, є українським словом, а ціль — англійська форма;
`en` («EN-led») — навпаки. `pair` — двосторонній збіг без напрямку.
Підстава: ігри називають напрямок за мовою стимулу — Pop Rush §3: UA→EN = target українською, відповідь англійською;
Catch §2–§13 і канали TEST `UA_TO_EN` / `EN_TO_UA` (ТЗ §9.7) — той самий порядок. Отже UA-led ≡ UA→EN, EN-led ≡ EN→UA.

### 2. Які події дають fact (конфігурація `game-evidence-v1`)

| Гра | Подія-доказ | `led` | `representation` | Не зараховується |
|---|---|---|---|---|
| GAME-01 Catch | раунд дійшов до ROUND_SUCCESS (показано закріплення) | за напрямком раунду: UA→EN = `ua`, EN→UA = `en` | `text`; додатково `pictogram`, якщо в раунді зловлено правильну піктограму | раунд, що закінчився GAME_OVER; recall (це перевірка пам'яті гри) |
| GAME-02 Pop Rush | target-сесія завершена (TARGET_END) і мала ≥1 правильний tap | за напрямком сесії | `text`; `pictogram`, якщо був правильний tap по піктограмі | сесія без правильного tap; сплив об'єкта |
| GAME-03 Lane Runner | gate розв'язано правильною lane | `ua` | `text` | неправильний перетин lane |
| GAME-04 Platform Jump | приземлення на правильну answer-platform | `ua` | `text` | неправильна платформа; safe/support |
| GAME-05 Word Wheels | **SOLVED**: по одному fact на кожну з 10–11 пар | `pair` — **не** рахується в EN-led/UA-led | `text` | усе до SOLVED; abandoned |

Рендер у DOM, фонова вкладка, не завантажений asset і технічний дубль exposure не дають (ТЗ §8.5, EC-LEARN-010).

### 3. AUDIO і IMAGE/context

Картка знайомства (ТЗ §9.2: звук грає автоматично один раз, зображення «якщо доречно») — це контакт із `representation`
`audio` і `pictogram` (коли вони є в item) і дає ≤1 exposure. **Ігри audio як навчальну модальність у v1 не використовують**
(для Catch це вже сказано в §8: audio — лише presentation layer). IMAGE додатково дають піктограми Catch/Pop Rush.

### 4. Outcome Lane Runner і Platform Jump

Термінальний стан GAME OVER лишається. Для Shared §6.1 він відображається так (параметр `completion_min_exposure_facts = 1`):
attempt із ≥1 fact за §2 → `completed`; без жодного → `failed` з `failure_reason = no_progress`; перерваний → `abandoned`.
Вони **не гейтять** READY_FOR_TEST: гейтом є кількість exposure (ТЗ §8.5), а не успіх у грі. Будь-який поріг дистанції чи висоти
не вводиться до пілотних даних (числа були б вигадані).

### 5. Вхідні пакети (`game-input-v1`)

- **GAME-03:** відомі слова (з authoritative learning state) + до 10 нових за сьогодні. Якщо нових <10 — добір review-eligible
  item від оркестратора (той самий принцип, що в GAME-05 §2). Якщо відомих слів немає (новий учень) — пул = нові за сьогодні.
  Після eligibility (Spec §2.2) у пулі має бути ≥ `lane_runner_min_pool` = 5 item; інакше оркестратор не пропонує гру в цьому блоці
  (ТЗ §8.5: «якщо item технічно сумісний»).
- **GAME-04:** правило пакета те саме, що для GAME-03 (`platform_jump_min_pool` = 5); дистрактори — реальні англійські слова з валідного
  sense-пулу поза поточною ціллю (Shared §4).
- Значення 5 — стартовий параметр, змінюється версіонованою конфігурацією після пілоту.
- **Зміна 15.11.2026 (D-30):** `lane_runner_min_pool` і `platform_jump_min_pool` = **3**. Причина: перший блок нового учня має рівно 5 слів, а 25 зі 185 слів Stage 1 непридатні для Lane Runner (немає двох безпечних пасток або форма не однослівна) — одне таке слово («boy» у першому ж блоці) закривало гру для всього блоку.

### 6. Конверт подій Catch

Читати Catch §15 так (ERRATA E-11): `event_name` → `event_type`; `occurred_at_utc` → `occurred_at`; `catch_session_id` →
`learn_game_session_id` (з `game_id = GAME-01`); додаються `shared_contract_version`, `game_spec_version`, `active_game_time_ms`;
`balance_profile_version`, `text_layout_profile_version`, `prng_algorithm_version`, `spawn_scheduler_version`, `client_build_version`,
`attempt_index` — у `payload` події `catch_attempt_started`. Імена подій `catch_*` лишаються значеннями `event_type`.
Правило N-07: спільне — Shared Contract, параметри гри — Catch.

### 7. Seed і домени RNG для всіх ігор

`rng_seed` — 64-бітне беззнакове значення з CSPRNG, 16-символьний lowercase hex (Catch §3.1) для кожного attempt кожної гри.
Рядок домену: `<game_code>:v1:<rng_seed_hex>:<domain_label>`, де `game_code ∈ {catch, pop_rush, lane_runner, platform_jump, word_wheels}`;
SHA-256 → `initstate`/`initseq` (little-endian) → `pcg32_srandom_r` — дослівно як у Catch §3.1. Для Catch лишається `catch:v1:`.
Домени (мітки): Pop Rush — `target_order`, `spawn_scheduler`, `spawn_geometry`, `modality`; Lane Runner — `target_order`,
`lane_placement`, `distractor_selection`; Platform Jump — `content_order`, `side_assignment`; Word Wheels — `layout`, `mirror`,
`pairs`, `language_side`, `initial_rotations` (порядок кроків — Spec §12). Зміна мітки або порядку draw = bump версії специфікації (Shared §17).

### 8. Каталог Word Wheels (виконано в цьому PR)

`layout_catalog_v1` винесено з прототипу v14 у `packages/learn-runtime/fixtures/word-wheels/layout_catalog_v1.json`;
`pnpm verify:games` (входить у `pnpm check`) перевіряє: SHA прототипу = значенню в специфікації, фікстура = прототипу,
24 розкладки, 6 кіл, 3–4 контакти на коло, 10–11 контактів, 2–4 статичні елементи, діаметр ≥116 LU, співвідношення ≥0,68,
дотичність кіл, кут між контактами ≥52° (фактичний мінімум каталогу — 56,0°).

## Прийняття (05.11.2026, D-17 і D-18)

**Перевірка арифметики.** Поріг READY_FOR_TEST (PROJECT_BRIEF §4; ТЗ §8.5): ≥6 qualified exposures, ≥2 EN→UA, ≥2 UA→EN, ≥1 AUDIO, ≥1 IMAGE/context, у ≥2 іграх.

Варіанти вертикального зрізу (ROADMAP фаза 4):

| Варіант | Ігри | ua-led / en-led / картка | Усі пороги | Висновок |
|---|---|---|---|---|
| A. Catch + Pop Rush | 2 | 2 / 2 / 1 = 5 | ні (5 < 6) | відхилено |
| B. Word Wheels + Platform Jump | 2 | 1 / 0 / 1 (WW дає лише `pair`) | ні (en-led = 0 < 2) | відхилено |
| **A′. Catch + Pop Rush + Lane Runner** | 3 | 3 / 2 / 1 = 6 | так | **прийнято (D-18)** |
| C. Знизити поріг до 5 | — | — | суперечить ТЗ §8.5 | відхилено; лише окремим ADR |

**Рішення D-18.** Вертикальний зріз (фаза 4): GAME-01 Catch, GAME-02 Pop Rush, GAME-03 Lane Runner. GAME-04 і GAME-05 лишаються у фазі 5.
Чому Lane Runner, а не Platform Jump: у нього є FINAL-специфікація, затверджений візуальний еталон (`GAME-03_Lane_Runner_Mobile_v6_7`, Visual DNA)
і простіший вхідний пул; обидві — ua-led і обидві дають один контакт. Обсяг фази 4 зростає на одну гру, порядок решти не змінюється.

**Припущення, які треба перевірити в реалізації (інакше зріз не досягне порогу):**

- (a) В одній сесії Catch і Pop Rush кожне слово дає один exposure на напрямок (UA→EN і EN→UA). Перевірити на першому replay.
- (b) Картка знайомства дає ≤1 contact (ТЗ §9.2 і ADR §3).
- (c) Тлумачення `led` відповідає ТЗ §8.5 (EN-led / UA-led) — **закрито 10.11.2026** (див. §1). Якщо колись зміниться — змінюється лише мапінг, не контракт.

**Якщо (a) не виконується:** до зрізу додається GAME-04 Platform Jump (четверта гра). Це окреме рішення, не автоматичне.

## Наслідки

- Learning domain може реалізувати серверну валідацію exposure (`packages/application`) за одним контрактом для п'яти ігор.
- Вертикальний зріз (ROADMAP фаза 4) — Catch + Pop Rush + Lane Runner. Тести зрізу мають перевіряти поріг 6 з розбивкою за напрямками.
- Нових таблиць БД не потрібно: fact → `ExposureEvent` із `interaction_token` за Arch v1.4 App E/G (перевірити під час реалізації).
- Конфіг `game-evidence-v1`, `game-input-v1` — версіоване налаштування; зміна числових значень не міняє алгоритму.
- Для Catch і Pop Rush немає HTML-прототипів (N-25). Нормативні — FINAL-специфікації; візуальний еталон — DS і PNG. Це ризик для візуальної регресії, але не для контракту.

## Відкинуті альтернативи

- Рахувати Word Wheels як і EN-led, і UA-led — надто щедро для головоломки без проміжного фідбеку.
- Поріг дистанції/висоти для `completed` у Lane Runner/Platform Jump — вигадані числа до пілотних даних.
- Зараховувати кожен показаний раунд/gate — суперечить ТЗ §8.5 («рендер ≠ exposure»).
- Клієнт сам заявляє exposure — суперечить INV-006/INV-022.
- Варіант B (Word Wheels + Platform Jump) як перший зріз — не досягає порогу (див. таблицю вище).

## Міграція / шлях відкату

Документи-джерела не змінюються (лише ERRATA). Відкат — відхилити ADR і прибрати E-11…E-13 з ERRATA; рішення D-18 повернути до варіанту A (Catch + Pop Rush) з відкритим питанням про поріг. Фікстура й
`verify:games` не залежать від рішення: вони лише фіксують вже затверджений каталог.
