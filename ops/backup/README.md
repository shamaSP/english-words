# Резервні копії бази (D-29 варіант B, gate G-09)

З 26.11.2026 у production є реальні люди (групи Д-21, Д-11). Тому з 02.12.2026 власник раз на тиждень робить зашифровану
копію бази на свій комп'ютер (D-29 → B, повністю за Arch v1.6). Щотижневий `Restore drill` у GitHub Actions лишається:
він перевіряє, що dump відновлюється, але копії не зберігає.

| Скрипт | Що робить |
|---|---|
| `backup-local.sh` | `pg_dump` → шифрування AES-256 паролем → `~/english-words-backups/english-words-<час UTC>.dump.enc`; перевіряє копію розшифруванням; лишає 12 останніх |
| `restore-local.sh` | розшифровує й відновлює копію в **порожню** базу (у непорожню відмовляється) |
| `restore-drill.sh` | навчальне відновлення в CI (без збереження копії) |

Незашифрований dump на диск не пишеться ні при копії, ні при відновленні.

## Один раз: поставити інструменти

Потрібні `pg_dump`, `pg_restore`, `psql` **версії 18 або новішої** (не старші за сервер Neon) і `openssl`.

- **macOS:** `brew install libpq`, далі `brew link --force libpq` (або додати `$(brew --prefix libpq)/bin` у `PATH`). `openssl` і `bash` уже є.
- **Windows:** поставити [Git for Windows](https://git-scm.com/download/win) (дає Git Bash з `bash` і `openssl`) і
  [PostgreSQL 18](https://www.postgresql.org/download/windows/) — в інсталяторі достатньо «Command Line Tools». Скрипти запускати
  в **Git Bash**; якщо `pg_dump` не знаходиться: `export PATH="/c/Program Files/PostgreSQL/18/bin:$PATH"`.
- **Linux (Ubuntu/Debian):** `postgresql-client-18` з [apt.postgresql.org](https://wiki.postgresql.org/wiki/Apt).

Перевірка: `pg_dump --version` показує 18 або більше.

## Рядок підключення

Neon Console → проєкт → **Connect** → гілка `main`, база production → скопіювати рядок `postgresql://…` (з паролем).
Скрипт питає його сам і нікуди не записує. У git, чат чи файли його не класти.

## Пароль шифрування

Придумати довгий пароль (≥ 12 символів, краще фраза) і зберегти **в менеджері паролів, окремо від копій**.
Без нього копію не відновить ніхто, зокрема власник. Для всіх копій — той самий пароль.

## Щотижня (і перед ризиковими змінами: міграції, ручні правки, масові імпорти)

```bash
cd english-words-app        # клон репозиторію
bash ops/backup/backup-local.sh
```

Скрипт спитає рядок підключення й пароль (двічі), зробить копію, перевірить її й напише розмір і SHA-256.
Папку `~/english-words-backups` бажано ще копіювати на зовнішній диск. Інша папка: `BACKUP_DIR=/шлях bash …`.

## Перевірити копію або відновити

```bash
LIST_ONLY=1 bash ops/backup/restore-local.sh ~/english-words-backups/english-words-<час>.dump.enc   # лише зміст
bash ops/backup/restore-local.sh ~/english-words-backups/english-words-<час>.dump.enc               # відновити
```

Для відновлення спершу створити **порожню** базу (напр. у Neon: нова гілка → нова база без таблиць) і дати її рядок
підключення. Переключити production на відновлену базу — окремий крок через workflow «Worker secret: database»
(`docs/SETUP.md`), лише після перевірки даних.

## Мета G-09

RPO (скільки даних можна втратити) — до 7 днів при щотижневій копії; RTO (час відновлення) — хвилини для бази нашого розміру.
Neon сам зберігає коротку історію змін (point-in-time restore у межах тарифу) — це перша лінія; ці копії — друга, поза Neon.
