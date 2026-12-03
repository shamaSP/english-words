# Приймання: HOME і LEARN на даних сервера (тестова гілка Neon)

Дата: 11.11.2026. Гілка `feat/connect-home-learn`. Рішення власника 11.11.2026 21:49: «Службовий скрипт, спершу тест»,
«HOME + LEARN першими», «цей чат» веде серверну частину.

## Що перевірено

| Перевірка | Результат |
|---|---|
| Службове завантаження Stage 1 (`pnpm --filter @ew/content-tools seed:sql`) на тестову гілку Neon `content-seed-test` (`br-late-base-babb30k8`) | 185 `learning_items`, 185 `published` версій Stage 1, 186 зв'язків із категоріями, 1 запис `audit_events` (`content.ops_seed_published`, `OPS_SEED_BEFORE_PUBLISHER_TOTP`) |
| Повторне застосування того самого SQL | без змін (ідемпотентно) |
| `test/learning.neon.test.ts` (Neon HTTP, ADR-0003): синтетичний учень → progress → next-activity → POST learning-blocks → next-activity → progress | PASS; блок із 5 слів: boy — хлопчик, book — книжка, milk — молоко, gift — подарунок, bike — велосипед; 5 викликів разом 2,4 с |
| Атомарна команда створення блоку на PostgreSQL 18 (Neon) | одна транзакція: CAS `state_version`, блок, 5 item, 5 станів `learning`, події `LEARNING_BLOCK_CREATED` + 5 × `LEARNING_ITEM_INTRODUCED`, idempotency |
| PGlite (CI): ідемпотентність, застаріла версія → 409, паралельне створення → один блок, другий блок при активному → 422, pre_reader без аудіо → 422 без записів, чужий контекст → 404 | PASS (`packages/application/test/learning.test.ts`, `apps/api-worker/test/learning.test.ts`) |

Production (`main` у Neon) **не змінювався**: слова туди — лише після перевірки власником (перегляд `batch-001.review.md`).

## Як повторити

```bash
pnpm --filter @ew/content-tools seed:sql --target test-branch --reason "<причина>" > /tmp/seed.sql
# застосувати /tmp/seed.sql до тестової гілки (Neon SQL editor / psql); рядок підключення — не в git
EW_ACCEPTANCE_DATABASE_URL=<тестова гілка> pnpm --filter @ew/application vitest run test/learning.neon.test.ts
```

## Межі

- Службове завантаження обходить штатну публікацію (`content_publisher` + TOTP, ADR-0006 не реалізовано);
  причина записана в `publish_override_reason` і `audit_events`. Слова мають статус перегляду `needs_review` у
  `source_metadata.review_status_at_seed`.
- Без медіа: піктограми й озвучка — після PR #36. Тому `pre_reader` нових слів не отримує (ТЗ §7.6, потрібне аудіо).
- Покази з ігор і перехід LEARNING → READY_FOR_TEST — зона ігор (`game-evidence-v1`); TESTS — наступний крок.
