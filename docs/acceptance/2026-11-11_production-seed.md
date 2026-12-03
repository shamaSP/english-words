# Запис: слова Stage 1 у production (Neon `main`)

Дата: 11.11.2026, після рішення власника 11.11.2026 22:22: «на разі зливай і я підтверджую слова».

- Що: службове завантаження пакета `stage1-pilot-batch-001` (`pnpm --filter @ew/content-tools seed:sql --target production`)
  у production-гілку Neon `main` (`br-odd-forest-ba739d1n`), одна транзакція; схема не змінювалась.
- До: 0 `learning_items`, 2 профілі. Після: 185 `learning_items`, 185 `published` версій Stage 1, 10 категорій,
  186 зв'язків із категоріями, 1 `audit_events` (`content.ops_seed_published`, `OPS_SEED_BEFORE_PUBLISHER_TOTP`,
  target `production`, причина з цитатою власника).
- Слова підтвердив власник (замість поштучного перегляду `batch-001.review.md`). Штатна публікація
  (`content_publisher` + TOTP) лишається цільовою для наступних пакетів.
- Перевірку процедури спершу виконано на тестовій гілці — `2026-11-11_home-learn-neon.md`.
