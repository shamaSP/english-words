// Arch v1.4 CI-правило: «Drizzle schema changed without migration → fail».
// drizzle-kit generate запускається на тимчасовій копії ./drizzle; якщо він створив нову міграцію —
// src/schema.ts змінено без закоміченої міграції. Робоча тека ./drizzle не змінюється.
import { execFileSync } from 'node:child_process';
import { cpSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
// drizzle-kit приймає лише відносний --out (абсолютний шлях ламається префіксом './').
const rel = '.drift-check';
const tmp = join(root, rel);
rmSync(tmp, { recursive: true, force: true });
try {
  cpSync(join(root, 'drizzle'), tmp, { recursive: true });
  const before = readdirSync(tmp).length;
  // Через node, а не `pnpm exec`: у Windows pnpm — це .cmd, і execFileSync його не знаходить (ENOENT).
  execFileSync(
    process.execPath,
    [
      join(root, 'node_modules/drizzle-kit/bin.cjs'),
      'generate',
      '--dialect',
      'postgresql',
      '--schema',
      './src/schema.ts',
      '--out',
      rel,
      '--name',
      'drift',
    ],
    { cwd: root, stdio: 'inherit' },
  );
  if (readdirSync(tmp).length !== before) {
    console.error('Schema drift: src/schema.ts differs from committed migrations in ./drizzle.');
    console.error(
      'Run `pnpm --filter @ew/db db:generate` and commit the migration (зміна схеми — лише через ADR, Arch v1.4 App E.3).',
    );
    process.exit(1);
  }
  console.log('No schema drift.');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
