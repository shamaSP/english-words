import { defineConfig } from 'drizzle-kit';

// Arch v1.4 §20 (рядок 583): міграції в Git у packages/db/drizzle; без production `drizzle push`.
// DATABASE_URL задається лише в захищеному середовищі (GitHub environment), ніколи в git/VITE_*/логах.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema.ts',
  out: './drizzle',
  ...(process.env.DATABASE_URL ? { dbCredentials: { url: process.env.DATABASE_URL } } : {}),
});
