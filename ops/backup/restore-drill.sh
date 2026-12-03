#!/usr/bin/env bash
# Навчальне відновлення (restore drill) — Arch v1.6 SECURITY_AND_OPERATIONS «restore into fresh isolated database
# with golden data invariants»; gate G-09 / V16-10.
#
# Робить: pg_dump джерела (лише читання) → pg_restore у ПОРОЖНЮ ізольовану БД → порівняння схеми й кількості рядків
# у кожній таблиці → JSON-звіт (розмір dump, час dump і restore, розбіжності).
# Dump нікуди не зберігається: після перевірки файл видаляється. Зберігання зашифрованих копій — окреме рішення власника.
#
# Env: SOURCE_URL (рядок підключення до джерела), TARGET_URL (порожня БД, яку можна заповнювати).
# Вихід: 0 — відновлено, схема й лічильники збігаються; 1 — розбіжність; 2 — помилка налаштування.
set -euo pipefail

: "${SOURCE_URL:?SOURCE_URL is required}"
: "${TARGET_URL:?TARGET_URL is required}"

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
dump="$work/db.dump"

# Порожня ціль — гарантія, що перевіряємо саме відновлене, а не залишки.
existing=$(psql "$TARGET_URL" -Atqc "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'")
if [ "$existing" != "0" ]; then
  echo "::error::TARGET_URL is not empty ($existing tables in public) — refusing to restore into it" >&2
  exit 2
fi

# Кількість рядків у кожній таблиці public + схема (таблиця.колонка:тип). Однаковий запит для джерела й цілі.
COUNTS_SQL="SELECT table_name || '=' || (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text
  FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name"
SCHEMA_SQL="SELECT table_name || '.' || column_name || ':' || data_type || ':' || is_nullable
  FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position"

psql "$SOURCE_URL" -Atqc "$COUNTS_SQL" >"$work/src-before.txt"
psql "$SOURCE_URL" -Atqc "$SCHEMA_SQL" >"$work/src-schema.txt"

t0=$(date +%s.%N)
# --no-owner/--no-privileges: ролі (власник, ew_runtime) не переносяться в ізольовану БД; дані й схема — так.
pg_dump --format=custom --no-owner --no-privileges --file="$dump" "$SOURCE_URL"
t1=$(date +%s.%N)
pg_restore --no-owner --no-privileges --exit-on-error --single-transaction --dbname="$TARGET_URL" "$dump"
t2=$(date +%s.%N)

psql "$SOURCE_URL" -Atqc "$COUNTS_SQL" >"$work/src-after.txt"
psql "$TARGET_URL" -Atqc "$COUNTS_SQL" >"$work/dst.txt"
psql "$TARGET_URL" -Atqc "$SCHEMA_SQL" >"$work/dst-schema.txt"

dump_bytes=$(stat -c %s "$dump")
tables=$(wc -l <"$work/dst.txt" | tr -d ' ')
schema_diff=$(diff "$work/src-schema.txt" "$work/dst-schema.txt" | grep -c '^[<>]' || true)
# Якщо джерело змінилося під час dump (живі записи), лічильники порівнюємо лише для таблиць, що не змінилися.
count_diff=$(diff <(comm -12 "$work/src-before.txt" "$work/src-after.txt") \
  <(grep -Fxf <(comm -12 "$work/src-before.txt" "$work/src-after.txt") "$work/dst.txt") | grep -c '^[<>]' || true)
changed_during=$(comm -3 "$work/src-before.txt" "$work/src-after.txt" | cut -d= -f1 | tr -d "\t" | sort -u | grep -c . || true)
rows=$(awk -F= '{s+=$2} END {print s+0}' "$work/dst.txt")

ok=true
[ "$tables" -gt 0 ] || ok=false
[ "$schema_diff" -eq 0 ] || ok=false
[ "$count_diff" -eq 0 ] || ok=false

cat <<JSON
{
  "ok": $ok,
  "tables": $tables,
  "rows": $rows,
  "dump_bytes": $dump_bytes,
  "dump_seconds": $(awk "BEGIN {printf \"%.1f\", $t1 - $t0}"),
  "restore_seconds": $(awk "BEGIN {printf \"%.1f\", $t2 - $t1}"),
  "schema_mismatches": $schema_diff,
  "count_mismatches": $count_diff,
  "tables_changed_during_dump": $changed_during,
  "dump_kept": false
}
JSON

if [ "$ok" != true ]; then
  echo "::error::Restore drill failed: tables=$tables schema_mismatches=$schema_diff count_mismatches=$count_diff"
  diff "$work/src-schema.txt" "$work/dst-schema.txt" | head -20 || true
  exit 1
fi
