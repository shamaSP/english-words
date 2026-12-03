/**
 * Спільний content preflight, модель помилок, правила дистракторів і viewport-перевірка.
 *
 * Джерела (Shared Runtime & Content Contract v1.0):
 * - §2: гра працює з LearningItem конкретного sense; обов'язкові learning_item_id, sense_id, EN/UA display-form,
 *   accepted forms; pictogram_id і audio_asset_id — MAY; нормалізація — versioned normalization profile.
 * - §3: fail-fast — жодна гра не входить в ACTIVE gameplay з неоднозначним або неповним пакетом; пакет замінюється
 *   до створення attempt_id; runtime LLM/NLP не «виправляє» контент.
 * - §3.3: коди помилок.
 * - §4: distractor не може бути correct sense, accepted form поточного sense, допустимим синонімом, дублем
 *   іншого distractor або тією самою піктограмою; для modality = pictogram потрібен pictogram_id.
 *   «Синонім» визначає контент, а не runtime: ТЗ v1.2 §6.5 — `accepted_answers` = допустимі переклади/синоніми/
 *   словоформи; ТЗ §24 — система не розширює їх LLM-синонімами. Тому дві одиниці взаємозамінні, якщо мають спільну
 *   нормалізовану форму (display або accepted) хоча б в одній мові.
 * - GAME-01 Catch Spec v1.5 §2.1–2.2: перелік перевірок пакета; помилка гри — `CATCH_INPUT_NOT_READY` із reason codes.
 * - §10: proportional contain-scale, minPlayScale задає специфікація гри; нижче — VIEWPORT_BLOCKED, не FAILED.
 *
 * Клієнтська перевірка вимірювання тексту (§3.2, LAYOUT_NOT_ELIGIBLE) потребує завантаженого шрифту й живе в застосунку.
 */

export const NORMALIZATION_PROFILE = 'typed-v1';

/**
 * Профіль `typed-v1` (ТЗ v1.2 §6.8): NFC, типографічні апострофи → ', trim, стиснення пробілів, lower case.
 * Має збігатися з `normalizeTypedAnswer` у `@ew/content-tools` — перевіряється тестом.
 */
export function normalizeForm(input: string): string {
  return input
    .normalize('NFC')
    .replace(/[’‘ʼ`´′]/g, "'")
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export interface AcceptedForm {
  readonly lang: 'en' | 'uk';
  readonly value: string;
}

/** Ігрова проєкція LearningItem (Shared §2). */
export interface GameContentItem {
  readonly learning_item_id: string;
  readonly sense_id: string;
  readonly english_display_form: string;
  readonly ukrainian_display_form: string;
  readonly accepted_forms: readonly AcceptedForm[];
  readonly pictogram_id: string | null;
  readonly audio_asset_id: string | null;
}

/** Специфічні reason codes Shared §3.3. Інших кодів runtime не вводить. */
export type PreflightReason =
  | 'CONTENT_AMBIGUOUS'
  | 'DISTRACTOR_POOL_INSUFFICIENT'
  | 'ASSET_NOT_READY'
  | 'LAYOUT_NOT_ELIGIBLE'
  | 'VIEWPORT_NOT_ELIGIBLE';

/** Назви перевірок за переліком Catch §2.2 / Shared §3.1 — для діагностики, не нові коди помилок. */
export type PreflightCheck =
  | 'item_count'
  | 'unique_learning_item_id'
  | 'unique_sense_id'
  | 'display_forms_present'
  | 'cross_sense_conflict'
  | 'asset_present';

export interface PreflightIssue {
  readonly check: PreflightCheck;
  /**
   * Специфічний код §3.3, якщо він є. `null` — структурна проблема пакета (кількість, унікальність, порожні форми):
   * окремого коду в §3.3 для неї немає, її покриває загальний код пакета («загальна помилка пакета»).
   */
  readonly reason: PreflightReason | null;
  readonly detail: string;
  readonly learning_item_ids: readonly string[];
}

export type PreflightResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      /** `LEARN_GAME_INPUT_NOT_READY` (Shared §3.3) або код гри, напр. `CATCH_INPUT_NOT_READY` (Catch §2.2). */
      readonly code: string;
      /** Лише специфічні коди §3.3, відсортовані; порожньо, якщо проблеми лише структурні. */
      readonly reason_codes: readonly PreflightReason[];
      readonly issues: readonly PreflightIssue[];
    };

export interface PackageRequirements {
  /** Скільки item вимагає гра: точна кількість (Catch — 5) або мінімум (ADR-0009 §5: Lane Runner ≥ 5). */
  readonly count: { readonly exact: number } | { readonly min: number };
  readonly requirePictogram?: boolean;
  readonly requireAudio?: boolean;
  /** Код помилки гри; за замовчуванням спільний `LEARN_GAME_INPUT_NOT_READY`. */
  readonly errorCode?: string;
}

const formsOf = (item: GameContentItem, lang: 'en' | 'uk'): Set<string> => {
  const display = lang === 'en' ? item.english_display_form : item.ukrainian_display_form;
  const set = new Set([normalizeForm(display)]);
  for (const f of item.accepted_forms) if (f.lang === lang) set.add(normalizeForm(f.value));
  return set;
};

/** Пакет, що проходить preflight, або структурована помилка (Shared §3.1, §3.3). Порядок issues детермінований. */
export function preflightContentPackage(
  items: readonly GameContentItem[],
  requirements: PackageRequirements,
): PreflightResult {
  const issues: PreflightIssue[] = [];
  const add = (
    check: PreflightCheck,
    reason: PreflightReason | null,
    detail: string,
    ids: string[],
  ) => issues.push({ check, reason, detail, learning_item_ids: ids });

  const { count } = requirements;
  if ('exact' in count ? items.length !== count.exact : items.length < count.min) {
    const expected = 'exact' in count ? `${count.exact}` : `≥ ${count.min}`;
    add('item_count', null, `item count ${items.length}, expected ${expected}`, []);
  }

  const seenItems = new Set<string>();
  const senseOwners = new Map<string, string>();
  for (const item of items) {
    const id = item.learning_item_id;
    if (!id) add('unique_learning_item_id', null, 'missing learning_item_id', []);
    else if (seenItems.has(id))
      add('unique_learning_item_id', null, `duplicate learning_item_id ${id}`, [id]);
    if (id) seenItems.add(id);
    if (!item.sense_id) {
      add('unique_sense_id', null, 'missing sense_id', id ? [id] : []);
    } else {
      const owner = senseOwners.get(item.sense_id);
      if (owner !== undefined)
        add('unique_sense_id', null, `duplicate sense_id ${item.sense_id}`, [owner, id]);
      else senseOwners.set(item.sense_id, id);
    }
    if (!normalizeForm(item.english_display_form) || !normalizeForm(item.ukrainian_display_form)) {
      add('display_forms_present', null, 'missing canonical EN/UA display form', [id]);
    }
    if (requirements.requirePictogram && !item.pictogram_id) {
      add('asset_present', 'ASSET_NOT_READY', 'pictogram_id required', [id]);
    }
    if (requirements.requireAudio && !item.audio_asset_id) {
      add('asset_present', 'ASSET_NOT_READY', 'audio_asset_id required', [id]);
    }
  }

  // Видима correct answer одного item не може бути допустимою відповіддю для іншого активного sense (Shared §3.1).
  // Це покриває й Catch §2.2: унікальні EN display-form і однозначні UA target display-form у межах набору.
  // Умову Catch «якщо без додаткового контексту можуть означати різне» не перевіряємо: поля контексту в пакеті немає,
  // тож збіг UA-форм завжди відхиляється, а оркестратор замінює item (строгіше, не м'якше за специфікацію).
  for (const a of items) {
    for (const b of items) {
      if (a === b) continue;
      for (const lang of ['en', 'uk'] as const) {
        const visible = normalizeForm(
          lang === 'en' ? a.english_display_form : a.ukrainian_display_form,
        );
        if (visible && formsOf(b, lang).has(visible)) {
          add(
            'cross_sense_conflict',
            'CONTENT_AMBIGUOUS',
            `${lang} «${visible}» is also accepted for another sense`,
            [a.learning_item_id, b.learning_item_id],
          );
        }
      }
    }
  }

  if (issues.length === 0) return { ok: true };
  const reason_codes = [...new Set(issues.flatMap((i) => (i.reason ? [i.reason] : [])))].sort();
  return {
    ok: false,
    code: requirements.errorCode ?? 'LEARN_GAME_INPUT_NOT_READY',
    reason_codes,
    issues,
  };
}

export type DistractorModality = 'text_en' | 'text_uk' | 'pictogram';

/**
 * Чи може `candidate` бути дистрактором для `target` у даній modality (Shared §4). Дублі між самими дистракторами
 * відсікає вибір (див. `filterDistractorPool`). Випадковий вибір — лише після цього фільтра.
 */
export function isEligibleDistractor(
  target: GameContentItem,
  candidate: GameContentItem,
  modality: DistractorModality,
): boolean {
  if (
    candidate.sense_id === target.sense_id ||
    candidate.learning_item_id === target.learning_item_id
  )
    return false;
  if (modality === 'pictogram') {
    if (!candidate.pictogram_id || candidate.pictogram_id === target.pictogram_id) return false;
  }
  // Синонім / accepted form: будь-який спільний нормалізований варіант у будь-якій мові робить пару взаємозамінною.
  for (const lang of ['en', 'uk'] as const) {
    const t = formsOf(target, lang);
    for (const f of formsOf(candidate, lang)) if (t.has(f)) return false;
  }
  return true;
}

/**
 * Відфільтрований пул без семантичних колізій і дублів видимої форми (порядок входу зберігається).
 * Якщо результат коротший за `needed` — DISTRACTOR_POOL_INSUFFICIENT.
 */
export function filterDistractorPool(
  target: GameContentItem,
  pool: readonly GameContentItem[],
  modality: DistractorModality,
  needed: number,
):
  | { ok: true; candidates: GameContentItem[] }
  | { ok: false; reason: 'DISTRACTOR_POOL_INSUFFICIENT' } {
  const visibleKey = (c: GameContentItem): string =>
    modality === 'pictogram'
      ? `p:${c.pictogram_id}`
      : modality === 'text_en'
        ? `en:${normalizeForm(c.english_display_form)}`
        : `uk:${normalizeForm(c.ukrainian_display_form)}`;
  const seenVisible = new Set<string>();
  const seenSense = new Set<string>();
  const candidates: GameContentItem[] = [];
  for (const c of pool) {
    if (!isEligibleDistractor(target, c, modality)) continue;
    const key = visibleKey(c);
    if (seenVisible.has(key) || seenSense.has(c.sense_id)) continue;
    seenVisible.add(key);
    seenSense.add(c.sense_id);
    candidates.push(c);
  }
  return candidates.length >= needed
    ? { ok: true, candidates }
    : { ok: false, reason: 'DISTRACTOR_POOL_INSUFFICIENT' };
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** Proportional contain-scale сцени у viewport (Shared §10; без stretch і crop). */
export function containScale(viewport: Size, scene: Size): number {
  if (!(scene.width > 0 && scene.height > 0)) throw new RangeError('scene size must be positive');
  return Math.min(
    Math.max(viewport.width, 0) / scene.width,
    Math.max(viewport.height, 0) / scene.height,
  );
}

/** `VIEWPORT_NOT_ELIGIBLE`, якщо масштаб нижчий за minPlayScale конкретної гри (Shared §10, §3.3). */
export function viewportEligibility(
  viewport: Size,
  scene: Size,
  minPlayScale: number,
): { ok: true; scale: number } | { ok: false; scale: number; reason: 'VIEWPORT_NOT_ELIGIBLE' } {
  const scale = containScale(viewport, scene);
  return scale >= minPlayScale
    ? { ok: true, scale }
    : { ok: false, scale, reason: 'VIEWPORT_NOT_ELIGIBLE' };
}
