/**
 * Токени Design System v1.3 §7 (Foundations), §10 (Motion). Одне джерело для CSS (`tokens.css`) і для коду
 * (Pen-примітиви, canvas-ігри). LU — логічна одиниця базової мобільної системи 390 × 620 (§7.1); 1 LU = 1 CSS px.
 */
export const color = {
  paper: '#FFFFFF', // --paper-primary (§7.2): лише чисто білий
  // Чорнило за затвердженими PNG (виміряно 11.11.2026: текст #0215CE…#0319D0, контури #0919C8, штрихи
  // ілюстрацій #0B2594). DS v1.3 §7.4 мав #1E3A8A / #6E83B7; зміна — D-?? (чат дизайну, власник 11.11:
  // «не те що на референсах» → робимо як на референсах; номер — за REGISTRY).
  ink: '#1733C6', // --ink-primary
  inkMuted: '#5E78C4', // --ink-muted
  grid: '#E6F0FF', // --grid-primary
  success: '#22C55E', // семантичні стани, не декор (§7.4)
  error: '#EF4444',
  warning: '#EAB308',
} as const;

/**
 * DS v1.4 (D-16, поправка §2.1–2.3; виміряно з затверджених PNG 11.11.2026 — DS-07).
 * Тінт — суцільна заливка картки/кнопки навігації, стану не несе. `note` — лише фон стікера піктограми на LearningCard.
 */
export const tint = {
  green: '#F6FCF4', // --tint-green: «Вивчати», дії навчання
  yellow: '#FEFBEE', // --tint-yellow: «Ігри»
  blue: '#F5FAFE', // --tint-blue: «Перевірити», інша навігація
  note: '#FEFAF2', // --paper-note
  mint: '#E0FCEF', // --tint-mint: кнопки дій «Повторити», «Грати», «Почати» (03_TESTS, 04_GAMES: #DFFBF2…#E1FDED)
} as const;
export type Tint = 'green' | 'yellow' | 'blue' | 'mint';

/**
 * Подвійний контур тонованих карток і кнопок на PNG (виміряно 11.11.2026 з 01_HOME, профіль через верхній край):
 * темна зовнішня лінія ~2.5 LU і тонка кольорова внутрішня лінія на відступі ~4 LU, штрихування в куті.
 * У жовтої картки зовнішня лінія пунктирна. Внутрішня лінія — декор тінта, стану не несе (§2.2).
 */
export const chrome: Record<Tint, { outer: string; inner: string; dashed?: boolean }> = {
  green: { outer: '#0B2E4F', inner: '#12A56C' },
  yellow: { outer: '#4A3110', inner: '#F8C343', dashed: true },
  blue: { outer: '#0E22C9', inner: '#8CC4FD' },
  mint: { outer: '#0B2E4F', inner: '#3FCB8B' },
};

/** DS v1.4 §2.3: радіуси (LU). Кут малює Pen-рендерер із рукописним відхиленням, не CSS border-radius. */
export const radius = { card: 8, button: 6 } as const;

export const opacity = { disabled: 0.38, divider: 0.1 } as const;

/** §7.3 graph paper. */
// Крок сітки 24 LU — утричі більший за v1.3 §7.3 (8 LU): рішення власника 13.11.2026 «збільшити клітинку в 3 рази».
export const grid = { step: 24, stroke: 0.7, jitter: 0.2 } as const;

/** §7.5 spacing scale (LU). */
export const space = [0, 4, 8, 12, 16, 24, 32, 40, 48] as const;
export const pageMarginMobile = 16;
/** §7.6 мінімальна зона дотику. */
export const touchTarget = 44;

/** §7.7 — лише Inter; текст — єдиний «чистий» шар. */
export const type = {
  display: { size: 28, weight: 800, lineHeight: 1.05, letterSpacing: '-0.02em' },
  h1: { size: 24, weight: 800, lineHeight: 1.1, letterSpacing: '-0.015em' },
  h2: { size: 20, weight: 800, lineHeight: 1.15, letterSpacing: '-0.01em' },
  h3: { size: 17, weight: 700, lineHeight: 1.2, letterSpacing: '0' },
  bodyLarge: { size: 16, weight: 500, lineHeight: 1.4, letterSpacing: '0' },
  body: { size: 14, weight: 500, lineHeight: 1.4, letterSpacing: '0' },
  label: { size: 12, weight: 700, lineHeight: 1.2, letterSpacing: '0.01em' },
  micro: { size: 9, weight: 700, lineHeight: 1.2, letterSpacing: '0.04em' },
  numeric: { size: 12, weight: 700, lineHeight: 1.1, letterSpacing: '0' },
} as const;

/** §10 motion tokens (ms). */
export const motion = {
  instant: 80,
  fast: 140,
  normal: 220,
  slow: 360,
  levelTransition: 1400,
} as const;
