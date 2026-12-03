/**
 * GAME-03 Lane Runner — typo-distractors (`typo-ruleset-v1`) і eligibility форми.
 *
 * Джерела: GAME-03 Lane Runner Spec v1.0 §2.2 (одне слово, 3–8 літер), §3 (рівно 1 або 2 внутрішні substitutions; перша й
 * остання літери та довжина незмінні; insertion/deletion/transposition заборонені; 3-літерні — лише 1 заміна; у 3 lanes два
 * різні distractors; візуальна подібність; semantic safety; без LLM, «precomputed/generated+validated variants із versioned
 * ruleset»), §14.
 *
 * `typo-ruleset-v1` (тлумачення агента 12.11.2026, N-35): специфікація вимагає versioned ruleset, але не задає його.
 * - Заміна внутрішньої літери лише на візуально схожу з таблиці `SIMILAR` нижче (регістр зберігається).
 * - Кандидати 1-го рівня — одна заміна; 2-го — дві заміни в різних позиціях (лише для довжини ≥ 4). Порядок — канонічний
 *   (позиції зліва направо, літери в порядку таблиці), тож список детермінований і не залежить від PRNG.
 * - Semantic safety: відкидаються форми, що (після нормалізації) збігаються з display або accepted формою target, а також
 *   ті, які `isRealWord` лексикону оркестратора визнає справжнім словом (§3: «не може бути accepted/valid form»). Runtime
 *   не має власного словника: без лексикону перевіряються лише форми самого item.
 */
import { normalizeForm, type GameContentItem } from '../../content/preflight';

export const TYPO_RULESET_VERSION = 'typo-ruleset-v1';

/** Візуально схожі латинські літери (нижній регістр). Порядок значущий: він задає канонічний порядок кандидатів. */
const SIMILAR: Readonly<Record<string, readonly string[]>> = {
  a: ['o', 'e', 'u'],
  b: ['d', 'h', 'p'],
  c: ['e', 'o'],
  d: ['b', 'p'],
  e: ['a', 'o', 'c'],
  f: ['t'],
  g: ['q', 'j'],
  h: ['n', 'b'],
  i: ['l', 'j', 'e'],
  j: ['i'],
  k: ['h'],
  l: ['i', 't'],
  m: ['n'],
  n: ['m', 'h', 'r'],
  o: ['a', 'u', 'e'],
  p: ['q', 'b'],
  q: ['p', 'g'],
  r: ['n'],
  s: ['z', 'c'],
  t: ['l', 'f'],
  u: ['o', 'v', 'a'],
  v: ['u', 'w'],
  w: ['v'],
  x: ['k'],
  y: ['v'],
  z: ['s'],
};

/** §2.2: одне слово, 3–8 латинських літер. */
export function isLaneRunnerEnglishForm(form: string): boolean {
  return /^[A-Za-z]{3,8}$/.test(form);
}

const swapCase = (orig: string, repl: string) =>
  orig === orig.toUpperCase() ? repl.toUpperCase() : repl;

function substitutions(word: string, pos: number): string[] {
  const ch = word[pos]!;
  return (SIMILAR[ch.toLowerCase()] ?? []).map((r) => swapCase(ch, r));
}

export interface TypoCandidates {
  /** Одна внутрішня заміна. */
  readonly oneLetter: readonly string[];
  /** Дві внутрішні заміни (довжина ≥ 4). */
  readonly twoLetter: readonly string[];
}

/**
 * Кандидати `typo-ruleset-v1` для correct-форми, вже відфільтровані на semantic safety.
 * `isRealWord` — лексикон оркестратора (справжні англійські слова й форми); необов'язковий.
 */
export function typoCandidates(
  item: GameContentItem,
  isRealWord: (form: string) => boolean = () => false,
): TypoCandidates {
  const word = item.english_display_form;
  if (!isLaneRunnerEnglishForm(word)) return { oneLetter: [], twoLetter: [] };
  const forbidden = new Set(
    [
      item.english_display_form,
      ...item.accepted_forms.filter((f) => f.lang === 'en').map((f) => f.value),
    ].map((f) => normalizeForm(f)),
  );
  const safe = (w: string) => !forbidden.has(normalizeForm(w)) && !isRealWord(w);
  const inner = Array.from({ length: word.length - 2 }, (_, i) => i + 1);
  const seen = new Set<string>([word]);
  const oneLetter: string[] = [];
  for (const p of inner) {
    for (const r of substitutions(word, p)) {
      const w = word.slice(0, p) + r + word.slice(p + 1);
      if (!seen.has(w) && safe(w)) oneLetter.push(w);
      seen.add(w);
    }
  }
  const twoLetter: string[] = [];
  if (word.length >= 4) {
    for (let i = 0; i < inner.length; i++) {
      for (let j = i + 1; j < inner.length; j++) {
        const p = inner[i]!;
        const q = inner[j]!;
        for (const r1 of substitutions(word, p)) {
          for (const r2 of substitutions(word, q)) {
            const w = word.slice(0, p) + r1 + word.slice(p + 1, q) + r2 + word.slice(q + 1);
            if (!seen.has(w) && safe(w)) twoLetter.push(w);
            seen.add(w);
          }
        }
      }
    }
  }
  return { oneLetter, twoLetter };
}

/** Перевірка контракту §3 для довільної пари (correct, distractor). */
export function isValidTypoDistractor(correct: string, distractor: string): boolean {
  if (correct.length !== distractor.length || !isLaneRunnerEnglishForm(distractor)) return false;
  if (correct[0] !== distractor[0] || correct.at(-1) !== distractor.at(-1)) return false;
  let diff = 0;
  for (let i = 1; i < correct.length - 1; i++) if (correct[i] !== distractor[i]) diff++;
  return diff >= 1 && diff <= (correct.length === 3 ? 1 : 2);
}
