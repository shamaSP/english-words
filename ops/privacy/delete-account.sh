#!/usr/bin/env bash
# Видалення акаунта учня на його запит — ТЗ v1.2 §28.1–28.2. Порядок дій людини: docs/ops/ACCOUNT_DELETION.md.
#
# Що робить:
#   1. показує, кого знайдено за логіном (лише читання);
#   2. просить спершу видалити користувача в Clerk і підтвердити логіном;
#   3. дописує квитанцію в журнал поза базою (без логіна) — щоб повторити видалення після відновлення з копії;
#   4. знеособлює дані однією транзакцією (delete-account.sql).
#
# Запуск:   bash ops/privacy/delete-account.sh            — видалити одного учня
#           bash ops/privacy/delete-account.sh --preview  — лише показати, нічого не змінювати
#           bash ops/privacy/delete-account.sh --replay   — після відновлення бази з копії: повторити всі видалення з журналу
#   DATABASE_URL    — рядок підключення Neon (якщо не задано — спитає; не зберігається).
#   PRIVACY_DIR     — де журнал і ключ (за замовчуванням ~/english-words-privacy).
#   POLICY_VERSION  — версія політики приватності, за якою видаляємо (за замовчуванням not-approved).
# Вихід: 0 — зроблено; 1 — помилка або скасовано, базу не змінено; 2 — помилка налаштування.
set -euo pipefail
umask 077
export PGCLIENTENCODING=UTF8

mode="${1:-delete}"
case "$mode" in delete | --preview | --replay) ;; *) echo "Невідомий параметр: $mode" >&2; exit 2 ;; esac
here=$(cd "$(dirname "$0")" && pwd)
PRIVACY_DIR="${PRIVACY_DIR:-$HOME/english-words-privacy}"
POLICY_VERSION="${POLICY_VERSION:-not-approved}"
journal="$PRIVACY_DIR/deletions.tsv"
keyfile="$PRIVACY_DIR/subject.key"

for t in psql openssl; do command -v "$t" >/dev/null 2>&1 || { echo "Не знайдено «$t». Див. ops/backup/README.md." >&2; exit 2; }; done
if [ -z "${DATABASE_URL:-}" ]; then
  read -r -s -p "Рядок підключення до бази (Neon → Connect, починається з postgresql://): " DATABASE_URL
  echo
fi
case "$DATABASE_URL" in postgres://* | postgresql://*) ;; *) echo "Це не схоже на рядок підключення PostgreSQL." >&2; exit 2 ;; esac

# psql у Windows завершує рядки \r\n; значення передаються лише змінними psql (:'x'), не вклеюються в SQL.
query() { psql "$DATABASE_URL" -X -q -v ON_ERROR_STOP=1 -At -F $'\t' "$@" | tr -d '\r'; }

anonymize() { # $1 = user_id
  local user_id="$1" ids request_id audit_id key hmac out
  mkdir -p "$PRIVACY_DIR"
  [ -s "$keyfile" ] || openssl rand -hex 32 | tr -d '\r\n' >"$keyfile"
  key=$(cat "$keyfile")
  hmac=$(printf '%s' "$user_id" | openssl dgst -sha256 -mac HMAC -macopt "hexkey:$key" | tr -d '\r' | sed 's/^.*= *//')
  [ "${#hmac}" -eq 64 ] || { echo "Не вдалося обчислити квитанцію." >&2; return 1; }
  ids=$(query -c "SELECT gen_random_uuid(), gen_random_uuid()")
  request_id=${ids%%$'\t'*}
  audit_id=${ids##*$'\t'}
  # Квитанція — до зміни бази (ТЗ §28.1). Якщо далі станеться помилка, зайвий рядок безпечний: запит на видалення вже є.
  grep -qs "$user_id" "$journal" ||
    printf '%s\t%s\t%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$user_id" "$hmac" >>"$journal"
  out=$(query -v user_id="$user_id" -v request_id="$request_id" -v audit_id="$audit_id" -v hmac="$hmac" \
    -v tombstone_ref="owner-journal:$hmac" -v policy_version="$POLICY_VERSION" -f - <"$here/delete-account.sql")
  matches=$(printf '%s\n' "$out" | sed -n 's/^done\t//p')
  [ -n "$matches" ] || { echo "База не підтвердила видалення." >&2; return 1; }
}

if [ "$mode" = "--replay" ]; then
  [ -s "$journal" ] || { echo "Журнал порожній ($journal): повторювати нічого."; exit 0; }
  todo=()
  while IFS=$'\t' read -r _ user_id _; do
    [[ "$user_id" =~ ^[0-9a-f-]{36}$ ]] || { echo "Пошкоджений рядок у журналі: $journal" >&2; exit 1; }
    found=$(query -v id="$user_id" -f - <<<"SELECT 1 FROM user_profiles WHERE user_id = :'id'::uuid AND anonymized_at IS NULL")
    [ "$found" = "1" ] && todo+=("$user_id")
  done < <(tr -d '\r' <"$journal")
  echo "Акаунтів, які треба видалити повторно: ${#todo[@]}"
  [ "${#todo[@]}" -gt 0 ] || exit 0
  read -r -p "Введіть yes, щоб повторити видалення: " answer
  [ "$answer" = "yes" ] || { echo "Скасовано, базу не змінено."; exit 1; }
  for id in "${todo[@]}"; do anonymize "$id"; echo "Видалено повторно: $id"; done
  exit 0
fi

read -r -p "Логін учня: " login
[[ "$login" =~ ^[A-Za-z0-9_.-]{1,64}$ ]] || { echo "Логін містить недозволені символи." >&2; exit 2; }
row=$(query -v login="$login" -f - <<'SQL'
SELECT p.user_id, p.username, p.role, p.auth_subject, to_char(p.created_at, 'DD.MM.YYYY'),
       COALESCE((SELECT string_agg(k.name, ', ') FROM class_memberships m JOIN classes k USING (class_id)
                  WHERE m.student_id = p.user_id AND m.state = 'active'), 'немає'),
       (SELECT count(*) FROM student_word_states s JOIN learning_contexts c USING (context_id) WHERE c.student_id = p.user_id),
       COALESCE((SELECT to_char(max(s.last_seen), 'DD.MM.YYYY') FROM student_word_states s
                   JOIN learning_contexts c USING (context_id) WHERE c.student_id = p.user_id), 'немає')
  FROM user_profiles p WHERE p.username_norm = lower(:'login') AND p.anonymized_at IS NULL;
SQL
)
[ -n "$row" ] || { echo "Акаунта з логіном «$login» немає (або його вже видалено). Базу не змінено."; exit 1; }
IFS=$'\t' read -r user_id username role subject created class words seen <<<"$row"

echo
echo "Знайдено:"
echo "  логін             $username"
echo "  клас              $class"
echo "  зареєстровано     $created"
echo "  слів у навчанні   $words"
echo "  остання дія       $seen"
echo "  Clerk User ID     $subject"
echo
if [ "$role" != "student" ]; then
  echo "Це не учень ($role). Скрипт видаляє лише учнів. Базу не змінено." >&2
  exit 1
fi
[ "$mode" != "--preview" ] || { echo "Лише перегляд, базу не змінено."; exit 0; }

echo "Спершу видаліть цю людину в Clerk: Users → знайдіть логін → звірте User ID → Delete user."
echo "Далі дані в базі буде знеособлено. Скасувати це не можна."
read -r -p "Clerk видалено? Введіть логін ще раз, щоб підтвердити: " again
[ "$again" = "$username" ] || { echo "Логін не збігається. Скасовано, базу не змінено."; exit 1; }

anonymize "$user_id"
echo
echo "Готово: акаунт «$username» видалено, дані в базі знеособлено."
[ "$matches" = "0" ] || echo "Увага: текст «$username» ще трапляється в службових записах ($matches). Див. docs/ops/ACCOUNT_DELETION.md, розділ 4."
echo "Квитанція: $journal"
