import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

export default defineConfig([
  globalIgnores([
    '**/dist',
    '**/node_modules',
    '**/coverage',
    'docs/sources/**',
    '**/dev-dist',
    '**/.wrangler',
    // Робочі копії паралельних сесій
    '.claude/worktrees/**',
    // ADR-0016: нативний Android-проєкт (Capacitor копіює туди свій JS-міст під час sync)
    'apps/android/android/**',
  ]),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['apps/student-web/**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat.recommended],
  },
  {
    files: ['**/*.{js,mjs}'],
    extends: [js.configs.recommended],
    languageOptions: { globals: globals.node },
  },
  {
    // Домен не залежить від runtime (Arch v1.4 §5–8, CLAUDE.md).
    files: ['packages/domain/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                'react',
                'react-*',
                'hono',
                'hono/*',
                'next',
                'next/*',
                'drizzle-orm',
                'drizzle-orm/*',
                '@clerk/*',
                '@neondatabase/*',
              ],
              message:
                'packages/domain must not depend on UI, runtime, DB or auth libraries (Arch v1.4 §5–8).',
            },
          ],
        },
      ],
    },
  },
]);
