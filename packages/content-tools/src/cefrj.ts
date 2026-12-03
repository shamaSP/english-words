/**
 * Імпорт CEFR-J Vocabulary Profile 1.5 — кроки 1–3 і 11 pipeline Dictionary Data Spec v1.0 §9 (Source pin → Parse →
 * Deterministic upsert keys → Report) за правилами §9.1. Офлайн, детерміновано, без LLM (§10: нормалізація, source keys
 * і mapping не делегуються моделі). Нічого не публікує: результат — source-backed кандидати для наступних кроків.
 */

export const CEFRJ_SOURCE = { dataset: 'cefrj-vocabulary-profile', version: '1.5' } as const;
export const CEFRJ_HEADER = [
  'headword',
  'pos',
  'CEFR',
  'CoreInventory 1',
  'CoreInventory 2',
  'Threshold',
] as const;

/**
 * Внутрішній контрольований enum POS (§9.1). Спеціальні граматичні форми (be/do/have) мапляться на `verb`, але
 * позначаються `grammar_special`: їх не колапсувати автоматично (§9.1). Невідомий POS не вгадується — `null` + flag.
 */
export const POS_MAP: Readonly<Record<string, { pos: InternalPos; grammarSpecial?: true }>> = {
  noun: { pos: 'noun' },
  verb: { pos: 'verb' },
  adjective: { pos: 'adjective' },
  adverb: { pos: 'adverb' },
  pronoun: { pos: 'pronoun' },
  preposition: { pos: 'preposition' },
  determiner: { pos: 'determiner' },
  conjunction: { pos: 'conjunction' },
  number: { pos: 'numeral' },
  interjection: { pos: 'interjection' },
  'modal auxiliary': { pos: 'modal_verb' },
  'be-verb': { pos: 'verb', grammarSpecial: true },
  'do-verb': { pos: 'verb', grammarSpecial: true },
  'have-verb': { pos: 'verb', grammarSpecial: true },
  'infinitive-to': { pos: 'particle', grammarSpecial: true },
};
export type InternalPos =
  | 'noun'
  | 'verb'
  | 'adjective'
  | 'adverb'
  | 'pronoun'
  | 'preposition'
  | 'determiner'
  | 'conjunction'
  | 'numeral'
  | 'interjection'
  | 'modal_verb'
  | 'particle';

export type ExternalCefr = 'A1' | 'A2' | 'B1' | 'B2';
const CEFR = new Set<string>(['A1', 'A2', 'B1', 'B2']);

export type ReviewFlag =
  'unknown_pos' | 'unknown_cefr' | 'variant_candidates' | 'grammar_special' | 'empty_headword';

export interface SourceRecord {
  readonly source_dataset: string;
  readonly source_version: string;
  /** Стабільний ключ deterministic upsert (§9 крок 3): незмінний між повторними імпортами того самого файлу. */
  readonly source_record_key: string;
  readonly row_number: number;
  /** Сирий рядок без змін (§9 крок 2). */
  readonly raw: Readonly<Record<(typeof CEFRJ_HEADER)[number], string>>;
  readonly headword_raw: string;
  /** NFC, обрізані пробіли, нижній регістр — лише для зіставлення; оригінал не втрачається. */
  readonly headword_norm: string;
  /** Форми через «/» — кандидати у варіанти, не окремі item (§9.1). Рішення — review. */
  readonly variant_forms: readonly string[];
  readonly pos: InternalPos | null;
  /** CEFR джерела — не internal difficulty (§9.1). */
  readonly external_cefr: ExternalCefr | null;
  /** Сирі мітки тем — лише seed для mapping table, не наша taxonomy (§9.1). */
  readonly topic_seeds: readonly string[];
  readonly flags: readonly ReviewFlag[];
}

export interface ImportReport {
  readonly source_dataset: string;
  readonly source_version: string;
  readonly rows: number;
  readonly by_cefr: Readonly<Record<string, number>>;
  readonly by_pos: Readonly<Record<string, number>>;
  readonly flags: Readonly<Record<string, number>>;
  readonly errors: readonly string[];
}

/** RFC 4180 CSV: лапки, коми й переноси всередині лапок, `""` як екранування. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ''));
}

const norm = (s: string) => s.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

export function importCefrj(text: string): { records: SourceRecord[]; report: ImportReport } {
  const rows = parseCsv(text);
  const errors: string[] = [];
  const header = rows[0] ?? [];
  if (header.join('|') !== CEFRJ_HEADER.join('|'))
    errors.push(`Unexpected header: ${header.join(',')}`);

  const records: SourceRecord[] = [];
  const keys = new Set<string>();
  const byCefr: Record<string, number> = {};
  const byPos: Record<string, number> = {};
  const flagCount: Record<string, number> = {};

  rows.slice(1).forEach((cells, idx) => {
    const rowNumber = idx + 2; // 1 — заголовок
    if (cells.length !== CEFRJ_HEADER.length) {
      errors.push(`Row ${rowNumber}: expected ${CEFRJ_HEADER.length} fields, got ${cells.length}`);
      return;
    }
    const raw = Object.fromEntries(
      CEFRJ_HEADER.map((h, i) => [h, cells[i]]),
    ) as SourceRecord['raw'];
    const flags: ReviewFlag[] = [];
    const headwordRaw = raw.headword;
    if (!headwordRaw.trim()) flags.push('empty_headword');
    const forms = headwordRaw
      .split('/')
      .map((f) => f.trim())
      .filter(Boolean);
    if (forms.length > 1) flags.push('variant_candidates');
    const mapped = POS_MAP[raw.pos.trim()];
    if (!mapped) flags.push('unknown_pos');
    if (mapped?.grammarSpecial) flags.push('grammar_special');
    const cefr = CEFR.has(raw.CEFR.trim()) ? (raw.CEFR.trim() as ExternalCefr) : null;
    if (!cefr) flags.push('unknown_cefr');

    const key = `${CEFRJ_SOURCE.dataset}@${CEFRJ_SOURCE.version}:${headwordRaw}|${raw.pos}`;
    if (keys.has(key)) {
      errors.push(`Row ${rowNumber}: duplicate source_record_key ${key}`);
      return;
    }
    keys.add(key);
    const topics = [raw['CoreInventory 1'], raw['CoreInventory 2'], raw.Threshold]
      .map((t) => t.trim())
      .filter(Boolean);
    records.push({
      source_dataset: CEFRJ_SOURCE.dataset,
      source_version: CEFRJ_SOURCE.version,
      source_record_key: key,
      row_number: rowNumber,
      raw,
      headword_raw: headwordRaw,
      headword_norm: norm(forms[0] ?? headwordRaw),
      variant_forms: forms.length > 1 ? forms : [],
      pos: mapped?.pos ?? null,
      external_cefr: cefr,
      topic_seeds: [...new Set(topics)],
      flags,
    });
    byCefr[cefr ?? 'unknown'] = (byCefr[cefr ?? 'unknown'] ?? 0) + 1;
    byPos[mapped?.pos ?? 'unknown'] = (byPos[mapped?.pos ?? 'unknown'] ?? 0) + 1;
    for (const f of flags) flagCount[f] = (flagCount[f] ?? 0) + 1;
  });

  return {
    records,
    report: {
      source_dataset: CEFRJ_SOURCE.dataset,
      source_version: CEFRJ_SOURCE.version,
      rows: records.length,
      by_cefr: byCefr,
      by_pos: byPos,
      flags: flagCount,
      errors,
    },
  };
}
