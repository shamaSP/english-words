#!/usr/bin/env bash
# Резервна копія production-БД на комп'ютер власника — D-29 варіант B (власник 02.12.2026 12:01: «зроби все що ти
# радиш»), повністю за Arch v1.6 SECURITY_AND_OPERATIONS: dump → шифрування → локальний диск; gate G-09.
#
# Що робить:
#   pg_dump (лише читання) ──pipe──▶ openssl AES-256 (пароль, PBKDF2) ──▶ <BACKUP_DIR>/english-words-<UTC>.dump.enc
#   Незашифрований dump на диск не пишеться. Потім копію перевіряє: розшифровує в pipe і читає змістом pg_restore --list.
#   Лишає останні KEEP копій (за замовчуванням 12), старші видаляє.
#
# Потрібно: pg_dump (версія ≥ версії сервера Neon — PostgreSQL 18), openssl, bash. Як поставити — ops/backup/README.md.
# Запуск:   bash ops/backup/backup-local.sh
#   DATABASE_URL       — рядок підключення Neon (якщо не задано — скрипт спитає; не зберігається).
#   BACKUP_PASSPHRASE  — пароль шифрування (якщо не задано — спитає двічі). Без нього копію НЕ відновити.
#   BACKUP_DIR         — куди класти (за замовчуванням ~/english-words-backups).
#   KEEP               — скільки останніх копій лишати (за замовчуванням 12).
# Вихід: 0 — копію створено й перевірено; 1 — помилка dump / шифрування / перевірки; 2 — помилка налаштування.
set -euo pipefail
umask 077

ITER=600000 # PBKDF2-ітерацій: той самий параметр має бути при розшифруванні (restore-local.sh).
BACKUP_DIR="${BACKUP_DIR:-$HOME/english-words-backups}"
KEEP="${KEEP:-12}"

need() { command -v "$1" >/dev/null 2>&1 || { echo "Не знайдено «$1». Див. ops/backup/README.md." >&2; exit 2; }; }
need pg_dump
need pg_restore
need openssl

if [ -z "${DATABASE_URL:-}" ]; then
  read -r -s -p "Рядок підключення до бази (Neon → Connect, починається з postgresql://): " DATABASE_URL
  echo
fi
case "$DATABASE_URL" in postgres://* | postgresql://*) ;; *) echo "Це не схоже на рядок підключення PostgreSQL." >&2; exit 2 ;; esac

if [ -z "${BACKUP_PASSPHRASE:-}" ]; then
  read -r -s -p "Пароль шифрування копії: " BACKUP_PASSPHRASE
  echo
  read -r -s -p "Ще раз: " again
  echo
  [ "$BACKUP_PASSPHRASE" = "$again" ] || { echo "Паролі не збігаються." >&2; exit 2; }
fi
[ "${#BACKUP_PASSPHRASE}" -ge 12 ] || { echo "Пароль має бути не коротший за 12 символів." >&2; exit 2; }
export BACKUP_PASSPHRASE DATABASE_URL

mkdir -p "$BACKUP_DIR"
stamp=$(date -u +%Y%m%dT%H%M%SZ)
out="$BACKUP_DIR/english-words-$stamp.dump.enc"
part="$out.part"
trap 'rm -f "$part"' EXIT

echo "Роблю копію → $out"
t0=$(date +%s)
# pipefail: помилка pg_dump (напр. старша версія сервера) зупинить скрипт, а не дасть «порожню» копію.
pg_dump --format=custom --no-owner --no-privileges --dbname="$DATABASE_URL" |
  openssl enc -aes-256-cbc -pbkdf2 -iter "$ITER" -md sha256 -salt -pass env:BACKUP_PASSPHRASE -out "$part"
t1=$(date +%s)

# Перевірка: копія розшифровується тим самим паролем і читається як архів pg_dump.
objects=$(openssl enc -d -aes-256-cbc -pbkdf2 -iter "$ITER" -md sha256 -pass env:BACKUP_PASSPHRASE -in "$part" |
  pg_restore --list | grep -c ' TABLE DATA ' || true)
if [ "${objects:-0}" -lt 1 ]; then
  echo "Перевірка не пройшла: у копії немає даних таблиць." >&2
  exit 1
fi
mv "$part" "$out"
trap - EXIT

if command -v sha256sum >/dev/null 2>&1; then sum=$(sha256sum "$out" | cut -d' ' -f1)
else sum=$(shasum -a 256 "$out" | cut -d' ' -f1); fi
bytes=$(wc -c <"$out" | tr -d ' ')
printf '%s  %s\n' "$sum" "$(basename "$out")" >>"$BACKUP_DIR/SHA256SUMS"

# Ротація: лишаємо KEEP найновіших копій (імена містять час UTC, тож сортування за іменем = за часом).
mapfile -t all < <(ls -1 "$BACKUP_DIR"/english-words-*.dump.enc 2>/dev/null | sort)
removed=0
if [ "${#all[@]}" -gt "$KEEP" ]; then
  for f in "${all[@]:0:${#all[@]}-$KEEP}"; do rm -f "$f"; removed=$((removed + 1)); done
fi

echo "Готово: $(basename "$out") — $bytes байт, таблиць з даними: $objects, $((t1 - t0)) с."
echo "SHA-256: $sum"
[ "$removed" -eq 0 ] || echo "Видалено старих копій: $removed (лишаю $KEEP)."
echo "Пароль зберігайте окремо від копій (менеджер паролів). Без нього копію не відновити."
