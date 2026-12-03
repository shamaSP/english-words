#!/usr/bin/env bash
# Відновлення копії з backup-local.sh у ПОРОЖНЮ базу — D-29 варіант B; gate G-09.
# Розшифрування йде в pipe, незашифрований dump на диск не пишеться. У непорожню базу не відновлює (як restore drill).
#
# Запуск:   bash ops/backup/restore-local.sh <файл .dump.enc>
#   TARGET_URL         — рядок підключення до ПОРОЖНЬОЇ бази (напр. нова гілка Neon без таблиць); спитає, якщо не задано.
#   BACKUP_PASSPHRASE  — пароль, яким шифрували копію; спитає, якщо не задано.
#   LIST_ONLY=1        — лише показати вміст копії (нічого не відновлювати).
# Вихід: 0 — відновлено; 1 — помилка; 2 — помилка налаштування.
set -euo pipefail

ITER=600000 # має збігатися з backup-local.sh
file="${1:-}"
[ -n "$file" ] && [ -f "$file" ] || { echo "Вкажіть файл копії: bash ops/backup/restore-local.sh <файл .dump.enc>" >&2; exit 2; }
for t in openssl pg_restore; do command -v "$t" >/dev/null 2>&1 || { echo "Не знайдено «$t». Див. ops/backup/README.md." >&2; exit 2; }; done

if [ -z "${BACKUP_PASSPHRASE:-}" ]; then
  read -r -s -p "Пароль шифрування копії: " BACKUP_PASSPHRASE
  echo
fi
export BACKUP_PASSPHRASE
decrypt() { openssl enc -d -aes-256-cbc -pbkdf2 -iter "$ITER" -md sha256 -pass env:BACKUP_PASSPHRASE -in "$file"; }

if [ "${LIST_ONLY:-}" = "1" ]; then
  decrypt | pg_restore --list
  exit 0
fi

command -v psql >/dev/null 2>&1 || { echo "Не знайдено «psql». Див. ops/backup/README.md." >&2; exit 2; }
if [ -z "${TARGET_URL:-}" ]; then
  read -r -s -p "Рядок підключення до ПОРОЖНЬОЇ бази, куди відновити: " TARGET_URL
  echo
fi
existing=$(psql "$TARGET_URL" -Atqc "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'")
if [ "$existing" != "0" ]; then
  echo "Ціль не порожня ($existing таблиць у public) — не відновлюю, щоб нічого не затерти." >&2
  exit 2
fi

decrypt | pg_restore --no-owner --no-privileges --exit-on-error --single-transaction --dbname="$TARGET_URL"
tables=$(psql "$TARGET_URL" -Atqc "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'")
echo "Відновлено: таблиць у public — $tables."
