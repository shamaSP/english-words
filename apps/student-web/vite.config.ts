/// <reference types="vitest/config" />
import { createReadStream, cpSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath } from 'node:url';
import { demoDbPlugin } from './demo-db-plugin';

/**
 * Медіа словника (піктограми, озвучка) — статика `/media/…` за точним хешем (ADR-0005, Arch v1.6 §5).
 * Джерело — `content/assets` (крок 6–7 pipeline); у реліз іде ЛИШЕ те, що є в `media-manifest.json`
 * (схвалене людиною; `pnpm assets:audit` перевіряє sha256 кожного файлу в dist).
 */
function mediaFromContent(): Plugin {
  const manifestPath = resolve(__dirname, 'media-manifest.json');
  const read = () =>
    JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      source?: string;
      assets: { path: string }[];
    };
  const sourceDir = () => resolve(__dirname, '../..', read().source ?? 'content/assets');
  let outDir = resolve(__dirname, 'dist');
  return {
    name: 'media-from-content',
    configResolved(c) {
      outDir = resolve(c.root, c.build.outDir);
    },
    configureServer(server) {
      const allowed = new Set(read().assets.map((a) => `/${a.path}`));
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? '').split('?')[0]!;
        if (!allowed.has(url)) return next();
        res.setHeader('Content-Type', url.endsWith('.svg') ? 'image/svg+xml' : 'audio/mpeg');
        createReadStream(join(sourceDir(), url)).pipe(res);
      });
    },
    closeBundle() {
      const src = sourceDir();
      for (const { path } of read().assets) {
        const from = join(src, path);
        if (!existsSync(from)) throw new Error(`media-from-content: немає файлу ${path}`);
        const to = join(outDir, path);
        mkdirSync(dirname(to), { recursive: true });
        cpSync(from, to);
      }
    },
  };
}

/**
 * Швидкість завантаження (власник 26.11): сцена HOME (земля + дерево) починає вантажитись одразу з HTML,
 * паралельно з JS, а не після нього. Лише варіант для поточної ширини (той самий брейкпоінт, що WIDE).
 */
function preloadHomeScene(): Plugin {
  return {
    name: 'preload-home-scene',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        const files = Object.keys(ctx.bundle ?? {});
        const pick = (part: string) => files.find((f) => f.includes(part) && f.endsWith('.svg'));
        const tags = [
          ['home-mobile-scene-land', '(max-width: 719.98px)'],
          ['home-mobile-scene-crown', '(max-width: 719.98px)'],
          ['home-mobile-scene-front', '(max-width: 719.98px)'],
          ['home-desktop-scene-land', '(min-width: 720px)'],
          ['home-desktop-scene-crown', '(min-width: 720px)'],
          ['home-desktop-scene-front', '(min-width: 720px)'],
        ].flatMap(([part, media]) => {
          const f = pick(part!);
          return f
            ? [
                {
                  tag: 'link',
                  attrs: {
                    rel: 'preload',
                    as: 'image',
                    href: `/${f}`,
                    media,
                    fetchpriority: 'high',
                  },
                  injectTo: 'head' as const,
                },
              ]
            : [];
        });
        return tags;
      },
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    preloadHomeScene(),
    mediaFromContent(),
    demoDbPlugin(fileURLToPath(new URL('../..', import.meta.url))),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'Вивчення англійських слів',
        short_name: 'EnglishWords',
        lang: 'uk',
        display: 'standalone',
        start_url: '/',
        background_color: '#ffffff',
        theme_color: '#1733c6', // --ink-primary (виміряно з PNG 11.11.2026)
        // Листок «Вчити» — той самий, що на значку Android (scripts/site-icons.mjs).
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: '/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      // Прототип /demo (PGlite, кілька МБ) не кешується наперед: лише за запитом.
      workbox: {
        globIgnores: [
          '**/DemoApp-*.js',
          '**/pglite*',
          '**/*.wasm',
          '**/*.data',
          '**/*.tgz',
          '**/_virtual_ew-demo-*',
        ],
      },
    }),
  ],
  optimizeDeps: { exclude: ['@electric-sql/pglite'] },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/setupTests.ts',
    // e2e/ — Playwright (`pnpm e2e`), не Vitest.
    include: ['src/**/*.test.{ts,tsx}'],
    // DS-08 (D-38): рукописний штрих важчий у jsdom; повні потоки LEARN на CI йдуть ~4 с при ліміті 5 с.
    testTimeout: 10000,
  },
});
