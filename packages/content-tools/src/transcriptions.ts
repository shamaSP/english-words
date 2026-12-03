/**
 * Транскрипція слова для картки знайомства (02_LEARN: слово → транскрипція → переклад; ТЗ v1.2 EC-WORD-013).
 *
 * Схема Arch v1.4 App E не має окремої колонки транскрипції, тож вона живе в `learning_item_versions.source_metadata`
 * (поряд із `gloss_uk`) — без зміни DDL. Транскрипція не змінює того, що учень вивчає чи як його оцінюють (відповіді,
 * дистрактори, FSRS), тож нова версія слова не потрібна — за аналогією з медіа (N-33) і `assessment_eligible` (D-31).
 *
 * Джерело — `content/enrichment/stage1/*.transcriptions.json` (`transcriptions-v1`: en-GB, широка IPA, ключ —
 * `english_form`). З 26.11 (власник: «перевірити з словниками, а не вигадувати») транскрипції — лише зі словників
 * Britfone (MIT) і Wiktionary (CC BY-SA), з джерелом для кожного слова; слово без словникової транскрипції її не має
 * (CONFLICTS N-43). Омографи з різною вимовою — у полі `senses` (ключ — `sense_key`).
 *
 * SQL ідемпотентний: змінює лише рядки, де транскрипції ще немає або вона інша; пише `audit_events` з причиною.
 */
import { createHash } from 'node:crypto';
import type { EnrichedItem } from './enrich.ts';
import { seedIds, uuidV5 } from './seed-stage1.ts';

export interface TranscriptionsFile {
  readonly schema: 'transcriptions-v1';
  readonly variant: string;
  readonly batch_id: string;
  readonly approval: { readonly status: string };
  readonly words: Readonly<Record<string, string>>;
  /** Омографи з різною вимовою (use: /juːz/ дієслово, /juːs/ іменник) — за `sense_key`; має перевагу над `words`. */
  readonly senses?: Readonly<Record<string, string>>;
  /** Звідки кожна транскрипція (словник), для перевірки й атрибуції; коду не потрібне. */
  readonly provenance?: Readonly<Record<string, string>>;
  /** Слова, яких немає в жодному словнику: транскрипція не показується (ТЗ EC-WORD-013), не вигадується. */
  readonly unverified?: readonly string[];
}

export interface Transcriptions {
  readonly byForm: ReadonlyMap<string, string>;
  readonly bySense: ReadonlyMap<string, string>;
  /** Форми, для яких файли дають різні транскрипції: без `senses` такі слова лишаються без транскрипції. */
  readonly ambiguous: ReadonlySet<string>;
}

/** Широка IPA між скісними рисками, без порожнього вмісту й без HTML. */
const IPA = /^\/[^/<>]+\/$/;

/** Об'єднує файли транскрипцій; перевіряє формат (кидає помилку на першому дефекті). */
export function mergeTranscriptions(files: readonly TranscriptionsFile[]): Transcriptions {
  const byForm = new Map<string, string>();
  const bySense = new Map<string, string>();
  const ambiguous = new Set<string>();
  const check = (f: TranscriptionsFile, key: string, ipa: string) => {
    if (!IPA.test(ipa)) throw new Error(`transcriptions: ${f.batch_id} «${key}» — ${ipa}`);
  };
  for (const f of files) {
    if (f.schema !== 'transcriptions-v1') throw new Error(`transcriptions: schema ${f.schema}`);
    for (const [word, ipa] of Object.entries(f.words)) {
      check(f, word, ipa);
      const prev = byForm.get(word);
      if (prev !== undefined && prev !== ipa) ambiguous.add(word);
      else byForm.set(word, ipa);
    }
    for (const [sense, ipa] of Object.entries(f.senses ?? {})) {
      check(f, sense, ipa);
      if (bySense.has(sense) && bySense.get(sense) !== ipa)
        throw new Error(`transcriptions: «${sense}» має дві різні транскрипції`);
      bySense.set(sense, ipa);
    }
  }
  return { byForm, bySense, ambiguous };
}

/** Транскрипція одиниці: спершу за значенням (омографи), далі за формою, якщо вона однозначна. */
export function transcriptionFor(
  t: Transcriptions,
  item: Pick<EnrichedItem, 'english_form' | 'sense_key'>,
): string | undefined {
  return (
    t.bySense.get(item.sense_key) ??
    (t.ambiguous.has(item.english_form) ? undefined : t.byForm.get(item.english_form))
  );
}

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;

export function transcriptionStatements(
  items: readonly EnrichedItem[],
  words: Transcriptions,
  opt: { readonly at: string; readonly reason: string; readonly target: string },
): { statements: string[]; linked: number; missing: string[] } {
  if (!opt.reason.trim()) throw new Error('transcriptions: reason is required (audit)');
  const ok = items.filter((i) => i.content_status !== 'blocked');
  const rows: string[] = [];
  const missing: string[] = [];
  for (const i of ok) {
    const ipa = transcriptionFor(words, i);
    if (!ipa) {
      missing.push(i.english_form);
      continue;
    }
    rows.push(`(${q(seedIds(i).contentVersionId)}, ${q(ipa)})`);
  }
  // Слово без словникової транскрипції: прибрати раніше записану (вона могла бути не зі словника).
  const clear = ok
    .filter((i) => !transcriptionFor(words, i))
    .map((i) => q(seedIds(i).contentVersionId));
  const cleanup = clear.length
    ? [
        `UPDATE learning_item_versions SET source_metadata = source_metadata - 'transcription'
 WHERE content_version_id IN (${clear.map((id) => `${id}::uuid`).join(', ')}) AND source_metadata ? 'transcription'`,
      ]
    : [];
  if (!rows.length) return { statements: cleanup, linked: 0, missing };
  const digest = createHash('sha256').update(rows.join('\n')).digest('hex');
  return {
    linked: rows.length,
    missing,
    statements: [
      ...cleanup,
      `UPDATE learning_item_versions v
   SET source_metadata = v.source_metadata || jsonb_build_object('transcription', t.ipa)
  FROM (VALUES\n${rows.join(',\n')}\n) AS t(id, ipa)
 WHERE v.content_version_id = t.id::uuid AND v.source_metadata->>'transcription' IS DISTINCT FROM t.ipa`,
      `INSERT INTO audit_events (audit_event_id, actor_user_id, action, target_type, target_id, reason_code, occurred_at, metadata)
VALUES (${q(uuidV5(`audit:transcriptions:${opt.target}:${digest}`))}, NULL, 'content.transcriptions',
  'content_batch', NULL, 'OPS_SEED_BEFORE_PUBLISHER_TOTP', ${q(opt.at)}::timestamptz,
  ${q(JSON.stringify({ reason: opt.reason, target: opt.target, items: rows.length, content_digest: digest, conflict: 'N-43' }))}::jsonb)
ON CONFLICT DO NOTHING`,
    ],
  };
}
