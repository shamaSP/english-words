// Pen-піктограми теми «Тварини» (DS v1.3 §9A). Полотно 96×96.
import { circle, mirrorX, type PenLayer } from '../../../packages/content-tools/src/media/pen.ts';

// тигр — фронтальна голова, як схвалені cat / lion (власник 13.11: попередній тигр «погано»)
const tigerFace =
  'M48 22 C62 22 72 30 74 42 C80 46 84 54 78 60 C80 68 72 74 66 74 C62 80 54 82 48 82 C42 82 34 80 30 74 C24 74 16 68 18 60 C12 54 16 46 22 42 C24 30 34 22 48 22 Z';
const muzzle =
  'M36 62 C36 55 42 53 48 57 C54 53 60 55 60 62 C60 68 54 72 48 72 C42 72 36 68 36 62 Z';
import { fleece, pair } from './lib/shapes.ts';

const snakeBody =
  'M4 80 C14 54 32 50 42 68 C48 80 56 80 60 68 C63 58 64 46 68 38 L78 40 C74 48 72 60 68 72 C62 90 44 90 36 74 C30 62 20 62 4 80 Z';

/** Зубчасте коло (грива): n зубців між радіусами r1 і r2. */
const scallop = (cx: number, cy: number, r1: number, r2: number, n: number) => {
  let d = '';
  for (let i = 0; i < n; i++) {
    const a0 = (i * 2 * Math.PI) / n;
    const am = ((i + 0.5) * 2 * Math.PI) / n;
    const a1 = ((i + 1) * 2 * Math.PI) / n;
    const p = (a: number, r: number) =>
      `${(cx + r * Math.cos(a)).toFixed(1)} ${(cy + r * Math.sin(a)).toFixed(1)}`;
    d += `${i === 0 ? `M${p(a0, r1)}` : ''} Q${p(am, r2)} ${p(a1, r1)}`;
  }
  return d + ' Z';
};
const both = (d: string, extra: Partial<{ role: 'line' | 'thin'; w: number }> = {}): PenLayer[] => [
  { d, ...extra },
  { d: mirrorX(d), ...extra },
];

const lionFace = circle(48, 50, 19);
const monkeyHead =
  'M48 16 C64 16 72 28 72 44 C72 64 62 80 48 80 C34 80 24 64 24 44 C24 28 32 16 48 16 Z';
const monkeyFace =
  'M34 50 C30 42 36 34 42 38 C44 32 52 32 54 38 C60 34 66 42 62 50 C68 58 62 74 48 74 C34 74 28 58 34 50 Z';

const animals: Record<string, PenLayer[]> = {
  cat: [
    { hatch: 'M32 29 L30 19 L38 26 Z', spacing: 2 },
    { hatch: 'M64 29 L66 19 L58 26 Z', spacing: 2 },
    { hatch: 'M60 58 C67 64 69 74 66 84 L54 84 C58 74 58 64 60 58 Z', spacing: 2.6 },
    { role: 'outline', d: 'M35 54 C28 62 27 74 30 84 L66 84 C70 74 68 62 61 54' },
    { role: 'outline', d: 'M66 80 C77 81 83 72 79 62' },
    {
      role: 'outline',
      d: 'M30 32 L28 14 L41 25 C45 23 51 23 55 25 L68 14 L66 32 C71 38 70 47 65 52 C59 57 37 57 31 52 C26 47 25 38 30 32 Z',
    },
    { fill: circle(40, 38, 2.6) },
    { fill: circle(56, 38, 2.6) },
    { d: 'M46 44 L50 44 L48 47 Z', w: 2 },
    { role: 'thin', d: 'M48 47 C47 50 44 51 42 49 M48 47 C49 50 52 51 54 49' },
    { role: 'thin', d: 'M38 46 L24 44 M38 48 L25 50 M58 46 L72 44 M58 48 L71 50' },
  ],
  dog: [
    { hatch: 'M32 22 C24 22 18 30 20 44 C22 48 26 48 30 44 Z', spacing: 1.8 },
    { hatch: mirrorX('M32 22 C24 22 18 30 20 44 C22 48 26 48 30 44 Z'), spacing: 1.8 },
    { role: 'outline', d: 'M34 58 C28 66 28 78 30 86 L66 86 C68 78 68 66 62 58' },
    {
      role: 'outline',
      d: 'M30 30 C30 20 38 14 48 14 C58 14 66 20 66 30 L66 44 C66 54 58 60 48 60 C38 60 30 54 30 44 Z',
    },
    ...both('M32 22 C24 22 18 30 20 44 C22 48 26 48 30 44'),
    { fill: circle(41, 34, 2.4) },
    { fill: circle(55, 34, 2.4) },
    { fill: circle(48, 45, 4, 3) },
    { role: 'thin', d: 'M48 48 L48 52 M42 52 C45 55 51 55 54 52' },
  ],
  rabbit: [
    { hatch: 'M40 36 C36 26 36 14 40 12 C43 14 43 26 42 36 Z', spacing: 1.6 },
    { hatch: mirrorX('M40 36 C36 26 36 14 40 12 C43 14 43 26 42 36 Z'), spacing: 1.6 },
    { role: 'outline', d: 'M34 64 C26 70 28 86 36 88 L60 88 C68 86 70 70 62 64' },
    ...both('M38 40 C32 28 32 10 39 7 C46 9 46 26 44 38', { w: 2.8 }),
    { role: 'outline', d: circle(48, 52, 15) },
    { fill: circle(42, 50, 2.2) },
    { fill: circle(54, 50, 2.2) },
    { fill: circle(48, 57, 1.8) },
    { role: 'thin', d: 'M40 58 L28 56 M40 60 L29 62 M56 58 L68 56 M56 60 L67 62' },
  ],
  mouse: [
    { hatch: circle(56, 40, 6), spacing: 1.6 },
    { hatch: 'M24 72 C40 76 60 76 72 70 C66 74 50 76 24 74 Z', spacing: 1.8 },
    {
      role: 'outline',
      d: 'M14 66 C14 50 30 42 48 44 C62 46 72 54 76 62 L84 66 L76 68 C70 72 62 74 48 74 L20 74 C16 74 14 70 14 66 Z',
    },
    { role: 'outline', d: circle(56, 40, 9) },
    { fill: circle(70, 58, 2) },
    { fill: circle(84, 66, 1.6) },
    { d: 'M14 70 C6 72 6 84 16 84 C24 84 26 90 20 92', w: 2.2 },
    { role: 'thin', d: 'M80 64 L90 60 M80 68 L90 70' },
    { d: 'M30 74 L28 80 M44 74 L44 80', w: 2 },
  ],
  fish: [
    { hatch: 'M68 46 L86 32 L84 48 L86 62 Z', spacing: 1.8 },
    { role: 'outline', d: 'M16 48 C26 30 56 28 70 46 C56 64 26 66 16 48 Z' },
    { role: 'outline', d: 'M68 46 L86 32 L84 48 L86 62 Z' },
    { fill: circle(29, 44, 2.6) },
    { d: 'M38 36 C42 44 42 52 38 60', w: 2 },
    { d: 'M40 31 C46 23 54 25 58 33', w: 2.2 },
    {
      role: 'thin',
      d: 'M48 42 C50 44 50 46 48 48 M56 42 C58 44 58 46 56 48 M52 50 C54 52 54 54 52 56',
    },
  ],
  horse: [
    { hatch: 'M62 36 C66 30 68 22 72 16 L70 30 L64 38 Z', spacing: 1.6 },
    {
      role: 'outline',
      d: 'M28 46 C28 38 36 34 46 36 L62 36 C66 30 68 22 72 16 L76 12 L78 18 C84 22 88 28 86 32 L78 32 C76 38 74 44 72 50 C72 56 70 60 66 60 L34 60 C30 60 28 56 28 50 Z',
    },
    { role: 'outline', d: 'M34 60 L32 86' },
    { role: 'outline', d: 'M41 60 L41 86' },
    { role: 'outline', d: 'M61 60 L59 86' },
    { role: 'outline', d: 'M68 58 L70 86' },
    { d: 'M28 44 C20 46 16 56 18 68', w: 3.2 },
    { fill: circle(78, 22, 1.8) },
  ],
  pig: [
    { hatch: 'M24 58 C30 68 46 72 60 70 C70 68 76 62 78 58 C68 64 50 66 24 58 Z', spacing: 2 },
    {
      role: 'outline',
      d: 'M20 50 C20 36 34 30 50 30 C66 30 76 38 78 46 L86 44 C88 44 90 48 88 52 L86 58 L78 58 C76 66 66 72 50 72 C34 72 20 64 20 50 Z',
    },
    { d: 'M64 33 L70 22 L74 36', w: 2.4 },
    { fill: circle(72, 42, 2) },
    { fill: circle(86, 50, 1.2) },
    { role: 'outline', d: 'M30 70 L30 82' },
    { role: 'outline', d: 'M40 72 L40 84' },
    { role: 'outline', d: 'M60 72 L60 84' },
    { role: 'outline', d: 'M68 68 L68 80' },
    { d: 'M20 48 C12 46 12 38 18 38 C22 38 22 44 16 44', w: 2.2 },
  ],
  cow: [
    { hatch: 'M28 34 C34 34 38 40 36 46 C34 52 26 50 24 44 C22 38 24 34 28 34 Z', spacing: 1.4 },
    { hatch: 'M46 46 C52 44 58 48 56 54 C54 60 44 60 42 54 C40 50 42 46 46 46 Z', spacing: 1.4 },
    { hatch: 'M54 33 L62 33 C64 36 62 41 58 41 C54 41 52 37 54 33 Z', spacing: 1.4 },
    {
      hatch: 'M71 40 C71 36 74 34 79 34 C84 34 87 36 87 40 C87 46 84 49 79 49 C74 49 71 46 71 40 Z',
      spacing: 2,
      op: 0.5,
    },
    { role: 'thin', d: 'M28 34 C34 34 38 40 36 46 C34 52 26 50 24 44 C22 38 24 34 28 34 Z' },
    { role: 'thin', d: 'M46 46 C52 44 58 48 56 54 C54 60 44 60 42 54 C40 50 42 46 46 46 Z' },
    {
      role: 'outline',
      d: 'M14 40 C14 34 20 32 28 32 L60 32 C64 32 66 36 66 40 L66 60 C66 64 62 66 58 66 L20 66 C16 66 14 62 14 58 Z',
    },
    { role: 'outline', d: 'M20 66 L20 86 M28 66 L28 86 M52 66 L52 86 M60 66 L60 86' },
    { fill: 'M18 84 L23 84 L23 88 L18 88 Z' },
    { fill: 'M26 84 L31 84 L31 88 L26 88 Z' },
    { fill: 'M50 84 L55 84 L55 88 L50 88 Z' },
    { fill: 'M58 84 L63 84 L63 88 L58 88 Z' },
    { d: 'M36 66 C36 72 44 72 44 66 M38 70 L38 74 M42 70 L42 74', w: 2 },
    { d: 'M14 40 C8 44 8 56 9 64', w: 2.2 },
    { hatch: 'M9 62 C5 64 5 70 9 71 C13 70 13 64 9 62 Z', spacing: 1.2 },
    { d: 'M9 62 C5 64 5 70 9 71 C13 70 13 64 9 62 Z', w: 1.8 },
    { role: 'outline', d: 'M68 30 C68 22 73 18 79 18 C85 18 90 22 90 30 L90 40 L68 40 Z' },
    {
      role: 'outline',
      d: 'M71 40 C71 36 74 34 79 34 C84 34 87 36 87 40 C87 46 84 49 79 49 C74 49 71 46 71 40 Z',
    },
    { fill: circle(75, 42, 1.4) },
    { fill: circle(83, 42, 1.4) },
    { fill: circle(74, 27, 1.7) },
    { fill: circle(84, 27, 1.7) },
    { d: 'M71 21 C68 18 67 14 69 10 M87 21 C90 18 91 14 89 10', w: 2.6 },
    { d: 'M68 25 L61 22 L66 29 M90 25 L95 22 L92 29', w: 2 },
  ],
  sheep: [
    { hatch: 'M10 38 C4 38 2 42 4 44 C6 46 10 44 12 42 Z', spacing: 1.2 },
    { hatch: 'M28 36 L34 32 L33 40 Z', spacing: 1.2 },
    { role: 'outline', d: 'M42 66 L42 84 M50 67 L50 84 M64 67 L64 84 M72 64 L72 84' },
    { fill: 'M40 83 L45 83 L45 87 L40 87 Z' },
    { fill: 'M48 83 L53 83 L53 87 L48 87 Z' },
    { fill: 'M62 83 L67 83 L67 87 L62 87 Z' },
    { fill: 'M70 83 L75 83 L75 87 L70 87 Z' },
    { role: 'outline', d: fleece(57, 50, 25, 17, 13) },
    {
      role: 'thin',
      d: 'M46 44 C48 41 52 42 52 45 M58 52 C60 49 64 50 64 53 M66 42 C68 39 72 40 72 43 M44 56 C46 53 50 54 50 57',
    },
    { d: 'M10 38 C4 38 2 42 4 44 C6 46 10 44 12 42 M28 36 L34 32 L33 40', w: 2 },
    {
      role: 'outline',
      d: 'M10 42 C10 34 16 31 21 31 C27 31 32 35 31 44 C30 54 26 60 20 60 C14 60 10 52 10 42 Z',
    },
    { role: 'thin', d: fleece(21, 31, 7, 4, 6) },
    { fill: circle(16, 43, 1.7) },
    { fill: circle(25, 43, 1.7) },
    { role: 'thin', d: 'M17 53 C19 55 22 55 24 53' },
  ],
  bird: [
    { hatch: 'M28 50 C36 46 48 48 52 56 C44 60 34 60 28 50 Z', spacing: 1.8 },
    {
      role: 'outline',
      d: 'M18 56 C18 44 30 38 44 40 C52 42 58 46 60 52 C62 62 54 70 42 70 C30 70 18 66 18 56 Z',
    },
    { role: 'outline', d: circle(62, 36, 11) },
    { d: 'M72 33 L84 37 L72 41', w: 2.4 },
    { fill: circle(64, 34, 2) },
    { d: 'M28 50 C36 46 48 48 52 56 C44 60 34 60 28 50 Z', w: 2 },
    { d: 'M20 56 L6 48 L10 60 Z', w: 2.2 },
    { role: 'thin', d: 'M38 70 L36 82 M46 70 L46 82 M32 82 L40 82 M42 82 L50 82' },
    { d: 'M14 85 L80 85', w: 3 },
  ],
  duck: [
    { hatch: 'M72 32 L88 34 C88 38 80 40 73 37 Z', spacing: 1.4 },
    { hatch: 'M34 58 C44 54 56 58 60 66 C50 70 40 68 34 58 Z', spacing: 1.8 },
    {
      role: 'outline',
      d: 'M16 58 C16 50 26 46 40 48 L56 52 C60 46 74 46 80 56 C84 66 76 76 60 76 L34 76 C22 76 16 68 16 58 Z',
    },
    { role: 'outline', d: circle(62, 32, 12) },
    { role: 'outline', d: 'M72 32 L88 34 C88 38 80 40 73 37' },
    { fill: circle(64, 29, 2) },
    { d: 'M34 58 C44 54 56 58 60 66 C50 70 40 68 34 58 Z', w: 2 },
    {
      role: 'thin',
      d: 'M8 84 C14 80 20 88 26 84 C32 80 38 88 44 84 C50 80 56 88 62 84 C68 80 74 88 86 84',
    },
  ],
  chicken: [
    { hatch: 'M60 20 C60 14 64 14 66 18 C68 12 72 14 72 20 Z', spacing: 1.4 },
    { hatch: 'M32 50 C42 44 54 48 58 58 C48 64 38 62 32 50 Z', spacing: 1.8 },
    {
      role: 'outline',
      d: 'M22 56 C20 40 30 30 44 32 L52 34 C54 24 62 18 70 22 C76 26 76 34 72 40 C74 52 70 66 56 72 L40 72 C28 72 22 66 22 56 Z',
    },
    { d: 'M60 20 C60 14 64 14 66 18 C68 12 72 14 72 20', w: 2.2 },
    { d: 'M76 29 L84 32 L76 35', w: 2.2 },
    { role: 'thin', d: 'M74 38 C74 43 70 45 70 40' },
    { fill: circle(70, 28, 1.8) },
    { d: 'M32 50 C42 44 54 48 58 58 C48 64 38 62 32 50 Z', w: 2 },
    { d: 'M24 52 L12 38 L15 50 L8 46 L17 60', w: 2.2 },
    { d: 'M44 72 L42 84 M54 72 L56 84', w: 2.4 },
    { role: 'thin', d: 'M38 84 L46 84 M52 84 L60 84' },
  ],
  frog: [
    { hatch: circle(48, 62, 13, 8), spacing: 2, op: 0.5 },
    ...pair({ role: 'outline', d: 'M24 58 C12 58 8 70 16 76 L32 76' }),
    ...pair({ d: 'M16 76 L8 82 M19 77 L15 85 M23 77 L23 85', w: 2 }),
    {
      role: 'outline',
      d: 'M24 50 C22 44 24 40 28 38 C26 30 32 24 38 26 C42 27 44 32 44 35 L52 35 C52 32 54 27 58 26 C64 24 70 30 68 38 C72 40 74 44 72 50 C76 56 74 66 66 70 C60 74 36 74 30 70 C22 66 20 56 24 50 Z',
    },
    ...pair({ d: circle(36, 33, 4.6), w: 1.8 }),
    ...pair({ fill: circle(36, 33.5, 2.4) }),
    { d: 'M30 50 C40 58 56 58 66 50', w: 2.2 },
    ...pair({ fill: circle(45, 44, 1) }),
    ...pair({ d: 'M40 72 L38 82 M38 82 L33 85 M38 82 L38 86 M38 82 L42 85', w: 2 }),
  ],
  lion: [
    { hatch: scallop(48, 50, 30, 38, 14) + ' ' + lionFace, spacing: 2.2 },
    { role: 'outline', d: scallop(48, 50, 30, 38, 14) },
    { role: 'outline', d: lionFace },
    { fill: circle(41, 46, 2.2) },
    { fill: circle(55, 46, 2.2) },
    { d: 'M44 54 L52 54 L48 58 Z', w: 2 },
    { role: 'thin', d: 'M48 58 L48 62 M42 63 C45 66 51 66 54 63' },
    ...both('M34 36 C32 30 36 28 40 32', { w: 2 }),
  ],
  tiger: [
    { hatch: `${tigerFace} ${muzzle}`, spacing: 2.4, op: 0.5 },
    ...pair({ hatch: circle(28, 28, 7), spacing: 1.4 }),
    ...pair({ role: 'outline', d: circle(28, 28, 7) }),
    { role: 'outline', d: tigerFace },
    { role: 'outline', d: muzzle },
    // смуги: лоб і щоки
    { fill: 'M44 24 L46 36 L48 24 Z' },
    { fill: 'M48 24 L50 36 L52 24 Z' },
    ...pair({ fill: 'M36 27 L42 37 L39 26 Z' }),
    ...pair({ fill: 'M17 54 L30 56 L18 58 Z' }),
    ...pair({ fill: 'M20 64 L31 63 L22 68 Z' }),
    ...pair({ fill: 'M25 44 L32 48 L26 47 Z' }),
    { fill: circle(39, 46, 2.4) },
    { fill: circle(57, 46, 2.4) },
    { fill: 'M44 55 L52 55 L48 60 Z' },
    { role: 'thin', d: 'M48 60 L48 64 M43 66 C46 68 50 68 53 66' },
    ...pair({ role: 'thin', d: 'M36 62 L24 60 M36 65 L25 67' }),
  ],
  bear: [
    { hatch: circle(26, 28, 5), spacing: 1.6 },
    { hatch: circle(70, 28, 5), spacing: 1.6 },
    { hatch: 'M66 34 C74 42 76 56 70 66 C66 74 58 78 52 79 C64 68 68 50 66 34 Z', spacing: 2.4 },
    { role: 'outline', d: circle(26, 28, 10) },
    { role: 'outline', d: circle(70, 28, 10) },
    { role: 'outline', d: circle(48, 52, 27, 26) },
    { d: circle(48, 63, 11, 9), w: 2.2 },
    { fill: circle(48, 59, 3.6, 2.8) },
    { role: 'thin', d: 'M48 62 L48 67 M42 68 C45 71 51 71 54 68' },
    { fill: circle(37, 46, 2.4) },
    { fill: circle(59, 46, 2.4) },
  ],

  monkey: [
    { hatch: monkeyHead + ' ' + monkeyFace, spacing: 2.2 },
    { hatch: circle(20, 46, 5), spacing: 1.6 },
    { hatch: circle(76, 46, 5), spacing: 1.6 },
    { role: 'outline', d: circle(20, 46, 9) },
    { role: 'outline', d: circle(76, 46, 9) },
    { role: 'outline', d: monkeyHead },
    { d: monkeyFace, w: 2.2 },
    { fill: circle(41, 46, 2.2) },
    { fill: circle(55, 46, 2.2) },
    { fill: circle(45, 58, 1.2) },
    { fill: circle(51, 58, 1.2) },
    { role: 'thin', d: 'M40 64 C45 68 51 68 56 64' },
  ],
  elephant: [
    {
      hatch: 'M40 30 C50 28 54 38 52 48 C50 56 44 60 38 56 C36 48 36 38 40 30 Z',
      spacing: 2,
      op: 0.7,
    },
    {
      role: 'outline',
      d: 'M44 30 C38 24 26 24 20 30 C14 36 14 44 16 50 C14 60 13 72 18 80 C20 83 25 82 24 78 C21 70 22 60 25 54 C28 58 32 60 34 60 L34 86 L44 86 L44 68 L62 68 L62 86 L72 86 L72 66 C78 64 84 58 84 48 C84 34 72 26 58 26 C52 26 48 27 44 30 Z',
    },
    { d: 'M40 30 C50 28 54 38 52 48 C50 56 44 60 38 56 C36 48 36 38 40 30 Z', w: 2.4 },
    { fill: circle(27, 40, 1.9) },
    { d: 'M26 56 C28 61 32 62 35 59', w: 2 },
    { d: 'M84 48 C88 52 90 58 88 64', w: 2 },
    { role: 'thin', d: 'M19 64 L23 64 M18 70 L22 70 M34 82 L44 82 M62 82 L72 82' },
  ],
  snake: [
    { hatch: snakeBody, spacing: 2.2, op: 0.55 },
    { role: 'outline', d: snakeBody },
    {
      role: 'thin',
      d: 'M16 64 L20 70 M28 58 L28 64 M42 70 L38 74 M52 78 L52 84 M62 70 L67 72 M66 56 L71 58 M68 46 L74 48',
    },
    { role: 'outline', d: 'M64 34 C64 26 72 22 80 24 C88 26 90 32 86 36 C82 40 70 40 64 34 Z' },
    { fill: circle(77, 29, 1.8) },
    { d: 'M88 33 L93 33 L96 30 M93 33 L96 36', w: 1.6 },
  ],
  spider: [
    { hatch: circle(48, 56, 12), spacing: 1.8 },
    { role: 'thin', d: 'M48 29 L48 4' },
    ...both('M38 50 L24 40 L14 48', { w: 2.4 }),
    ...both('M37 55 L20 52 L10 60', { w: 2.4 }),
    ...both('M38 61 L22 66 L14 76', { w: 2.4 }),
    ...both('M41 65 L32 76 L28 88', { w: 2.4 }),
    { role: 'outline', d: circle(48, 56, 12) },
    { role: 'outline', d: circle(48, 37, 7) },
    { fill: circle(45, 36, 1.4) },
    { fill: circle(51, 36, 1.4) },
  ],
  bee: [
    { hatch: 'M46 44 C34 40 30 22 38 18 C46 14 52 30 46 44 Z', spacing: 2.4, op: 0.5 },
    { hatch: 'M52 44 C52 30 62 16 68 20 C74 26 64 40 52 44 Z', spacing: 2.4, op: 0.5 },
    { d: 'M46 44 C34 40 30 22 38 18 C46 14 52 30 46 44 Z', w: 2.2 },
    { d: 'M52 44 C52 30 62 16 68 20 C74 26 64 40 52 44 Z', w: 2.2 },
    { fill: 'M34 45.4 C33 52 33 64 34 70.6 L40 72.4 C39 64 39 52 40 43.6 Z' },
    { fill: 'M48 43 C47 52 47 64 48 73 L54 72 C53 64 53 52 54 44 Z' },
    { fill: 'M60 46.4 C59 52 59 64 60 69.6 L64 66.6 C63.5 62 63.5 54 64 49.4 Z' },
    { role: 'outline', d: circle(46, 58, 22, 15) },
    { role: 'outline', d: circle(76, 55, 8) },
    { d: 'M24 56 L15 58 L24 61', w: 2.2 },
    { d: 'M78 47 C80 40 84 37 89 37 M73 47 C72 40 74 35 78 32', w: 1.8 },
    { fill: circle(79, 53, 1.7) },
    { role: 'thin', d: 'M76 58 C78 60 81 60 82 58' },
    { d: 'M38 72 L35 80 M46 73 L46 81 M55 72 L58 80', w: 2 },
  ],
  butterfly: [
    ...pair({
      hatch: 'M51 44 C56 22 72 12 84 18 C92 24 86 40 72 46 C64 48 56 47 51 46 Z',
      spacing: 2.4,
      op: 0.5,
    }),
    ...pair({
      role: 'outline',
      d: 'M51 44 C56 22 72 12 84 18 C92 24 86 40 72 46 C64 48 56 47 51 46',
    }),
    ...pair({
      role: 'outline',
      d: 'M51 50 C60 50 74 54 76 66 C76 76 64 80 58 74 C54 68 52 60 51 50',
    }),
    ...pair({ d: circle(71, 31, 5), w: 2 }),
    ...pair({ fill: circle(64, 66, 3) }),
    {
      hatch: 'M48 34 C51 34 52 40 52 50 C52 62 50 74 48 76 C46 74 44 62 44 50 C44 40 45 34 48 34 Z',
      spacing: 1.2,
    },
    {
      role: 'outline',
      d: 'M48 34 C51 34 52 40 52 50 C52 62 50 74 48 76 C46 74 44 62 44 50 C44 40 45 34 48 34 Z',
    },
    { role: 'outline', d: circle(48, 29, 4.5) },
    ...pair({ d: 'M50 25 C53 16 57 12 61 10', w: 1.8 }),
    ...pair({ fill: circle(61, 10, 1.9) }),
  ],
};

export default animals;
