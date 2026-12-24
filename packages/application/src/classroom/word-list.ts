/**
 * Звіряння списку слів викладача з базою (ERRATA E-29, docs/CLASS_WORD_LISTS_PLAN.md C2). Лише читання: функція
 * нічого не зберігає й не вирішує за викладача — показує, що є в класі, що є в базі (зі звуком чи без), де кілька
 * значень і що, можливо, написано з помилкою. Без зовнішніх сервісів і перекладачів (D-01).
 */
import type { ClassWord, WordListCheck, WordListLine, WordListMatch } from '@ew/contracts/classes';

/** Слово бази для звіряння: поля `ClassWord` + варіанти для пошуку. */
export interface BaseWord extends ClassWord {
  in_class: boolean;
  /** Прийняті англійські відповіді (en-GB / en-US варіанти й синоніми, напр. colour / color). */
  english_variants: readonly string[];
  /** Прийняті українські відповіді — для вибору значення за перекладом викладача. */
  ukrainian_variants: readonly string[];
}

/** Найдовший прийнятний англійський рядок (фраза бази має до ~40 символів). */
const MAX_ENGLISH = 60;
const APOSTROPHES = /[\u2018\u2019\u02bc\u0060\u00b4\u2032]/g;
/** Роздільник «слово — переклад»: табуляція, тире з пробілами, довге тире, «=». */
const SEPARATOR = /\t| [-‐‑–—=] |[–—]/;
/** Нумерація чи маркер списку на початку рядка: «1.», «2)», «-», «•», «*». */
const LIST_MARK = /^\s*(?:\d{1,3}[.)]\s*|[-•*·]\s+)/;
const VALID_ENGLISH = /^[a-z0-9][a-z0-9' .-]*$/;

const LEADING_MARKS = new Set('"\'«“(');
const TRAILING_MARKS = new Set('"\'»”).,;:!?');

/** Крайні лапки й пунктуація — циклом, а не regex із `+$`: час лінійний і для рядка з тисяч «!» (CodeQL). */
function trimMarks(s: string): string {
  let from = 0;
  let to = s.length;
  while (from < to && LEADING_MARKS.has(s[from])) from++;
  // Дужка, що закриває свою («його (про предмет)»), — частина тексту.
  const paren = s.indexOf('(', from) >= 0;
  while (to > from && TRAILING_MARKS.has(s[to - 1]) && !(paren && s[to - 1] === ')')) to--;
  return s.slice(from, to);
}

function clean(s: string): string {
  return trimMarks(
    s.normalize('NFKC').replace(APOSTROPHES, "'").replace(/\s+/g, ' ').trim(),
  ).trim();
}

/** Англійський ключ: без регістру, зайвих пробілів, типографських апострофів і кінцевої пунктуації. */
export function normalizeEnglish(s: string): string {
  return clean(s).toLowerCase();
}

/** Ключ без службового слова на початку («to go» → «go», «a cat» → «cat»); null — нічого прибрати. */
function withoutLeadingWord(key: string): string | null {
  const m = /^(?:to|a|an|the) (.+)$/.exec(key);
  return m ? m[1] : null;
}

/** Український ключ перекладу. */
export function normalizeUkrainian(s: string): string {
  return clean(s).toLowerCase();
}

export function ukrainianParts(s: string): string[] {
  return s.split(/[,;/]/).map(normalizeUkrainian).filter(Boolean);
}

const CYRILLIC = /[\u0400-\u04ff]/;
/** Латинська й кирилична літери поруч — описка розкладки («сat»), а не межа слова й перекладу. */
const MIXED_WORD = /[a-z][\u0400-\u04ff]|[\u0400-\u04ff][a-z]/i;
/** Що може стояти між словом і перекладом без чіткого роздільника: «dog: собака», «cat- кіт», «tree (дерево)». */
const LOOSE_MARKS = new Set(' -‐‑–—=:,;|/(«"');

/**
 * Межа за абеткою: англійське слово спереду, переклад — від першої кириличної літери. null — рядок починається
 * не з латиниці («дім — house») або абетки змішано в одному слові.
 */
function splitByAlphabet(body: string): { english: string; translation: string } | null {
  const at = body.search(CYRILLIC);
  if (at <= 0 || MIXED_WORD.test(body)) return null;
  let end = at;
  while (end > 0 && (LOOSE_MARKS.has(body[end - 1]) || body[end - 1].trim() === '')) end--;
  const english = clean(body.slice(0, end));
  return /[a-z]/i.test(english) ? { english, translation: clean(body.slice(at)) } : null;
}

/** Рядок списку → англійська частина й переклад (якщо є). */
export function parseListLine(line: string): { english: string; translation: string | null } {
  const body = line.replace(LIST_MARK, '');
  const m = SEPARATOR.exec(body);
  // Чіткого роздільника немає або він стоїть уже всередині перекладу («cat: кіт — тварина»).
  if (!m || CYRILLIC.test(body.slice(0, m.index))) {
    const loose = splitByAlphabet(body);
    if (loose) return loose;
  }
  if (!m) return { english: clean(body), translation: null };
  const translation = clean(body.slice(m.index + m[0].length));
  return { english: clean(body.slice(0, m.index)), translation: translation || null };
}

/** Відстань Дамерау–Левенштейна (сусідня перестановка = 1 правка) з ранньою зупинкою понад `max`. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const rows: number[][] = [];
  for (let i = 0; i <= a.length; i++) rows.push([i]);
  for (let j = 1; j <= b.length; j++) rows[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let best = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        d = Math.min(d, rows[i - 2][j - 2] + 1);
      rows[i][j] = d;
      best = Math.min(best, d);
    }
    if (best > max) return max + 1;
  }
  return rows[a.length][b.length];
}

/** Допустима кількість правок для підказки «можливо, ви мали на увазі»: коротким словам — жодної/одна. */
function typoBudget(len: number): number {
  if (len < 4) return 0;
  return len < 8 ? 1 : 2;
}

/** Можливі початкові форми: cats → cat, boxes → box, studies → study, went — ні (неправильні дієслова не вгадуємо). */
function baseFormCandidates(key: string): string[] {
  if (key.includes(' ') || key.length < 4) return [];
  const out: string[] = [];
  const push = (s: string) => s.length >= 2 && out.push(s);
  if (key.endsWith('ies')) push(`${key.slice(0, -3)}y`);
  if (key.endsWith('es')) push(key.slice(0, -2));
  if (key.endsWith('s') && !key.endsWith('ss')) push(key.slice(0, -1));
  if (key.endsWith('ied')) push(`${key.slice(0, -3)}y`);
  if (key.endsWith('ed')) {
    push(key.slice(0, -2));
    push(key.slice(0, -1));
    if (key.length > 5 && key[key.length - 3] === key[key.length - 4]) push(key.slice(0, -3));
  }
  if (key.endsWith('ing')) {
    push(key.slice(0, -3));
    push(`${key.slice(0, -3)}e`);
    if (key.length > 6 && key[key.length - 4] === key[key.length - 5]) push(key.slice(0, -4));
  }
  return out;
}

class BaseIndex {
  /** Ключ написання → слова з таким `english_form`. */
  readonly exact = new Map<string, BaseWord[]>();
  /** Ключ прийнятого англійського варіанта → слова (лише коли сам ключ не є чиїмось `english_form`). */
  readonly variant = new Map<string, BaseWord[]>();
  /** Унікальні написання бази для підказок (ключ → як записано в базі). */
  readonly spellings = new Map<string, string>();

  constructor(words: readonly BaseWord[]) {
    const add = (m: Map<string, BaseWord[]>, k: string, w: BaseWord) => {
      const list = m.get(k);
      if (!list) m.set(k, [w]);
      else if (!list.includes(w)) list.push(w);
    };
    for (const w of words) {
      const k = normalizeEnglish(w.english_form);
      add(this.exact, k, w);
      if (!this.spellings.has(k)) this.spellings.set(k, w.english_form);
    }
    for (const w of words)
      for (const v of w.english_variants) {
        const k = normalizeEnglish(v);
        if (k && !this.exact.has(k)) {
          add(this.variant, k, w);
          // Підказка веде до написання бази: «colr» ≈ «color» → «colour».
          if (!this.spellings.has(k)) this.spellings.set(k, w.english_form);
        }
      }
  }

  lookup(key: string): { words: BaseWord[]; viaVariant: boolean } {
    const alt = withoutLeadingWord(key);
    for (const k of alt ? [key, alt] : [key]) {
      const e = this.exact.get(k);
      if (e) return { words: e, viaVariant: false };
    }
    for (const k of alt ? [key, alt] : [key]) {
      const v = this.variant.get(k);
      if (v) return { words: v, viaVariant: true };
    }
    return { words: [], viaVariant: false };
  }

  suggest(key: string): string[] {
    const core = withoutLeadingWord(key) ?? key;
    const out: string[] = [];
    for (const c of baseFormCandidates(core)) {
      const s = this.spellings.get(c);
      if (s && !out.includes(s)) out.push(s);
    }
    const budget = typoBudget(core.length);
    if (budget > 0) {
      const near: { s: string; d: number }[] = [];
      for (const [k, s] of this.spellings) {
        const d = editDistance(core, k, budget);
        if (d <= budget && !out.includes(s)) near.push({ s, d });
      }
      near.sort((a, b) => a.d - b.d || a.s.localeCompare(b.s));
      for (const n of near) if (!out.includes(n.s)) out.push(n.s);
    }
    return out.slice(0, 3);
  }
}

function toMatch(w: BaseWord): WordListMatch {
  return {
    learning_item_id: w.learning_item_id,
    english_form: w.english_form,
    ukrainian_meaning: w.ukrainian_meaning,
    part_of_speech: w.part_of_speech,
    transcription: w.transcription,
    has_audio: w.has_audio,
    has_image: w.has_image,
    in_class: w.in_class,
  };
}

export function meaningMatches(w: BaseWord, translation: string): boolean {
  const mine = new Set(ukrainianParts(translation));
  const theirs = [
    ...ukrainianParts(w.ukrainian_meaning),
    ...w.ukrainian_variants.flatMap(ukrainianParts),
  ];
  return theirs.some((t) => mine.has(t));
}

/** Звіряє текст списку (по одному слову чи фразі в рядку, порожні рядки пропускаються) з базою. */
export function checkWordList(
  classId: string,
  text: string,
  base: readonly BaseWord[],
): WordListCheck {
  const index = new BaseIndex(base);
  const seen = new Map<string, Set<string>>();
  const lines: WordListLine[] = [];
  text.split(/\r\n|\r|\n/).forEach((raw, i) => {
    if (!raw.trim()) return;
    const { english: en, translation } = parseListLine(raw);
    const english = en.toLowerCase();
    const line: WordListLine = {
      line_no: i + 1,
      input: raw.trim(),
      english,
      english_as_written: en,
      translation,
      status: 'not_found',
      via_variant: false,
      translation_differs: false,
      matches: [],
      suggestions: [],
    };
    lines.push(line);
    if (!english || english.length > MAX_ENGLISH || !VALID_ENGLISH.test(english)) {
      line.status = 'invalid';
      return;
    }
    // Повтор: те саме слово без перекладу або з тим самим перекладом (різні переклади — різні значення).
    const core = withoutLeadingWord(english) ?? english;
    const t = translation ? normalizeUkrainian(translation) : '';
    const prev = seen.get(core);
    if (prev && (!t || prev.has('') || prev.has(t))) {
      line.status = 'duplicate';
      return;
    }
    seen.set(core, (prev ?? new Set<string>()).add(t));

    const found = index.lookup(english);
    let words = found.words;
    line.via_variant = found.viaVariant;
    if (words.length === 0) {
      line.suggestions = index.suggest(english);
      return;
    }
    if (translation) {
      const narrowed = words.filter((w) => meaningMatches(w, translation));
      if (narrowed.length > 0) words = narrowed;
      else line.translation_differs = true;
    }
    line.matches = words.map(toMatch);
    if (words.length === 1) line.status = words[0].in_class ? 'in_class' : 'found';
    else line.status = words.every((w) => w.in_class) ? 'in_class' : 'choose';
  });

  const count = (s: WordListLine['status']) => lines.filter((l) => l.status === s).length;
  const found = lines.filter((l) => l.status === 'found');
  return {
    class_id: classId,
    lines,
    summary: {
      lines: lines.length,
      in_class: count('in_class'),
      found_with_audio: found.filter((l) => l.matches[0].has_audio).length,
      found_without_audio: found.filter((l) => !l.matches[0].has_audio).length,
      choose: count('choose'),
      not_found: count('not_found'),
      duplicate: count('duplicate'),
      invalid: count('invalid'),
    },
  };
}
