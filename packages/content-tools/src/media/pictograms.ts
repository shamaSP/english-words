/**
 * Крок 6 pipeline — піктограми (Dictionary Data Spec v1.0 §6, §9 крок 6, §19; Design System v1.3 §9A).
 * Єдине джерело — pen-піктограми проєкту (`content/pictograms/pen/svg/<english_form>.svg`, рендер `pen-cli`):
 * DS §9A забороняє змішувати родини іконок, тому сторонні набори (Tabler) не використовуються.
 * Відсутня піктограма НЕ замінюється випадковою: `missing_custom_required` (Shared Contract §2: placeholder заборонено).
 * Жодна пропозиція не стає approved без людини (Dictionary §8, §13).
 */

export interface PictogramInput {
  readonly key: string;
  readonly english_form: string;
  readonly image_mode: 'direct' | 'scene' | 'none';
}

export type PictogramStatus =
  'proposed' | 'ambiguous' | 'missing_custom_required' | 'not_applicable';

export interface IconCandidate {
  readonly icon: string;
  readonly via: 'pen';
  readonly query: string;
}

export interface PictogramMatch {
  readonly key: string;
  readonly status: PictogramStatus;
  readonly primary: string | null;
  readonly confidence: 'high' | 'medium' | null;
  readonly candidates: readonly IconCandidate[];
  readonly flags: readonly string[];
}

export const MATCHER_VERSION = 'pen-catalog-v1';
export const PEN_PREFIX = 'pen:';

/** Ім'я файлу pen-піктограми для english_form (те саме, що ключ у специфікаціях `content/pictograms/pen/*.ts`). */
export const penFileName = (englishForm: string) => `${englishForm}.svg`;

export function matchPictograms(
  items: readonly PictogramInput[],
  available: ReadonlySet<string>,
): PictogramMatch[] {
  return items.map((it) => {
    if (it.image_mode === 'none')
      return {
        key: it.key,
        status: 'not_applicable',
        primary: null,
        confidence: null,
        candidates: [],
        flags: [],
      };
    if (!available.has(it.english_form))
      return {
        key: it.key,
        status: 'missing_custom_required',
        primary: null,
        confidence: null,
        candidates: [],
        flags: [],
      };
    const icon = `${PEN_PREFIX}${it.english_form}`;
    return {
      key: it.key,
      status: 'proposed',
      primary: icon,
      // scene — складніше поняття (кімната, сім'я): піктограма лише підказка, тому medium.
      confidence: it.image_mode === 'direct' ? 'high' : 'medium',
      candidates: [{ icon, via: 'pen', query: it.english_form }],
      flags: it.image_mode === 'scene' ? ['scene'] : [],
    };
  });
}

/** Shared Contract §4: дистрактор не може мати ту саму валідну піктограму — спільний primary позначаємо. */
export function sharedPrimaries(matches: readonly PictogramMatch[]): Map<string, string[]> {
  const by = new Map<string, string[]>();
  for (const m of matches) if (m.primary) by.set(m.primary, [...(by.get(m.primary) ?? []), m.key]);
  return new Map([...by].filter(([, keys]) => keys.length > 1));
}
