# content-tools

Локальний (офлайн) pipeline контенту: імпорт CEFR-J v1.5 → Lexeme/Sense/LearningItem → збагачення
(українські значення, accepted answers) → SVG-піктограми → TTS (локально, Piper) → валідація →
review → immutable publish + asset manifest з SHA-256.

- Джерела: Dictionary Data Spec v1.0; v1.6 §5 (медіа, ліміти 20 000 файлів / 25 MiB).
- Нічого з цього не виконується в runtime для учня.
- Статус: є `asset-audit` — аудит статичного білда перед релізом (перенесено v1.6 `scripts/check_assets.py`, ті самі правила), 11 тестів.
  `cefrj` — кроки 1–3 і 11 pipeline (Dictionary §9, §9.1): зафіксований CEFR-J 1.5 (`content/sources/cefrj-1.5`, SHA-256),
  парсинг без втрати сирого рядка, стабільні `source_record_key`, POS → внутрішній enum, прапорці для review, звіт.
  Запуск: `pnpm --filter @ew/content-tools import:cefrj [--out …] [--report …]`.
  `enrich` — кроки 5, 8, 9 і 11 (Dictionary §9, §10, §12; ТЗ §24, §30): авторський пакет збагачення
  (`content/enrichment/<stage>/<batch>.authored.json`) → прив'язка кожного рядка до запису CEFR-J (CEFR лише з джерела,
  не вигадується) → staging DTO (`*.enriched.json`, статус `needs_review`/`blocked`, ніколи не `published`) → звіт
  (`*.report.json`: лічильники §12, покриття за CEFR/складністю/категоріями, кількість повних NEW-блоків після
  семантичного фільтра ТЗ §8.3/§30) → компактна черга перегляду для людини (`*.review.md`).
  Запуск: `pnpm --filter @ew/content-tools enrich [--batch …]`; `enrich:check` — лише перевірка актуальності.
  Згенеровані файли не правити вручну — правки вносити в `*.authored.json`.
  Відображення на схему: проміжні статуси pipeline (imported → enriched → needs_review) живуть у файлах репозиторію;
  у БД (Arch App E) потрапляє вже `draft` → `in_review` → `published` (`learning_item_versions`), фізичні назви
  Dictionary §5 адаптовано до App E (Dictionary §5 це дозволяє).
  `media` — кроки 6–7 (+ звіт) для пакета (Dictionary §6, §7, §9, §16): pen-піктограми у стилі DS §9A (`pen-cli`,
  специфікації `content/pictograms/pen/*.ts`, `pen-catalog-v1`: відсутня піктограма → `missing_custom_required`,
  без placeholder), план TTS en-GB / en-US / uk-UA з дедуплікацією за `text_hash` і явними наголосами
  (`uk-stress.json`), звіт медіа (`*.media.json`) і маніфест assets (`*.assets.json`, формат asset-audit).
  Синтез — `scripts/gemini_tts.py` через Gemini API TTS (workflow `tts-gemini.yml`; голос і QA —
  `content/enrichment/stage1/AUDIO_QA.md`).
  `media:check` — перевірка актуальності; `media review` — HTML-сторінка перегляду медіа (не в git).
  Publish у БД (крок 10) — не створено.
- `media approve --by … --quote … --from <стан сторінки перегляду>` — поштучне схвалення медіа: схвалюються лише файли,
  позначені «добре» (і ніде «погано»); прив'язка до sha256.
- `media:seed-sql --target <test-branch|production> --reason …` — службове прив'язування СХВАЛЕНОГО медіа до версій,
  завантажених `seed:sql` (ті самі `seedIds()`); `content_assets` + `learning_item_version_assets`
  (`image_primary`, `audio`, `ukrainian_audio`) + `audit_events`. Неперевірене медіа в production — заборонено.
- `voicing <queue-sql|plan|review|approve|report|attach-sql>` — черга озвучення (ERRATA E-37): вивантаження слів без звуку,
  план для `gemini_tts.py`, прослуховування, схвалення і — після Deploy — прив'язка звуку за написанням (замінює Piper).
  До бази не підключається: лише друкує SQL. Плани — `content/enrichment/voicing/`.
- `revise:sql --target … --manifest content/revisions/<file>.json` — виправлення перекладу вже опублікованого слова:
  нова версія `published`, стара → `deprecated` (опубліковане незмінне, PROJECT_BRIEF §8 п. 7); категорії, шаблони
  й медіа копіюються, **крім `ukrainian_audio`** (промовляє старий переклад). Workflow «Content revise» (спершу
  dry run). ⚠ `media:seed-sql` прив'язує медіа до версії 1 (`seedIds()`): нову українську озвучку для виправлених слів
  прив'язувати до чинної опублікованої версії.
