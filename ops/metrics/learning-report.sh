#!/usr/bin/env bash
# Звіт тестування навчального циклу (D-53) у Markdown — для підсумку GitHub Actions або терміналу.
# Лише читання; лише агреговані числа (див. learning-report.sql).
# Env: DATABASE_URL; DAYS — вікно в днях (за замовчуванням 7).
set -euo pipefail
: "${DATABASE_URL:?DATABASE_URL is required}"
DAYS="${DAYS:-7}"
case "$DAYS" in '' | *[!0-9]*) echo "DAYS має бути числом" >&2; exit 2 ;; esac
here=$(cd "$(dirname "$0")" && pwd)

rows=$(psql "$DATABASE_URL" -X -q -v ON_ERROR_STOP=1 -v days="$DAYS" -A -F '|' -P footer=off -f "$here/learning-report.sql" |
  grep -v -E '^(BEGIN|COMMIT)$')

echo "## Тестування навчання: звіт за $DAYS дн. ($(date -u +%Y-%m-%d) UTC)"
echo
echo "$rows" | awk -F'|' '{ n = NF; line = $0; gsub(/\|/, " | ", line); print "| " line " |" }
  NR == 1 { s = "|"; for (i = 1; i <= n; i++) s = s " --- |"; print s }'
echo
echo "Перша перевірка — частка слів, що з першого циклу стали листком. Вибір слів — частка ігор, зарахованих повним"
echo "вибором (D-52). Повторення — частка блоків повторення (вивчено < 7 з 10). Забуто — слова, що «впали» в повторенні"
echo "й повернулися до невивчених (D-54). D1/D7 — повернення на 1-й/7-й день."
echo "Групи з < 3 учнів зведено в «Інші». Правила навчання заморожено на період тесту (D-53)."
