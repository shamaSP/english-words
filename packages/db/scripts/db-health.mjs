// Стан production-БД для регулярної перевірки (workflow «Prod health»). Лише читання; підключення — роллю-власником
// з OWNER_DATABASE_URL (секрет environment production). Нічого секретного не друкує.
// Перевіряє: БД відповідає; розмір проти ліміту Neon Free (1 ГБ на проєкт; пороги 60/80/95 % — Arch v1.6
// QUOTA_BUDGET §4); роль застосунку ew_runtime існує, без підвищених
// прав, з доступом до даних; немає DDL-прав на схему public. Друкує лічильники рядків ключових таблиць.
import { neon } from '@neondatabase/serverless';

const { OWNER_DATABASE_URL, RUNTIME_ROLE = 'ew_runtime' } = process.env;
if (!OWNER_DATABASE_URL) {
  console.error('OWNER_DATABASE_URL is required');
  process.exit(2);
}
// Neon Free: 1 ГБ Postgres-сховища на проєкт; при перевищенні записи блокуються (neon.com/docs/introduction/plans,
// перевірено 10.11.2026; у проєкті branch_logical_size_limit = 1024 МБ).
const FREE_LIMIT_BYTES = 1024 * 1024 * 1024;
const NOTICE = 0.6;
const WARN = 0.8;
const FAIL = 0.95;

const sql = neon(OWNER_DATABASE_URL);
const failures = [];
const warnings = [];
const t0 = Date.now();
const [row] = await sql.query(
  `SELECT pg_database_size(current_database())::bigint AS bytes,
          (SELECT row_to_json(r) FROM (
             SELECT rolcanlogin AS can_login, rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls AS elevated,
                    has_table_privilege(rolname, 'public.user_profiles', 'SELECT,INSERT,UPDATE') AS rw,
                    has_schema_privilege(rolname, 'public', 'CREATE') AS can_create
               FROM pg_roles WHERE rolname = $1) r) AS runtime,
          (SELECT count(*) FROM user_profiles)::int AS profiles,
          (SELECT count(*) FROM learning_contexts)::int AS contexts,
          (SELECT count(*) FROM recovery_methods WHERE used_at IS NULL AND revoked_at IS NULL)::int AS active_recovery_codes,
          (SELECT count(*) FROM domain_events)::int AS events,
          (SELECT count(*) FROM audit_events WHERE action = 'recovery_code.redeem_rejected'
                                              AND occurred_at > now() - interval '1 day')::int AS rejected_recoveries_24h`,
  [RUNTIME_ROLE],
);
const latencyMs = Date.now() - t0;

const share = Number(row.bytes) / FREE_LIMIT_BYTES;
if (share >= FAIL)
  failures.push(`database size ${(share * 100).toFixed(1)}% of the Neon Free limit`);
else if (share >= WARN)
  warnings.push(`database size ${(share * 100).toFixed(1)}% of the Neon Free limit`);
else if (share >= NOTICE)
  console.log(`::notice::database size ${(share * 100).toFixed(1)}% of the Neon Free limit`);

const rt = row.runtime;
if (!rt) failures.push(`runtime role ${RUNTIME_ROLE} does not exist`);
else {
  if (!rt.can_login) failures.push(`runtime role ${RUNTIME_ROLE} cannot log in`);
  if (rt.elevated) failures.push(`runtime role ${RUNTIME_ROLE} has elevated privileges`);
  if (!rt.rw) failures.push(`runtime role ${RUNTIME_ROLE} lacks data access to user_profiles`);
  if (rt.can_create)
    failures.push(`runtime role ${RUNTIME_ROLE} can create objects in schema public`);
}

console.log(
  JSON.stringify(
    {
      ok: failures.length === 0,
      latency_ms: latencyMs,
      size_mb: Math.round(Number(row.bytes) / 1048576),
      size_share_of_free_limit: Number(share.toFixed(3)),
      runtime_role: RUNTIME_ROLE,
      counts: {
        profiles: row.profiles,
        contexts: row.contexts,
        active_recovery_codes: row.active_recovery_codes,
        events: row.events,
        rejected_recoveries_24h: row.rejected_recoveries_24h,
      },
      warnings,
      failures,
    },
    null,
    2,
  ),
);
for (const w of warnings) console.log(`::warning::${w}`);
for (const f of failures) console.log(`::error::${f}`);
process.exit(failures.length ? 1 : 0);
