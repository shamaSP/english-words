// Роль застосунку для API (без DDL) + новий випадковий пароль; друкує рядок підключення для неї (лише в stdout для
// наступного кроку workflow, який його маскує). Підключення — роллю-власником з OWNER_DATABASE_URL.
// Env: OWNER_DATABASE_URL, RUNTIME_ROLE (типово ew_runtime), NEW_PASSWORD (hex, генерує workflow).
//
// Чому ew_runtime, а не ew_app: ew_app створено через Neon API, тож її пароль зберігає control plane Neon і
// відновлює його після перезапуску compute — пароль, заданий через SQL `ALTER ROLE`, діяв лише до першого
// засинання compute (05.11.2026: `password authentication failed for user 'ew_app'`). Роль, створена SQL'ом,
// control plane'ом не керується, тож пароль із SQL лишається чинним. Скрипт ідемпотентний: створює роль, якщо її
// немає, і щоразу (пере)видає права лише на дані.
import { neon } from '@neondatabase/serverless';

const { OWNER_DATABASE_URL, RUNTIME_ROLE = 'ew_runtime', NEW_PASSWORD } = process.env;
if (!OWNER_DATABASE_URL || !NEW_PASSWORD) {
  console.error('OWNER_DATABASE_URL and NEW_PASSWORD are required');
  process.exit(2);
}
// Лише безпечні символи: значення вставляються в SQL (DDL не приймає параметри).
if (!/^[a-z_][a-z0-9_]{0,62}$/.test(RUNTIME_ROLE) || !/^[0-9a-f]{32,128}$/.test(NEW_PASSWORD)) {
  console.error('Unexpected role name or password format');
  process.exit(2);
}

const owner = neon(OWNER_DATABASE_URL);
const [ctx] = await owner.query(`SELECT current_user AS owner, current_database() AS db`);
if (!/^[a-z_][a-z0-9_]{0,62}$/.test(ctx.owner) || !/^[a-z_][a-z0-9_]{0,62}$/.test(ctx.db)) {
  console.error('Unexpected owner or database name');
  process.exit(2);
}

const [existing] = await owner.query(`SELECT 1 FROM pg_roles WHERE rolname = $1`, [RUNTIME_ROLE]);
if (!existing) {
  await owner.query(
    `CREATE ROLE ${RUNTIME_ROLE} WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`,
  );
}

const [role] = await owner.query(
  `SELECT rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls AS elevated FROM pg_roles WHERE rolname = $1`,
  [RUNTIME_ROLE],
);
if (role.elevated) {
  console.error(`Role ${RUNTIME_ROLE} has elevated privileges — refusing to use it at runtime`);
  process.exit(2);
}

// Права лише на дані (як у ew_app): таблиці arwd, послідовності rU; службова таблиця міграцій — без доступу.
for (const stmt of [
  `GRANT CONNECT ON DATABASE ${ctx.db} TO ${RUNTIME_ROLE}`,
  `GRANT USAGE ON SCHEMA public TO ${RUNTIME_ROLE}`,
  `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${RUNTIME_ROLE}`,
  `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${RUNTIME_ROLE}`,
  `ALTER DEFAULT PRIVILEGES FOR ROLE ${ctx.owner} IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${RUNTIME_ROLE}`,
  `ALTER DEFAULT PRIVILEGES FOR ROLE ${ctx.owner} IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${RUNTIME_ROLE}`,
  `DO $$ BEGIN IF to_regclass('public.__drizzle_migrations') IS NOT NULL THEN
     REVOKE ALL ON public.__drizzle_migrations FROM ${RUNTIME_ROLE}; END IF; END $$`,
  `ALTER ROLE ${RUNTIME_ROLE} WITH PASSWORD '${NEW_PASSWORD}'`,
]) {
  await owner.query(stmt);
}

const url = new URL(OWNER_DATABASE_URL);
url.username = RUNTIME_ROLE;
url.password = NEW_PASSWORD;
const runtimeUrl = url.toString();

// Перевірка: нова роль підключається, читає й пише дані, не може створювати таблиці.
const app = neon(runtimeUrl);
const [check] = await app.query(
  `SELECT current_user AS who, has_schema_privilege('public', 'CREATE') AS can_create,
          has_table_privilege('user_profiles', 'SELECT,INSERT,UPDATE') AS rw`,
);
if (check.who !== RUNTIME_ROLE || check.can_create || !check.rw) {
  console.error(
    `Runtime role check failed: ${JSON.stringify({ who: check.who, can_create: check.can_create, rw: check.rw })}`,
  );
  process.exit(2);
}
console.error(
  `Runtime role ${RUNTIME_ROLE}: ${existing ? 'password rotated' : 'created'}, grants applied`,
);
process.stdout.write(runtimeUrl);
