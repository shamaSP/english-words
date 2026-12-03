-- Звіт тестування навчального циклу — D-53 (власник 02.12.2026 12:01: «зроби все що ти радиш»; ROADMAP «Найближчі
-- кроки» п. 3). Лише агреговані числа по групах: без імен, username, id; група з < 3 учнів зливається в «Інші».
-- Лише читання (READ ONLY). Параметр psql: -v days=7 — вікно для «активних», перевірок, вибору слів і блоків.
--
-- Колонки:
--   учнів          — учні з навчальним контекстом у групі (усього)
--   активні        — мали хоч одну дію за останні :days днів
--   слів почато    — середнє на учня: слова, введені в навчання (усього)
--   листків        — середнє на учня: слова, що хоч раз дійшли до GREEN (learned_at; усього)
--   чекають        — слова в READY_FOR_TEST зараз (сума)
--   перша перевірка — % слів, що з першого циклу перевірки стали GREEN (за :days днів)
--   вибір слів     — % ігор блоку, зарахованих повним вибором слів (D-52; за :days днів)
--   повторення     — % блоків повторення серед усіх блоків (поріг 7 з 10, D-52; за :days днів)
--   забуто         — скільки слів за :days днів «впало» в повторенні й повернулося до невивчених (D-54)
--   D1 / D7        — % учнів, що повернулися на 1-й / 7-й день після першого дня (з тих, у кого цей день уже настав)
BEGIN TRANSACTION READ ONLY;

WITH ctx AS (
  SELECT c.context_id, c.student_id, COALESCE(p.profile_timezone, 'Europe/Kyiv') AS tz,
         CASE WHEN c.context_type = 'class' THEN COALESCE(cl.name, 'Клас') ELSE 'Самостійно' END AS cohort0
    FROM learning_contexts c
    JOIN user_profiles p ON p.user_id = c.student_id
    LEFT JOIN classes cl ON cl.class_id = c.class_id
   WHERE p.role = 'student' AND p.deleted_at IS NULL AND p.anonymized_at IS NULL),
sizes AS (SELECT cohort0, count(DISTINCT student_id) AS n FROM ctx GROUP BY 1),
c AS (
  SELECT ctx.*, CASE WHEN s.n >= 3 THEN ctx.cohort0 ELSE 'Інші (групи < 3 учнів)' END AS cohort
    FROM ctx JOIN sizes s USING (cohort0)),
act AS (
  SELECT DISTINCT e.context_id, (e.occurred_at AT TIME ZONE c.tz)::date AS d, c.tz
    FROM domain_events e JOIN c USING (context_id)
   WHERE e.actor_kind = 'user'),
firstday AS (
  SELECT context_id, min(d) AS d0, min(tz) AS tz FROM act GROUP BY 1),
ret AS (
  SELECT f.context_id,
         f.d0 + 1 <= (now() AT TIME ZONE f.tz)::date AS d1_eligible,
         EXISTS (SELECT 1 FROM act a WHERE a.context_id = f.context_id AND a.d = f.d0 + 1) AS d1,
         f.d0 + 7 <= (now() AT TIME ZONE f.tz)::date AS d7_eligible,
         EXISTS (SELECT 1 FROM act a WHERE a.context_id = f.context_id AND a.d = f.d0 + 7) AS d7
    FROM firstday f),
active AS (
  SELECT DISTINCT e.context_id FROM domain_events e JOIN c USING (context_id)
   WHERE e.actor_kind = 'user' AND e.occurred_at >= now() - make_interval(days => :days)),
words AS (
  SELECT context_id,
         count(*) FILTER (WHERE introduced_at IS NOT NULL) AS introduced,
         count(*) FILTER (WHERE learned_at IS NOT NULL) AS learned,
         count(*) FILTER (WHERE current_state = 'ready_for_test') AS waiting
    FROM student_word_states GROUP BY 1),
tests AS (
  SELECT context_id,
         count(*) FILTER (WHERE state IN ('passed', 'needs_relearn')) AS done,
         count(*) FILTER (WHERE state = 'passed') AS passed
    FROM test_cycles
   WHERE cycle_kind = 'first_test' AND started_at >= now() - make_interval(days => :days)
   GROUP BY 1),
recall AS (
  SELECT context_id, count(*) AS n, count(*) FILTER (WHERE (payload ->> 'passed')::boolean) AS passed
    FROM domain_events
   WHERE event_type = 'LEARN_RECALL_SUBMITTED' AND occurred_at >= now() - make_interval(days => :days)
   GROUP BY 1),
forgot AS (
  SELECT context_id, count(*) AS n
    FROM domain_events
   WHERE event_type = 'PRACTICE_ANSWERED' AND (payload ->> 'fell')::boolean
     AND occurred_at >= now() - make_interval(days => :days)
   GROUP BY 1),
blocks AS (
  SELECT context_id, count(*) AS n, count(*) FILTER (WHERE block_type = 'relearn') AS relearn
    FROM learning_blocks
   WHERE created_at >= now() - make_interval(days => :days)
   GROUP BY 1),
per AS (
  SELECT c.cohort, c.student_id, c.context_id,
         (a.context_id IS NOT NULL) AS is_active,
         COALESCE(w.introduced, 0) AS introduced, COALESCE(w.learned, 0) AS learned, COALESCE(w.waiting, 0) AS waiting,
         COALESCE(t.done, 0) AS t_done, COALESCE(t.passed, 0) AS t_passed,
         COALESCE(r.n, 0) AS r_n, COALESCE(r.passed, 0) AS r_passed,
         COALESCE(b.n, 0) AS b_n, COALESCE(b.relearn, 0) AS b_relearn, COALESCE(f.n, 0) AS forgot,
         rt.d1_eligible, rt.d1, rt.d7_eligible, rt.d7
    FROM c
    LEFT JOIN active a USING (context_id)
    LEFT JOIN words w USING (context_id)
    LEFT JOIN tests t USING (context_id)
    LEFT JOIN recall r USING (context_id)
    LEFT JOIN blocks b USING (context_id)
    LEFT JOIN forgot f USING (context_id)
    LEFT JOIN ret rt USING (context_id)),
agg AS (
  SELECT COALESCE(cohort, 'Усього') AS cohort, grouping(cohort) AS total_row,
         count(DISTINCT student_id) AS students,
         count(DISTINCT student_id) FILTER (WHERE is_active) AS active,
         round(avg(introduced)) AS introduced, round(avg(learned)) AS learned, sum(waiting) AS waiting,
         round(100.0 * sum(t_passed) / NULLIF(sum(t_done), 0)) AS first_check_pct, sum(t_done) AS t_done,
         round(100.0 * sum(r_passed) / NULLIF(sum(r_n), 0)) AS recall_pct, sum(r_n) AS r_n,
         round(100.0 * sum(b_relearn) / NULLIF(sum(b_n), 0)) AS relearn_pct, sum(b_n) AS b_n,
         sum(forgot) AS forgot,
         round(100.0 * count(*) FILTER (WHERE d1_eligible AND d1) / NULLIF(count(*) FILTER (WHERE d1_eligible), 0)) AS d1_pct,
         count(*) FILTER (WHERE d1_eligible) AS d1_n,
         round(100.0 * count(*) FILTER (WHERE d7_eligible AND d7) / NULLIF(count(*) FILTER (WHERE d7_eligible), 0)) AS d7_pct,
         count(*) FILTER (WHERE d7_eligible) AS d7_n
    FROM per
   GROUP BY ROLLUP (cohort))
SELECT cohort AS "Група",
       students AS "Учнів",
       active AS "Активні",
       introduced AS "Слів почато (сер.)",
       learned AS "Листків (сер.)",
       waiting AS "Чекають перевірки",
       COALESCE(first_check_pct || ' % з ' || t_done, '—') AS "Перша перевірка",
       COALESCE(recall_pct || ' % з ' || r_n, '—') AS "Вибір слів",
       COALESCE(relearn_pct || ' % з ' || b_n, '—') AS "Повторення",
       forgot AS "Забуто",
       COALESCE(d1_pct || ' % з ' || d1_n, '—') AS "D1",
       COALESCE(d7_pct || ' % з ' || d7_n, '—') AS "D7"
  FROM agg
 ORDER BY total_row, cohort;

COMMIT;
