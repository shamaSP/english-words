# Налаштування середовища розробки

Перевірено за документацією Claude Code 04.11.2026 (code.claude.com/docs: cloud-environments, claude-projects, web-quickstart).

## 1. Доступ до npm (мережа) — ✅ налаштовано 04.11.2026

Ця сесія **належить до чату claude.ai** (а не до claude.ai/code чи Code Project), тому мережею керує не середовище Code,
а налаштування чату:

1. claude.ai → **Налаштування** → **Можливості** → розділ «Виконання коду та створення файлів».
2. **Дозволити вихідний мережевий доступ** — увімкнено; **Перелік дозволених доменів** — «Лише менеджери пакетів».

Для сесій, запущених з claude.ai/code, діє інше: селектор середовища під полем вводу → **Хмара** → значок шестерні біля
середовища → **Доступ до мережі** (там у «Default» уже дозволені менеджери пакетів).

**Особливість контейнера:** `registry.npmjs.org` записаний у `no_proxy`, але прямий DNS не працює, тож npm мусить іти через
проксі сесії. Для цього в `~/.bashrc` додано:
```bash
export NO_PROXY=localhost,127.0.0.1 no_proxy=localhost,127.0.0.1 npm_config_noproxy=localhost,127.0.0.1
```
У поточній сесії ці змінні треба задавати в самій команді (профіль знімається на старті сесії).
Перевірка: `npm view vite version` → номер версії.

Для деплою знадобиться доступ до `api.cloudflare.com` і хоста Neon: у тому ж налаштуванні перелік доменів змінити на
«Менеджери пакетів і вказані домени» та додати їх.

## 2. GitHub — ✅ налаштовано 04.11.2026

Репозиторій: `shamaSP/english-words-app` (приватний, ADR-0002).

1. Встановити **Claude GitHub App** на github.com/apps/claude і дати доступ до `english-words-app`.
   Перевірити: github.com/settings/installations → Claude → **Repository access**.
2. Застосунок Claude встановлено на акаунт `shamaSP`; сесія підключила репозиторій і запушила гілку `main`.

Сесія не може сама створювати репозиторії або отримати доступ без GitHub App (обмеження безпеки).

## 3. Конектори, скіли, плагіни

| Що | Навіщо | Статус |
|---|---|---|
| Конектор **Neon** | Створити проєкт/гілки БД, міграції, порівняння схем (Spike A, фаза 2) | ✅ підключено |
| Конектор **Cloudflare Developer Platform** | Workers, KV/R2/D1, документація | ✅ підключено; сам сервер позначає себе застарілим і радить новий Cloudflare API MCP (`mcp.cloudflare.com/mcp`) — замінити, коли дійдемо до деплою |
| Конектор **GitHub** | Репозиторій, PR | ✅ підключено |
| Конектор **Google Drive** | Оригінали специфікацій і дизайну | підключено |
| Конектори **Vercel**, **Supabase** | Не входять у стек (ADR-0001) | підключені, але не використовуються |
| Скіл **frontend-design** | Екрани за Design System v1.3 | вбудований, вмикається під час UI-робіт |
| Плагін **code-review** (Anthropic) | Перевірка PR кількома агентами | ✅ підключено |

Плагіни, оголошені в `.claude/settings.json` репозиторію, у тредах Project не завантажуються — лише через **Project settings → Plugins**.
`CLAUDE.md` репозиторію завантажується в кожен тред автоматично.

## Neon (05.11.2026)
- Окрема організація **english-words** (план Free, без картки), не та, що створена через Vercel (там Neon забороняє створювати проєкти).
- Проєкт `english-words-dev` (`odd-moon-19180078`), AWS eu-central-1 (Франкфурт), PostgreSQL 18, гілка `main`, база `english_words`.
- Рядок підключення — лише в GitHub → Settings → Environments → `production` → секрет `DATABASE_URL`. Ніколи в git, `VITE_*` чи логах.
- Міграції: Actions → **DB migrate** (вручну).
- **Роль застосунку для API — `ew_runtime`**, створюється SQL'ом у workflow **Worker secret: database**. Права лише на дані:
  SELECT/INSERT/UPDATE/DELETE у схемі `public` бази `english_words`; створювати таблиці не може, `neon_superuser` не має.
  Попередня роль `ew_app` створена через Neon API: її пароль зберігає control plane Neon і повертає після засинання compute,
  тож пароль, заданий SQL'ом, переставав діяти (05.11.2026: `password authentication failed`). `ew_app` для runtime не використовується.
  `DATABASE_URL` (власник схеми) — лише для міграцій.

## Секрети продакшну (environment `production`)
| Секрет | Звідки | Куди потрапляє |
|---|---|---|
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | Cloudflare (вже є) | деплой |
| `DATABASE_URL` | Neon, власник схеми (вже є) | лише workflow **DB migrate** |

Значення вставляє лише власник. Без копіювання: Actions → **Worker secret: database** (роль `ew_runtime` + новий пароль → секрет Worker'а)
і **Worker secret: Clerk** (ключ з environment `spike` → секрет Worker'а). Deploy секретів Worker'а не змінює (лише перевіряє, що вони є).
Без секрету Worker'а `DATABASE_URL` / `CLERK_SECRET_KEY` відповідні маршрути API відповідають 503 (fail closed).
Старий секрет `RUNTIME_DATABASE_URL` у environment `production` більше не використовується — його можна видалити
(Settings → Environments → production).
Після додавання — Actions → **Deploy** → Run workflow.

## Тестовий сайт для PR (environment `preview`)
Кожен PR автоматично отримує свою адресу для перевірки в браузері, а в PR з'являється коментар з посиланнями
(workflow **Preview**, `.github/workflows/preview.yml`; конфіг — `ops/preview/wrangler.jsonc`).
- Адреса PR: `https://pr-<номер>-english-words-preview.sshamap.workers.dev/__test`; збирається merge-коміт (правки PR поверх `main`) і оновлюється з кожним комітом.
- Адреса `main`: `https://english-words-preview.sshamap.workers.dev/__test`.
- Окремий Worker лише зі статикою: `/__test`, `/demo`, `/__games/*`. Без `/api`, без секретів Worker'а і без БД — production не зачіпається. Головна «/» там одразу відкриває повний застосунок без входу (те саме, що `/demo`; збірка з `VITE_DEMO_AT_ROOT=1`); продуктового входу через Clerk там немає.
- Для вже відкритого PR без нового коміту: Actions → **Preview** → Run workflow → поле «pr».

**Одноразово (власник):** Settings → Environments → **New environment** `preview` → додати секрети
`CLOUDFLARE_API_TOKEN` і `CLOUDFLARE_ACCOUNT_ID` (ті самі значення, що в `production`; або новий токен за шаблоном
«Edit Cloudflare Workers»). Без них workflow не падає, лише пише попередження. Required reviewers для `preview` не вмикати,
інакше кожне превʼю чекатиме підтвердження.

## Нагляд за production (05.11.2026)
- Actions → **Prod health**: кожні 6 годин, після кожного Deploy і вручну. Лише читає, нічого не змінює.
  Перевіряє: розгорнута версія = `main` (інакше попередження «запустіть Deploy»); секрети Worker'а `DATABASE_URL` і
  `CLERK_SECRET_KEY` на місці; маршрути production (оболонка SPA, deep link, 404 без підміни медіа, `/api/health`,
  JSON 404, 401 без сесії, валідація відновлення); БД — відповідає, розмір проти ліміту Neon Free 1 ГБ
  (повідомлення від 60 %, попередження від 80 %, помилка від 95 %), роль `ew_runtime` існує, без підвищених прав і без DDL; лічильники ключових таблиць.
- Падіння workflow → лист від GitHub власнику.
- Не перевіряє (поки): ланцюжок Worker → Neon із справжньою сесією (потрібен синтетичний акаунт) і помилки в журналі
  Worker'а (потрібен токен Cloudflare з правом читання аналітики/Observability).


- Ліміти безкоштовних тарифів і відновлення даних — `docs/ops/RECOVERY.md`; щотижневий workflow **Restore drill**.
