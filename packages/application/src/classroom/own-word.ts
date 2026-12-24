/**
 * Власне слово класу (ERRATA E-36): те, чого немає в базі, з перекладом викладача. Без звуку, картинки й транскрипції —
 * їх не вигадуємо (D-42), слово чекає озвучення.
 */
import type { NewClassWord as OwnWordInput } from '@ew/contracts/classes';
import type { NewClassWord } from '@ew/db/commands/classroom';
import { stableId } from '../stable-id';
import { normalizeEnglish, normalizeUkrainian, ukrainianParts } from './word-list';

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
