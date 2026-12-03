/**
 * GAME-01 Catch — перевірка пам'яті після 10 раундів (recall-хмара) і результат.
 *
 * Джерела: GAME-01 Catch Spec v1.5 §10 (12 англійських тегів = 5 target + 7 дистракторів, рівно 5 виборів, «Готово»
 * лише при 5, після перевірки — correct ✓ / wrong × / missed !, без тайм-ауту, «Продовжити»), §10.1 (контракт
 * дистракторів, preflight до attempt, порядок випадковий для кожного показу), §10.2 (4/5 і 5/5 — зараховано),
 * §11 (результат), §15 (recall_submitted).
 *
 * Прочитання там, де текст мовчить:
 * - Порядок тегів: окремого PRNG-домену для recall немає ні в Catch §3.1, ні в ADR-0009 §7, а додавання змінило б
 *   затверджений контракт. Тому порядок береться з незалежного джерела (CSPRNG застосунку, `RecallRandomInt`):
 *   «випадковий для кожного показу»; replay від нього не залежить — `recall_submitted` фіксує вибір, а не порядок.
 * - Набір 7 дистракторів готує оркестратор (§10.1: «candidate pool готується до старту attempt», перевага за CEFR і
 *   довжиною — даних CEFR у ігровій проєкції немає). Runtime перевіряє кандидатів і бере перші 7 валідних у переданому
 *   порядку; якщо валідних менше 7 — DISTRACTOR_POOL_INSUFFICIENT, attempt не запускається.
 */
import { isEligibleDistractor, normalizeForm, type GameContentItem } from '../../content/preflight';

export const CATCH_RECALL_TARGETS = 5;
export const CATCH_RECALL_DISTRACTORS = 7;
export const CATCH_RECALL_PASS_THRESHOLD = 4;

/** Незміщене ціле в [0, bound) із CSPRNG застосунку (у браузері — crypto.getRandomValues + rejection). */
export type RecallRandomInt = (bound: number) => number;

export interface RecallTag {
  readonly learning_item_id: string;
  readonly sense_id: string;
  /** Англійська display-form (§10: «хмара англійських тегів»). */
  readonly label: string;
  readonly is_target: boolean;
}

export type RecallTagResult = 'correct' | 'wrong' | 'missed' | 'neutral';

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Відбір 7 recall-дистракторів (§10.1): унікальні нормалізовані EN-форми, не збігаються з target, не є accepted
 * answer / синонімом / варіантом жодного з 5 target sense (ТЗ §6.5: усе це — у accepted_answers), лише поза сесією.
 */
export function selectRecallDistractors(
  targets: readonly GameContentItem[],
  candidates: readonly GameContentItem[],
):
  | { ok: true; distractors: GameContentItem[] }
  | { ok: false; reason: 'DISTRACTOR_POOL_INSUFFICIENT' } {
  const sessionIds = new Set(targets.map((t) => t.learning_item_id));
  const sessionSenses = new Set(targets.map((t) => t.sense_id));
  const seenForms = new Set(targets.map((t) => normalizeForm(t.english_display_form)));
  const out: GameContentItem[] = [];
  for (const c of candidates) {
    if (out.length === CATCH_RECALL_DISTRACTORS) break;
    if (sessionIds.has(c.learning_item_id) || sessionSenses.has(c.sense_id)) continue;
    const form = normalizeForm(c.english_display_form);
    if (!form || seenForms.has(form)) continue;
    if (!targets.every((t) => isEligibleDistractor(t, c, 'text_en'))) continue;
    // Дистрактори між собою теж не взаємозамінні (усі 12 тегів однозначні).
    if (!out.every((d) => isEligibleDistractor(d, c, 'text_en'))) continue;
    seenForms.add(form);
    out.push(c);
  }
  return out.length === CATCH_RECALL_DISTRACTORS
    ? { ok: true, distractors: out }
    : { ok: false, reason: 'DISTRACTOR_POOL_INSUFFICIENT' };
}

/** Хмара тегів у випадковому порядку для цього показу (Fisher–Yates на канонічному порядку). */
export function buildRecallCloud(
  targets: readonly GameContentItem[],
  distractors: readonly GameContentItem[],
  randomInt: RecallRandomInt,
): RecallTag[] {
  const tags: RecallTag[] = [
    ...targets.map((t) => ({ item: t, is_target: true })),
    ...distractors.map((d) => ({ item: d, is_target: false })),
  ]
    .sort((a, b) => compare(a.item.learning_item_id, b.item.learning_item_id))
    .map(({ item, is_target }) => ({
      learning_item_id: item.learning_item_id,
      sense_id: item.sense_id,
      label: item.english_display_form,
      is_target,
    }));
  for (let i = tags.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    if (!Number.isInteger(j) || j < 0 || j > i)
      throw new RangeError('randomInt must return an integer in [0, bound)');
    [tags[i], tags[j]] = [tags[j]!, tags[i]!];
  }
  return tags;
}

/** Стан тегу після перевірки (§10): correct ✓, wrong ×, missed !, решта — без позначки. */
export function recallTagResult(tag: RecallTag, selected: boolean): RecallTagResult {
  if (selected) return tag.is_target ? 'correct' : 'wrong';
  return tag.is_target ? 'missed' : 'neutral';
}

/** Доступна назва тегу після перевірки (§10: включає correct / wrong / missed). */
export function recallTagAccessibleName(tag: RecallTag, result: RecallTagResult): string {
  const suffix = { correct: 'правильно', wrong: 'неправильно', missed: 'пропущено', neutral: '' }[
    result
  ];
  return suffix ? `${tag.label} — ${suffix}` : tag.label;
}
