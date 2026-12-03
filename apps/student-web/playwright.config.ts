/**
 * Наскрізний тест прототипу /demo (план 2.2, оцінка 02.12): збірка `vite build` + `vite preview`, телефон 390×844.
 * Локально: `PLAYWRIGHT_BROWSERS_PATH=<шлях> pnpm --filter @ew/student-web e2e`; у CI браузер ставить
 * `playwright install --with-deps chromium`.
 */
import { defineConfig, devices } from '@playwright/test';

const PORT = 4179;

export default defineConfig({
  testDir: 'e2e',
  timeout: Number(process.env.E2E_TIMEOUT ?? 6 * 60_000),
  expect: { timeout: 10_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: {
    ...devices['Pixel 7'],
    viewport: { width: 390, height: 844 },
    baseURL: `http://127.0.0.1:${PORT}`,
    reducedMotion: 'reduce',
    actionTimeout: 5_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: `pnpm exec vite preview --port ${PORT} --strictPort --host 127.0.0.1`,
    url: `http://127.0.0.1:${PORT}/demo`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
