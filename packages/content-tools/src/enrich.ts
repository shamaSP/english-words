/**
 * Крок 5 pipeline (Dictionary Data Spec v1.0 §9, §10, §12; ТЗ v1.2 §6.5, §6.8, §24, §30): авторський пакет
 * збагачення → validated staging DTO → валідація → компактна черга перегляду. Офлайн і детерміновано: прив'язка до
 * джерела, нормалізація, ключі й правила валідації не делегуються моделі (§11.1). Нічого не публікує:
 * статус результату — `needs_review` або `blocked` (§8: жоден enriched-запис не стає published без людини).
 */
import type { ExternalCefr, InternalPos, SourceRecord } from './cefrj.ts';

export const ITEM_TYPES = [
  'single_word',
  'action_basic_phrase',
  'chunk_phrasal_verb',
  'pattern',
  'collocation',
  'flexible_phrase',
] as const;
export type ItemType = (typeof ITEM_TYPES)[number];
export type ImageMode = 'direct' | 'scene' | 'none';

/** Рядок авторського пакета (`content/enrichment/<stage>/<batch>.authored.json`). */
export interface AuthoredItem {
  readonly en: string;
  readonly pos?: InternalPos;
  readonly item_type?: ItemType;
  readonly sense: string;
  readonly gloss: string;
  readonly uk: string;
  readonly uk_alt?: readonly string[];
  readonly en_alt?: readonly string[];
  readonly us?: readonly string[];
  readonly cat: readonly string[];
  readonly group: string;
  readonly img: ImageMode;
  readonly icons: readonly string[];
  readonly d: number;
}

export interface AuthoredBatch {
  readonly batch_id: string;
  readonly enrichment_run_id: string;
  readonly enrichment_model: string;
  readonly prompt_version: string;
  readonly taxonomy_version: string;
  readonly stage?: number;
  readonly items: readonly AuthoredItem[];
}

export interface Taxonomy {
  readonly taxonomy_version: string;
  readonly categories: readonly { slug: string; name_uk: string }[];
}

/** ТЗ §24.2: кожен accepted answer має locale і normalization_profile. */
export interface AcceptedAnswer {
  readonly lang: 'en' | 'uk';
  readonly value: string;
  readonly locale: 'en-GB' | 'en-US' | 'uk-UA';
  readonly normalization_profile: typeof NORMALIZATION_PROFILE;
}

export type Severity = 'BLOCK' | 'WARN';
export interface Issue {
  readonly severity: Severity;
  readonly code: string;
  readonly detail?: string;
}

export interface EnrichedItem {
  /** Стабільний ключ кандидата: живе довше за редакцію контенту (Dictionary §15). */
  readonly candidate_key: string;
  readonly item_type: ItemType;
  readonly english_form: string;
  readonly pos: InternalPos;
  readonly sense_key: string;
  readonly gloss_uk: string;
  readonly ukrainian_meaning: string;
  readonly accepted_answers: readonly AcceptedAnswer[];
  readonly learning_stage_required: number;
  /** CEFR джерела, не internal difficulty (Dictionary §9.1); `null` — джерело не дає, не вигадуємо. */
  readonly external_cefr: ExternalCefr | null;
  readonly difficulty_level: number;
  /** Немає валідного джерела частотності — не вигадуємо (Dictionary §5.1). */
  readonly frequency_rank: null;
  readonly categories: readonly string[];
  readonly semantic_group: string;
  readonly image_mode: ImageMode;
  readonly pictogram_queries: readonly string[];
  readonly source_trace: {
    readonly source_dataset: string | null;
    readonly source_version: string | null;
    readonly source_record_key: string | null;
    readonly row_number: number | null;
    readonly batch_id: string;
    readonly enrichment_run_id: string;
    readonly enrichment_model: string;
    readonly prompt_version: string;
  };
  readonly content_status: 'needs_review' | 'blocked';
  readonly issues: readonly Issue[];
}

export const NORMALIZATION_PROFILE = 'typed-v1';

/**
 * ТЗ v1.2 §6.8: Unicode NFC, trim, collapse пробілів, case-folding, нормалізація типографічного/прямого апострофа.
 * Профіль `typed-v1`; той самий профіль має застосовувати перевірка відповідей у домені.
 */
export function normalizeTypedAnswer(input: string): string {
  return input
    .normalize('NFC')
    .replace(/[’‘ʼ`´′]/g, "'")
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

const SLUG = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/;
const slugify = (s: string) =>
  normalizeTypedAnswer(s)
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

/** Запис CEFR-J для форми + POS: точний headword або одна з форм через «/» (Dictionary §9.1). */
export function findSourceRecord(
  records: readonly SourceRecord[],
  form: string,
  pos: InternalPos,
): SourceRecord | null {
  const f = normalizeTypedAnswer(form);
  const hits = records.filter(
    (r) =>
      r.pos === pos &&
      (r.headword_norm === f || r.variant_forms.some((v) => normalizeTypedAnswer(v) === f)),
  );
  return hits.length === 1 ? hits[0] : (hits.find((r) => r.headword_norm === f) ?? null);
}

function acceptedAnswers(a: AuthoredItem): AcceptedAnswer[] {
  const out: AcceptedAnswer[] = [];
  const seen = new Set<string>();
  const add = (lang: AcceptedAnswer['lang'], value: string, locale: AcceptedAnswer['locale']) => {
    const k = `${lang}:${normalizeTypedAnswer(value)}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ lang, value, locale, normalization_profile: NORMALIZATION_PROFILE });
  };
  add('uk', a.uk, 'uk-UA');
  for (const v of a.uk_alt ?? []) add('uk', v, 'uk-UA');
  add('en', a.en, 'en-GB');
  for (const v of a.en_alt ?? []) add('en', v, 'en-GB');
  for (const v of a.us ?? []) add('en', v, 'en-US');
  return out;
}

/**
 * Скільки повних NEW-блоків по 5 можна скласти з одиниць категорії, якщо в одному блоці немає двох одиниць з тієї самої
 * семантичної групи (ТЗ §8.3). Максимальне b: Σ min(розмір групи, b) ≥ 5·b.
 */
export function maxSemanticBlocks(groupSizes: readonly number[], blockSize = 5): number {
  const total = groupSizes.reduce((s, n) => s + n, 0);
  let best = 0;
  for (let b = 1; b * blockSize <= total; b++) {
    if (groupSizes.reduce((s, n) => s + Math.min(n, b), 0) >= blockSize * b) best = b;
  }
  return best;
}

/** ТЗ §30: launch-категорія має ≥ 3 валідні NEW-блоки. */
export const MIN_BLOCKS_PER_CATEGORY = 3;

export interface EnrichResult {
  readonly items: readonly EnrichedItem[];
  readonly report: EnrichReport;
}

export interface EnrichReport {
  readonly batch_id: string;
  readonly taxonomy_version: string;
  readonly items_total: number;
  readonly needs_review: number;
  readonly blocked: number;
  readonly publish_ready: 0;
  readonly missing_pictogram: number;
  readonly missing_audio: number;
  readonly missing_translation: number;
  readonly missing_source: number;
  readonly duplicate_candidates: number;
  readonly answer_collisions: { readonly en: number; readonly uk: number };
  readonly coverage: {
    readonly by_cefr: Readonly<Record<string, number>>;
    readonly by_difficulty: Readonly<Record<string, number>>;
    readonly by_image_mode: Readonly<Record<string, number>>;
    readonly by_category: Readonly<
      Record<
        string,
        { items: number; semantic_groups: number; max_new_blocks: number; launchable: boolean }
      >
    >;
  };
  readonly issues_by_code: Readonly<Record<string, number>>;
}

function count<T>(xs: readonly T[], key: (x: T) => string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const x of xs) out[key(x)] = (out[key(x)] ?? 0) + 1;
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

export function enrichBatch(
  batch: AuthoredBatch,
  taxonomy: Taxonomy,
  records: readonly SourceRecord[],
): EnrichResult {
  const stage = batch.stage ?? 1;
  const categories = new Set(taxonomy.categories.map((c) => c.slug));
  const staged = batch.items.map((a) => {
    const issues: Issue[] = [];
    const pos: InternalPos = a.pos ?? 'noun';
    const itemType: ItemType = a.item_type ?? 'single_word';
    const en = a.en.trim();
    if (!en) issues.push({ severity: 'BLOCK', code: 'missing_english_form' });
    if (!a.uk?.trim()) issues.push({ severity: 'BLOCK', code: 'missing_translation' });
    if (!SLUG.test(a.sense))
      issues.push({ severity: 'BLOCK', code: 'invalid_sense_key', detail: a.sense });
    if (!a.gloss?.trim()) issues.push({ severity: 'BLOCK', code: 'missing_gloss' });
    if (!ITEM_TYPES.includes(itemType))
      issues.push({ severity: 'BLOCK', code: 'invalid_item_type' });
    // Stage 1 — окремі конкретні слова (ТЗ §7.2); single_word обов'язково має sense (Dictionary §12).
    if (stage === 1 && itemType !== 'single_word')
      issues.push({ severity: 'BLOCK', code: 'stage1_requires_single_word' });
    if (!Number.isInteger(a.d) || a.d < 1 || a.d > 4)
      issues.push({ severity: 'BLOCK', code: 'invalid_difficulty', detail: String(a.d) });
    if (!['direct', 'scene', 'none'].includes(a.img))
      issues.push({ severity: 'BLOCK', code: 'invalid_image_mode', detail: a.img });
    if (!a.cat.length) issues.push({ severity: 'BLOCK', code: 'no_category' });
    for (const c of a.cat)
      if (!categories.has(c))
        issues.push({ severity: 'BLOCK', code: 'unknown_category', detail: c });
    if (!SLUG.test(a.group))
      issues.push({ severity: 'BLOCK', code: 'invalid_semantic_group', detail: a.group });
    // Dictionary §10: 2–5 коротких ключів пошуку піктограми.
    if (a.img !== 'none' && (a.icons.length < 1 || a.icons.length > 5))
      issues.push({
        severity: 'WARN',
        code: 'pictogram_queries_count',
        detail: String(a.icons.length),
      });

    const src = findSourceRecord(records, en, pos);
    if (!src) issues.push({ severity: 'WARN', code: 'missing_source_record' });
    else if (!src.external_cefr) issues.push({ severity: 'WARN', code: 'missing_cefr' });
    if (src?.flags.includes('variant_candidates'))
      issues.push({
        severity: 'WARN',
        code: 'source_variant_candidates',
        detail: src.headword_raw,
      });

    const senseKey = `${slugify(en)}.${pos}.${a.sense}`;
    return {
      a,
      issues,
      item: {
        candidate_key: `ew:${batch.batch_id}:${senseKey}`,
        item_type: itemType,
        english_form: en,
        pos,
        sense_key: senseKey,
        gloss_uk: a.gloss.trim(),
        ukrainian_meaning: a.uk.trim(),
        accepted_answers: acceptedAnswers(a),
        learning_stage_required: stage,
        external_cefr: src?.external_cefr ?? null,
        difficulty_level: a.d,
        frequency_rank: null,
        categories: [...a.cat],
        semantic_group: a.group,
        image_mode: a.img,
        pictogram_queries: [...a.icons],
        source_trace: {
          source_dataset: src?.source_dataset ?? null,
          source_version: src?.source_version ?? null,
          source_record_key: src?.source_record_key ?? null,
          row_number: src?.row_number ?? null,
          batch_id: batch.batch_id,
          enrichment_run_id: batch.enrichment_run_id,
          enrichment_model: batch.enrichment_model,
          prompt_version: batch.prompt_version,
        },
      },
    };
  });

  // Дублікат sense (Dictionary §12: однакові english_form + POS + meaning) — BLOCK.
  const bySense = new Map<string, number>();
  for (const s of staged) bySense.set(s.item.sense_key, (bySense.get(s.item.sense_key) ?? 0) + 1);
  let duplicates = 0;
  for (const s of staged)
    if ((bySense.get(s.item.sense_key) ?? 0) > 1) {
      duplicates++;
      s.issues.push({ severity: 'BLOCK', code: 'duplicate_sense', detail: s.item.sense_key });
    }

  // Колізії accepted answers між різними item (Dictionary §12, ТЗ §24.1).
  // - Англійська сторона (EX-06) — BLOCK: дві одиниці стали б взаємозамінними.
  // - Однакове основне українське значення (показ у EX-01/EX-02) — WARN `uk_meaning_collision`: учень не розрізнить
  //   одиниці за підказкою; рішення — у перегляді.
  // - Перетин додаткових українських відповідей (EX-05) — WARN `uk_answer_overlap`: українське слово може покривати
  //   кілька англійських (рука → hand/arm), це допустимо, але має бути свідомим.
  const collisions = { en: 0, uk: 0 };
  const owners = (lang: 'en' | 'uk', primaryOnly: boolean) => {
    const m = new Map<string, Set<number>>();
    staged.forEach((s, i) => {
      const values = primaryOnly
        ? [s.item.ukrainian_meaning]
        : s.item.accepted_answers.filter((x) => x.lang === lang).map((x) => x.value);
      for (const v of values) {
        const k = normalizeTypedAnswer(v);
        m.set(k, (m.get(k) ?? new Set<number>()).add(i));
      }
    });
    return [...m].filter(([, set]) => set.size > 1);
  };
  const flag = (hits: [string, Set<number>][], severity: Severity, code: string) => {
    for (const [value, set] of hits) {
      const forms = [...set].map((i) => staged[i].item.english_form).join(', ');
      for (const i of set)
        staged[i].issues.push({ severity, code, detail: `«${value}»: ${forms}` });
    }
  };
  const en = owners('en', false);
  const ukPrimary = owners('uk', true);
  const primaryKeys = new Set(ukPrimary.map(([k]) => k));
  const ukOverlap = owners('uk', false).filter(([k]) => !primaryKeys.has(k));
  collisions.en = en.length;
  collisions.uk = ukPrimary.length + ukOverlap.length;
  flag(en, 'BLOCK', 'en_answer_collision');
  flag(ukPrimary, 'WARN', 'uk_meaning_collision');
  flag(ukOverlap, 'WARN', 'uk_answer_overlap');

  const items: EnrichedItem[] = staged.map(({ item, issues }) => ({
    ...item,
    content_status: issues.some((i) => i.severity === 'BLOCK') ? 'blocked' : 'needs_review',
    issues,
  }));

  const valid = items.filter((i) => i.content_status === 'needs_review');
  const byCategory: Record<
    string,
    { items: number; semantic_groups: number; max_new_blocks: number; launchable: boolean }
  > = {};
  for (const c of taxonomy.categories) {
    const inCat = valid.filter((i) => i.categories.includes(c.slug));
    const groups = count(inCat, (i) => i.semantic_group);
    const blocks = maxSemanticBlocks(Object.values(groups));
    byCategory[c.slug] = {
      items: inCat.length,
      semantic_groups: Object.keys(groups).length,
      max_new_blocks: blocks,
      launchable: blocks >= MIN_BLOCKS_PER_CATEGORY,
    };
  }

  const allIssues = items.flatMap((i) => i.issues);
  const report: EnrichReport = {
    batch_id: batch.batch_id,
    taxonomy_version: taxonomy.taxonomy_version,
    items_total: items.length,
    needs_review: valid.length,
    blocked: items.length - valid.length,
    // Публікація — лише після рішення людини (Dictionary §8).
    publish_ready: 0,
    // Кроки 6–7 ще не виконано: піктограм і аудіо немає ні в кого.
    missing_pictogram: items.filter((i) => i.image_mode !== 'none').length,
    missing_audio: items.length,
    missing_translation: items.filter((i) => !i.ukrainian_meaning).length,
    missing_source: items.filter((i) => !i.source_trace.source_record_key).length,
    duplicate_candidates: duplicates,
    answer_collisions: collisions,
    coverage: {
      by_cefr: count(items, (i) => i.external_cefr ?? 'none'),
      by_difficulty: count(items, (i) => String(i.difficulty_level)),
      by_image_mode: count(items, (i) => i.image_mode),
      by_category: byCategory,
    },
    issues_by_code: count(allIssues, (i) => `${i.severity}:${i.code}`),
  };
  return { items, report };
}

/** Компактна черга перегляду для людини (Dictionary §9 крок 9, §13; ТЗ §24.5). */
export function reviewQueueMarkdown(r: EnrichResult, taxonomy: Taxonomy): string {
  const name = new Map(taxonomy.categories.map((c) => [c.slug, c.name_uk]));
  const esc = (s: string) => s.replace(/\|/g, '\\|');
  const lines: string[] = [
    `# Черга перегляду: ${r.report.batch_id}`,
    '',
    'Згенеровано `pnpm --filter @ew/content-tools enrich` — не редагувати вручну; правки вносити в `*.authored.json`.',
    'Для кожного рядка: **approve / edit / reject** (Dictionary §9 крок 9). Перевірити: значення відповідає саме цьому',
    'sense; інші українські відповіді — лише еквіваленти того самого значення (ТЗ §24.1); семантична група; складність.',
    '',
    `Усього: ${r.report.items_total} · до перегляду: ${r.report.needs_review} · заблоковано: ${r.report.blocked}`,
    '',
    '## Категорії',
    '',
    '| Категорія | Одиниць | Семантичних груп | Повних NEW-блоків | Можна вмикати (≥ 3 блоки) |',
    '|---|---|---|---|---|',
    ...taxonomy.categories.map((c) => {
      const v = r.report.coverage.by_category[c.slug];
      return `| ${c.name_uk} (\`${c.slug}\`) | ${v.items} | ${v.semantic_groups} | ${v.max_new_blocks} | ${v.launchable ? 'так' : '**ні**'} |`;
    }),
  ];
  for (const c of taxonomy.categories) {
    const rows = r.items.filter((i) => i.categories[0] === c.slug);
    if (!rows.length) continue;
    lines.push(
      '',
      `## ${name.get(c.slug)}`,
      '',
      '| EN | Значення | Інші відповіді UA | Інші відповіді EN | Пояснення | Група | Зобр. | Скл. | CEFR | Позначки |',
      '|---|---|---|---|---|---|---|---|---|---|',
    );
    for (const i of rows) {
      const ua = i.accepted_answers
        .filter((x) => x.lang === 'uk')
        .slice(1)
        .map((x) => x.value);
      const en = i.accepted_answers
        .filter((x) => x.lang === 'en')
        .slice(1)
        .map((x) => (x.locale === 'en-US' ? `${x.value} (US)` : x.value));
      const flags = i.issues.map(
        (x) => `${x.severity === 'BLOCK' ? '⛔' : '⚠'} ${x.code}${x.detail ? `: ${x.detail}` : ''}`,
      );
      lines.push(
        `| **${esc(i.english_form)}** | ${esc(i.ukrainian_meaning)} | ${esc(ua.join(', '))} | ${esc(en.join(', '))} | ${esc(i.gloss_uk)} | ${i.semantic_group} | ${i.image_mode} | ${i.difficulty_level} | ${i.external_cefr ?? '—'} | ${esc(flags.join('; '))} |`,
      );
    }
  }
  return lines.join('\n') + '\n';
}
