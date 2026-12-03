
`media-manifest.json` — маніфест опублікованих медіа (`asset_id`, `path`, `sha256`, `license`), який перевіряє `pnpm assets:audit`
перед релізом (ADR-0005). Поки контенту немає — порожній; згенерує `content-tools` у фазі 3.

## Перший запуск (ТЗ §3, §7.6.1, §22)
`src/onboarding`: вхід/реєстрація (headless-хуки Clerk за `AuthPort`, без готових компонентів Clerk — DS §5) →
`POST /api/v1/me` → literacy check (3 + 3 нейтральні латинські рядки) → `POST /api/v1/contexts/self` → «готово».
Write-команди мають `Idempotency-Key`; повтор після помилки — той самий ключ (§22.2).
Перегляд екранів без Clerk: `/__ui-kit/screens?s=auth|profile|profile-error|literacy|ready|teacher`.
