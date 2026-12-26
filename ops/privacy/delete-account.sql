-- Видалення акаунта УЧНЯ на запит: знеособлення в одній транзакції (ТЗ v1.2 §28.1–28.2; Arch v1.4 App E, `deletion_anonymizer`).
-- Запускає ops/privacy/delete-account.sh; порядок дій людини — docs/ops/ACCOUNT_DELETION.md.
--
-- Чому не DELETE рядка профілю: на нього посилаються навчальні записи й журнали (ON DELETE RESTRICT, App E).
-- Тому все, що вказує на людину, стирається, а історія навчання лишається під випадковим user_id без імені й логіна.
-- Помилка на будь-якому кроці — нічого не змінено.
--
-- Параметри psql: user_id, request_id, audit_id (uuid), hmac, tombstone_ref, policy_version.
BEGIN;

SELECT set_config('ew.user_id', :'user_id', true),
       set_config('ew.request_id', :'request_id', true),
       set_config('ew.audit_id', :'audit_id', true),
       set_config('ew.hmac', :'hmac', true),
       set_config('ew.tombstone_ref', :'tombstone_ref', true),
       set_config('ew.policy_version', :'policy_version', true);

DO $anonymize$
DECLARE
  v_user    uuid := current_setting('ew.user_id')::uuid;
  v_request uuid := current_setting('ew.request_id')::uuid;
  v_now     timestamptz := now();
  p         user_profiles%ROWTYPE;
  v_key     text;
  col       record;
  n         bigint;
  leftovers bigint := 0;
BEGIN
  SELECT * INTO p FROM user_profiles WHERE user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'delete-account: user % not found', v_user; END IF;
  -- Викладач володіє класами й списками слів: його видалення — окремий порядок, тут воно зламало б клас.
  IF p.role <> 'student' THEN RAISE EXCEPTION 'delete-account: only student accounts, got %', p.role; END IF;
  IF p.anonymized_at IS NOT NULL THEN RAISE EXCEPTION 'delete-account: user % is already anonymized', v_user; END IF;

  -- Квитанцію про видалення записано поза БД до цього кроку (ТЗ §28.1), тому запит одразу завершується.
  INSERT INTO privacy_deletion_requests (deletion_request_id, user_id, deletion_subject_hmac, policy_profile_version,
    status, tombstone_object_ref, requested_at, anonymized_at, completed_at)
  VALUES (v_request, v_user, current_setting('ew.hmac'), current_setting('ew.policy_version'),
    'completed', current_setting('ew.tombstone_ref'), v_now, v_now, v_now);

  -- Ключ невдалих спроб відновлення — hash логіна (recovery-code.ts, accountKey): за відомим логіном його можна вгадати.
  v_key := left(encode(sha256(convert_to('ew-recovery-rl-v1:' || p.username_norm, 'UTF8')), 'hex'), 32);
  UPDATE audit_events SET metadata = metadata - 'account_key'
   WHERE target_type = 'recovery_attempt' AND metadata->>'account_key' = v_key;
  UPDATE audit_events SET before_json = NULL, after_json = NULL
   WHERE target_type = 'user' AND target_id = v_user AND (before_json IS NOT NULL OR after_json IS NOT NULL);

  -- Збережені відповіді API містять логін і рік народження, а ключ рядка — ідентифікатор Clerk.
  DELETE FROM idempotency_records WHERE actor_subject = p.auth_subject;
  DELETE FROM recovery_methods WHERE user_id = v_user;
  UPDATE consent_records
     SET guardian_reference = NULL, metadata = '{}'::jsonb,
         status = CASE WHEN status = 'granted' THEN 'revoked' ELSE status END,
         revoked_at = CASE WHEN status = 'granted' THEN v_now ELSE revoked_at END
   WHERE user_id = v_user;

  -- Вихід із класу: викладач більше не бачить учня, лічильник класу зменшується.
  UPDATE class_memberships
     SET state = 'left', ended_at = v_now, end_reason = 'account_deleted', state_version = state_version + 1
   WHERE student_id = v_user AND state = 'active';
  UPDATE join_requests
     SET state = 'cancelled', decided_at = v_now, reason_code = 'account_deleted', state_version = state_version + 1
   WHERE student_id = v_user AND state = 'pending';

  -- Набраний текст — єдине вільне поле учня; налаштування доступності можуть говорити про здоров'я.
  UPDATE answer_events SET raw_answer = NULL, normalized_answer = NULL
   WHERE context_id IN (SELECT context_id FROM learning_contexts WHERE student_id = v_user);
  UPDATE alphabet_answer_events SET raw_answer = NULL, normalized_answer = NULL
   WHERE context_id IN (SELECT context_id FROM learning_contexts WHERE student_id = v_user);
  UPDATE assessment_answers SET raw_answer = NULL, normalized_answer = NULL
   WHERE assessment_session_id IN (SELECT a.assessment_session_id FROM assessment_sessions a
                                     JOIN learning_contexts c USING (context_id) WHERE c.student_id = v_user);
  DELETE FROM context_accommodations
   WHERE context_id IN (SELECT context_id FROM learning_contexts WHERE student_id = v_user);
  UPDATE context_accommodations SET set_by = NULL WHERE set_by = v_user;
  UPDATE learning_sessions SET device_session_identifier = NULL WHERE user_id = v_user;
  UPDATE learning_contexts SET status = 'archived', state_version = state_version + 1, updated_at = v_now
   WHERE student_id = v_user AND status <> 'archived';

  UPDATE user_profiles
     SET auth_subject = 'deleted:' || v_user, username = 'deleted-' || v_user, username_norm = 'deleted-' || v_user,
         display_name = NULL, birth_year = NULL, email = NULL, email_verified_at = NULL, profile_timezone = 'UTC',
         last_active_context_id = NULL, deleted_at = COALESCE(deleted_at, v_now), anonymized_at = v_now,
         state_version = state_version + 1, updated_at = v_now
   WHERE user_id = v_user;

  INSERT INTO audit_events (audit_event_id, actor_user_id, action, target_type, target_id, reason_code, occurred_at, metadata)
  VALUES (current_setting('ew.audit_id')::uuid, NULL, 'account.anonymized', 'user', v_user, 'USER_REQUEST', v_now,
    jsonb_build_object('deletion_request_id', v_request));

  -- «Verify no accessible PII remains» (ТЗ §28.2): ідентифікатора Clerk і пошти не має бути ніде в базі — інакше відкат.
  -- Логін може збігатися зі звичайним словом чи назвою поля, тому збіг лише рахується й показується людині.
  FOR col IN
    SELECT c.table_name, c.column_name, c.data_type FROM information_schema.columns c
      JOIN information_schema.tables t USING (table_schema, table_name)
     WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE' AND c.data_type IN ('text', 'jsonb')
  LOOP
    EXECUTE format('SELECT count(*) FROM public.%I WHERE strpos(%I::text, $1) > 0 OR ($2 <> '''' AND strpos(%I::text, $2) > 0)',
                   col.table_name, col.column_name, col.column_name)
       INTO n USING p.auth_subject, COALESCE(p.email, '');
    IF n > 0 THEN
      RAISE EXCEPTION 'delete-account: identity still present in %.% (% rows)', col.table_name, col.column_name, n;
    END IF;
    IF col.table_name IN ('user_profiles', 'audit_events', 'domain_events', 'idempotency_records', 'outbox_jobs', 'job_runs',
         'consent_records', 'teacher_applications', 'join_requests', 'class_memberships', 'class_daily_metrics',
         'weekly_ranking_snapshots', 'learning_sessions', 'classes') THEN
      EXECUTE format(CASE WHEN col.data_type = 'jsonb'
                          THEN 'SELECT count(*) FROM public.%I WHERE strpos(lower(%I::text), ''"'' || $1 || ''"'') > 0'
                          ELSE 'SELECT count(*) FROM public.%I WHERE lower(%I) = $1' END,
                     col.table_name, col.column_name)
         INTO n USING p.username_norm;
      IF n > 0 THEN
        leftovers := leftovers + n;
        RAISE WARNING 'login text found in %.% (% rows)', col.table_name, col.column_name, n;
      END IF;
    END IF;
  END LOOP;
  PERFORM set_config('ew.leftovers', leftovers::text, true);
END
$anonymize$;

SELECT 'done' AS result, current_setting('ew.leftovers') AS login_matches;

COMMIT;
