# Spike C — статичні ассети на Cloudflare

Arch v1.6 MIGRATION_GATES «Spike C»; gates V16-01, V16-06. Звіт — `docs/acceptance/2026-11-05_spike-c.md`, рішення — ADR-0005.

- `scripts/make-release.mjs r1|r2|r3-bad` — синтетичний реліз у `dist/` + `out/<release>/{manifest.json,required.txt}`.
- `scripts/run-edge.mjs r1|r2|rollback` — перевірки на розгорнутому Worker'і (`SPIKE_URL`, `TAIL_FILE`, `SPIKE_MODE`).
- `wrangler.edge.jsonc` — як у продакшні (SPA-режим платформи); `wrangler.edge-fallback.jsonc` — ADR-0005.
- Запуск: пуш у `spike/**` (workflow **Spike C**, environment `spike`). Локально: `wrangler dev -c <config>` (без tail).
