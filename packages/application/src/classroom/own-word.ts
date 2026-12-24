/**
 * Власне слово класу (ERRATA E-36): те, чого немає в базі, з перекладом викладача. Без звуку, картинки й транскрипції —
 * їх не вигадуємо (D-42), слово чекає озвучення.
 */
import type { NewClassWord as OwnWordInput } from '@ew/contracts/classes';
import type { NewClassWord } from '@ew/db/commands/classroom';
import { normalizeEnglish, normalizeUkrainian, ukrainianParts } from './word-list';

/** UUIDv8 із SHA-256 (RFC 9562), як interaction_token карток (N-30). */
async function stableId(text: string): Promise<string> {
  const d = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)),
  ).slice(0, 16);
  d[6] = (d[6] & 0x0f) | 0x80;
  d[8] = (d[8] & 0x3f) | 0x80;
  const h = [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Id залежать лише від класу, слова й перекладу: дві одночасні команди створюють одне слово, а не два. */
export async function newOwnWord(classId: string, w: OwnWordInput): Promise<NewClassWord> {
  const normalized = normalizeEnglish(w.english_form);
  const key = JSON.stringify([classId, normalized, normalizeUkrainian(w.ukrainian_meaning)]);
  const [item, version, sense, lexeme] = await Promise.all(
    ['item', 'version', 'sense', 'lexeme'].map((kind) => stableId(`class-word:${kind}:${key}`)),
  );
  const parts = ukrainianParts(w.ukrainian_meaning);
  return {
    learning_item_id: item,
    content_version_id: version,
    sense_id: sense,
    lexeme_id: lexeme,
    english_form: w.english_form.replace(/\s+/g, ' '),
    normalized_form: normalized,
    ukrainian_meaning: w.ukrainian_meaning.replace(/\s+/g, ' '),
    // «плакат, афіша»: жодна з частин не може стати неправильною відповіддю до цього слова (chooseDistractors).
    accepted_answers:
      parts.length > 1 ? parts.map((value) => ({ lang: 'uk' as const, value })) : [],
  };
}
