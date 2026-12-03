/**
 * Готовність LearningItem до TEST — ТЗ v1.2 §8.5 (таблиця «Коли слово готове до TEST»). Чиста функція над лічильниками
 * qualified exposures (StudentWordState.exposure_count / exposure_by_mode). Перехід learning → ready_for_test робить
 * `applyWordEvent(…, { type: 'READINESS_MET' })` (§20.4).
 *
 * Значення — стартові продуктові параметри (§8.5: «6 є стартовим параметром»; змінюються лише версіонованою
 * конфігурацією після пілоту).
 */
export const READINESS_V1 = {
  version: 'readiness-v1',
  minExposures: 6,
  minEnLed: 2,
  minUaLed: 2,
  minAudioIfItemHasAudio: 1,
  minVisualIfItemHasImage: 1,
  minDistinctGames: 2,
} as const;

/**
 * D-41 / ADR-0015 (власник 26.11): «на 5 слів … 1 гра має бути» — слово готове до перевірки після першого qualified
 * показу в LEARN-грі блоку (картка + одна гра). Відступ від ТЗ §8.5 (≥ 6 експозицій, ≥ 2 гри) — ERRATA E-21.
 * Решта правил qualified (видимість, завантаження, інтервал §8.5, моторна поразка) — без змін.
 */
export const READINESS_V2 = {
  version: 'readiness-v2-one-game',
  minExposures: 1,
  minEnLed: 0,
  minUaLed: 0,
  minAudioIfItemHasAudio: 0,
  minVisualIfItemHasImage: 0,
  minDistinctGames: 1,
} as const;

export type ReadinessConfig = {
  readonly [K in keyof typeof READINESS_V1]: K extends 'version' ? string : number;
};

export interface ReadinessCounters {
  /** Усі qualified exposures item (картка + ігри). */
  readonly total: number;
  readonly enLed: number;
  readonly uaLed: number;
  readonly audio: number;
  /** IMAGE або context (§8.5). */
  readonly visual: number;
  /** Скільки різних LEARN-ігор дали qualified exposure. */
  readonly distinctGames: number;
}

export interface ReadinessItem {
  readonly hasAudio: boolean;
  readonly hasImage: boolean;
}

export type ReadinessGap =
  'exposures' | 'en_led' | 'ua_led' | 'audio' | 'visual' | 'game_diversity';

/**
 * Які умови §8.5 ще не виконано (порожньо — готове).
 *
 * Тлумачення (N-??): умови AUDIO та IMAGE діють, лише якщо item має відповідний asset (§8.5: «якщо item має audio»;
 * для абстрактного item IMAGE замінюється додатковим AUDIO/context — без жодного з них умова не застосовна).
 * «≥ 2 різні ігри, якщо item технічно сумісний» — у MVP-наборі кожен item сумісний щонайменше з Catch і Pop Rush
 * (обидві беруть усі 5 слів блоку), тож умова діє завжди.
 */
export function readinessGaps(
  c: ReadinessCounters,
  item: ReadinessItem,
  r: ReadinessConfig = READINESS_V1,
): ReadinessGap[] {
  const gaps: ReadinessGap[] = [];
  if (c.total < r.minExposures) gaps.push('exposures');
  if (c.enLed < r.minEnLed) gaps.push('en_led');
  if (c.uaLed < r.minUaLed) gaps.push('ua_led');
  if (item.hasAudio && c.audio < r.minAudioIfItemHasAudio) gaps.push('audio');
  if (item.hasImage && c.visual < r.minVisualIfItemHasImage) {
    // §8.5: «для абстрактного item допускається додатковий AUDIO/context замість IMAGE» — абстрактність тут не
    // визначається, тож зарахування додаткового AUDIO замість IMAGE не робимо (суворіше).
    gaps.push('visual');
  }
  if (c.distinctGames < r.minDistinctGames) gaps.push('game_diversity');
  return gaps;
}

export function isReadyForTest(
  c: ReadinessCounters,
  item: ReadinessItem,
  r: ReadinessConfig = READINESS_V1,
): boolean {
  return readinessGaps(c, item, r).length === 0;
}
