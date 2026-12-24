/**
 * Озвучка слів за написанням (ТЗ v1.2 §6.5; Dictionary §7, §8; ERRATA E-37; docs/CLASS_WORD_LISTS_PLAN.md C5).
 * Черга озвучення — це стан бази: опубліковане слово без схваленої озвучки en-GB. Окремого запису немає.
 * Файл без імпортів: його читає і Worker, і службові скрипти content-tools (node --experimental-strip-types).
 */

/**
 * Слова, що пишуться однаково, а вимовляються по-різному (use, lead, record). Один файл не може озвучити обидва
 * значення, тож за написанням звук їм не добирається: таке слово озвучує й прослуховує людина окремо.
 * Краще зайве слово тут, ніж неправильна вимова в класі.
 */
export const HETERONYMS: readonly string[] =
  `absent abstract abuse advocate affect alternate animate appropriate articulate associate attribute august axes
   bass blessed bow bowed bows buffet close combine compact compound compress conduct confines conflict conscript
   console construct content contest contract contrast converse convert convict coordinate crooked decrease defect
   delegate deliberate desert digest discharge discount does dove duplicate elaborate entrance escort estimate excuse
   exploit export extract graduate house implant import incense incline increase initiate insert insult intimate
   invalid invite laminate lead learned live lives minute moderate moped multiply number object overcount perfect
   permit pervert polish present proceed proceeds produce progress project protest read rebel recall recap record
   refill refund refuse reject relay remake research resume retake rewrite row sewer slough sow subject survey suspect
   tear tears torment transfer transplant transport upset use used uses wind winds wound`.split(
    /\s+/,
  );

const HETERONYMS_SQL = `ARRAY[${HETERONYMS.map((w) => `'${w}'`).join(',')}]`;

/** Чи не можна озвучувати слово за самим написанням; `form` — SQL-вираз англійського слова. */
export const isHeteronymSql = (form: string) => `(lower(btrim(${form})) = ANY (${HETERONYMS_SQL}))`;

/** Те саме слово на слух: регістр не важливий (Poster / poster), крім абревіатур (US / us, IT / it). */
const sameSpokenSql = (a: string, b: string) =>
  `(${a} = ${b} OR (lower(${a}) = lower(${b}) AND ${a} !~ '^[A-Z]{2,}' AND ${b} !~ '^[A-Z]{2,}'))`;

/**
 * SQL-підзапит: id схваленого людиною файлу en-GB для слова `form` або NULL. Голос Gemini (D-24) має перевагу над
 * тимчасовим Piper. Перевіряється запис бази, куди потрапляє лише схвалене (media-seed, voicing).
 */
export const approvedVoiceSql = (form: string) => `(
  SELECT av.asset_id FROM content_assets av
   WHERE av.asset_type = 'audio' AND av.locale = 'en-GB' AND av.metadata->>'approval_status' = 'approved'
     AND ${sameSpokenSql(`av.metadata->>'input_text'`, form)} AND NOT ${isHeteronymSql(form)}
   ORDER BY (av.metadata->>'provider' = 'gemini') DESC, (av.metadata->>'input_text' = ${form}) DESC, av.storage_key
   LIMIT 1)`;
