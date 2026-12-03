// Pen-піктограми теми «Їжа і напої» (DS v1.3 §9A, еталон — яблуко з 02_LEARN_WORDS). Полотно 96×96.
import { circle, type PenLayer } from '../../../packages/content-tools/src/media/pen.ts';
import { pair } from './lib/shapes.ts';

const meatChunk =
  'M73.8 68.2 L72.1 72.3 L67.4 73.6 L62.1 73.2 L57.7 73.7 L53.3 74.3 L48.6 73.7 L43.6 72.7 L38.3 71.7 L33.2 68.9 L30.2 64.0 L28.2 59.2 L25.1 55.3 L21.5 51.3 L19.5 46.7 L18.8 42.0 L18.5 37.4 L20.0 33.4 L24.1 31.2 L27.9 29.5 L30.0 26.2 L32.7 22.7 L37.2 21.6 L42.4 22.3 L47.4 23.3 L52.4 25.3 L56.6 28.9 L60.7 31.9 L65.8 34.0 L71.0 37.1 L73.8 41.9 L74.5 46.7 L75.3 51.2 L75.7 55.6 L74.6 59.5 L73.8 63.4 Z';

const apple =
  'M48 30 C40 24 26 26 21 38 C16 50 21 66 30 74 C35 79 41 80 48 77 C55 80 61 79 66 74 C75 66 80 50 75 38 C70 26 56 24 48 30 Z';
const appleLeaf = 'M50 24 C54 14 64 10 73 11 C70 20 61 26 50 24 Z';
const bowl = (top: number, bottom: number) =>
  `M13 ${top} L83 ${top} C83 ${top + 20} 68 ${bottom} 48 ${bottom} C28 ${bottom} 13 ${top + 20} 13 ${top} Z`;
const bowlShade = (top: number, bottom: number) =>
  `M48 ${bottom} C68 ${bottom} 83 ${top + 20} 83 ${top + 2} C76 ${top + 16} 64 ${bottom - 8} 48 ${bottom} Z`;

const food: Record<string, PenLayer[]> = {
  apple: [
    { hatch: 'M58 33 C71 33 78 46 75 58 C72 68 64 75 55 77 C63 66 65 49 58 33 Z', spacing: 2.6 },
    { hatch: appleLeaf, spacing: 2.2, angle: -60 },
    { role: 'outline', d: apple, inner: 0.9 },
    { d: 'M48 32 C48 24 47 19 45 14', w: 3.2 },
    { d: appleLeaf },
    { role: 'thin', d: 'M52 23 C58 19 64 15 70 12' },
    { role: 'thin', d: 'M61 41 C66 50 65 62 59 70' },
  ],
  banana: [
    {
      hatch: 'M14 42 C18 66 40 84 62 78 C76 74 84 58 82 34 C76 52 64 62 48 62 C34 62 22 54 14 42 Z',
      spacing: 1.8,
    },
    {
      role: 'outline',
      d: 'M12 36 C14 64 38 86 62 80 C80 76 88 56 84 28 C82 22 78 20 74 22 C74 44 62 56 46 56 C32 56 22 48 16 36 C15 34 12 34 12 36 Z',
    },
    { role: 'thin', d: 'M18 42 C26 60 44 70 62 68 C74 66 80 54 80 38' },
    { fill: 'M74 22 L74 12 L80 10 L84 22 C82 20 78 20 74 22 Z' },
    { fill: 'M12 36 C12 33 15 33 16 36 L14 40 Z' },
  ],

  orange: [
    { hatch: 'M62 26 C78 34 82 58 72 74 C66 80 58 82 52 82 C66 70 70 46 62 26 Z', spacing: 2.6 },
    { hatch: 'M50 22 C56 14 66 12 72 14 C68 22 58 26 50 22 Z', spacing: 2, angle: -60 },
    { role: 'outline', d: circle(48, 52, 30), inner: 0.9 },
    { d: 'M50 22 C56 14 66 12 72 14 C68 22 58 26 50 22 Z' },
    { d: 'M48 23 L47 17', w: 3 },
    { fill: circle(38, 46, 1) },
    { fill: circle(56, 40, 1) },
    { fill: circle(44, 62, 1) },
    { fill: circle(60, 58, 1) },
    { fill: circle(32, 58, 1) },
    { role: 'thin', d: 'M28 44 C30 38 34 34 40 31' },
  ],
  grape: [
    { hatch: circle(48, 72, 8), spacing: 2.4 },
    { hatch: circle(64, 44, 8), spacing: 2.4 },
    { hatch: 'M50 22 C42 14 32 14 26 18 C32 26 42 26 50 22 Z', spacing: 2, angle: -30 },
    { d: circle(32, 44, 8) },
    { d: circle(48, 44, 8) },
    { d: circle(64, 44, 8) },
    { d: circle(40, 58, 8) },
    { d: circle(56, 58, 8) },
    { d: circle(48, 72, 8) },
    { d: 'M48 36 C48 28 50 20 55 14', w: 3 },
    { d: 'M50 22 C42 14 32 14 26 18 C32 26 42 26 50 22 Z' },
  ],
  lemon: [
    { hatch: 'M28 72 C40 79 60 80 72 70 C78 64 82 58 82 54 C70 64 52 70 28 72 Z', spacing: 2.4 },
    {
      role: 'outline',
      d: 'M16 52 C20 36 34 26 50 26 C64 26 76 34 81 46 L88 51 L81 56 C76 69 62 78 48 78 C34 78 21 69 16 57 L9 52 Z',
      inner: 0.9,
    },
    { role: 'thin', d: 'M27 45 C33 38 41 35 50 34' },
  ],
  strawberry: [
    { hatch: 'M64 36 C78 42 80 56 72 68 C66 76 58 82 52 84 C64 70 68 52 64 36 Z', spacing: 2.4 },
    {
      role: 'outline',
      d: 'M48 32 C66 30 80 38 78 52 C76 68 60 84 48 86 C36 84 20 68 18 52 C16 38 30 30 48 32 Z',
    },
    { d: 'M28 36 L40 30 L37 21 L48 27 L59 21 L56 30 L68 36', w: 2.6 },
    { d: 'M48 27 L48 16', w: 3 },
    { role: 'thin', d: 'M34 44 L35 47' },
    { role: 'thin', d: 'M46 42 L47 45' },
    { role: 'thin', d: 'M58 44 L59 47' },
    { role: 'thin', d: 'M30 56 L31 59' },
    { role: 'thin', d: 'M42 54 L43 57' },
    { role: 'thin', d: 'M54 56 L55 59' },
    { role: 'thin', d: 'M38 66 L39 69' },
    { role: 'thin', d: 'M50 68 L51 71' },
    { role: 'thin', d: 'M46 78 L47 81' },
  ],
  tomato: [
    { hatch: 'M60 36 C73 40 80 52 78 62 C76 73 66 81 55 83 C66 72 68 52 60 36 Z', spacing: 2.6 },
    {
      role: 'outline',
      d: 'M48 32 C30 30 16 42 17 58 C18 74 32 84 48 84 C64 84 78 74 79 58 C80 42 66 30 48 32 Z',
      inner: 0.9,
    },
    { d: 'M48 33 L39 24 L46 30 L43 19 L50 29 L57 20 L54 30 L63 25 L52 34', w: 2.4 },
    { d: 'M49 29 C49 23 51 19 54 17', w: 3 },
    { role: 'thin', d: 'M27 50 C30 43 35 39 41 38' },
  ],
  potato: [
    { hatch: 'M52 76 C66 76 80 66 80 50 C76 61 66 70 52 76 Z', spacing: 2.4 },
    {
      role: 'outline',
      d: 'M20 50 C18 40 24 31 34 29 C40 27 46 30 52 28 C64 25 78 32 80 46 C82 58 76 70 64 74 C56 77 48 75 40 76 C28 77 21 64 20 50 Z',
      inner: 0.9,
    },
    { role: 'thin', d: 'M33 41 C34 43 36 43 37 42' },
    { role: 'thin', d: 'M61 37 C62 39 64 39 65 38' },
    { role: 'thin', d: 'M66 58 C67 60 69 60 70 59' },
    { role: 'thin', d: 'M47 67 C48 69 50 69 51 68' },
    { role: 'thin', d: 'M48 46 C49 48 51 48 52 47' },
  ],

  carrot: [
    { hatch: 'M58 30 C66 34 68 42 64 48 L32 82 L46 56 Z', spacing: 2.4 },
    {
      role: 'outline',
      d: 'M58 30 C66 34 68 42 64 48 L30 84 C27 87 23 84 25 80 L52 34 C54 30 56 29 58 30 Z',
    },
    { d: 'M60 31 C60 21 56 15 50 10', w: 2.6 },
    { d: 'M62 32 C66 23 72 19 80 18', w: 2.6 },
    { d: 'M64 34 C71 31 79 33 85 39', w: 2.6 },
    { role: 'thin', d: 'M42 58 L48 60' },
    { role: 'thin', d: 'M49 47 L55 49' },
    { role: 'thin', d: 'M34 70 L39 71' },
  ],
  bread: [
    {
      hatch: 'M14 59 C30 55 66 55 82 59 L82 72 C82 76 80 78 76 78 L20 78 C16 78 14 76 14 72 Z',
      spacing: 2.6,
      op: 0.55,
    },
    {
      role: 'outline',
      d: 'M14 56 C14 40 30 32 48 32 C66 32 82 40 82 56 L82 72 C82 76 80 78 76 78 L20 78 C16 78 14 76 14 72 Z',
    },
    { d: 'M14 59 C30 55 66 55 82 59' },
    { role: 'thin', d: 'M30 40 L36 48' },
    { role: 'thin', d: 'M44 36 L50 46' },
    { role: 'thin', d: 'M58 36 L64 46' },
  ],
  cheese: [
    { hatch: 'M14 60 L72 30 L84 44 Z', spacing: 2.4 },
    { role: 'outline', d: 'M14 60 L72 30 L84 44 L84 74 L14 74 Z' },
    { d: 'M14 60 L84 44' },
    { d: circle(34, 64, 4), w: 2 },
    { d: circle(54, 62, 3), w: 2 },
    { d: circle(70, 64, 4.5), w: 2 },
  ],
  egg: [
    { hatch: 'M60 22 C72 34 78 50 74 66 C70 76 62 82 54 84 C66 70 68 44 60 22 Z', spacing: 2.6 },
    {
      role: 'outline',
      d: 'M48 14 C64 14 76 38 76 56 C76 74 64 84 48 84 C32 84 20 74 20 56 C20 38 32 14 48 14 Z',
      inner: 0.9,
    },
    { role: 'thin', d: 'M32 38 C34 32 38 26 42 24' },
  ],
  cake: [
    { hatch: 'M16 63 L80 63 L80 80 L16 80 Z', spacing: 2.6, op: 0.55 },
    { role: 'outline', d: 'M16 50 L80 50 L80 80 L16 80 Z' },
    {
      role: 'thin',
      d: 'M16 58 C20 63 24 63 28 58 C32 63 36 63 40 58 C44 63 48 63 52 58 C56 63 60 63 64 58 C68 63 72 63 76 58 L80 58',
    },
    { d: 'M8 84 L88 84' },
    { d: 'M34 50 L34 36' },
    { d: 'M48 50 L48 33' },
    { d: 'M62 50 L62 36' },
    { role: 'thin', d: 'M34 32 C31 29 33 25 34 22 C35 25 37 29 34 32 Z' },
    { role: 'thin', d: 'M48 29 C45 26 47 22 48 19 C49 22 51 26 48 29 Z' },
    { role: 'thin', d: 'M62 32 C59 29 61 25 62 22 C63 25 65 29 62 32 Z' },
  ],
  biscuit: [
    { hatch: 'M62 26 C78 34 82 58 72 74 C66 80 58 82 52 82 C66 70 70 46 62 26 Z', spacing: 2.6 },
    { role: 'outline', d: circle(48, 52, 30), inner: 0.9 },
    { fill: circle(36, 40, 3) },
    { fill: circle(55, 35, 2.6) },
    { fill: circle(62, 56, 3) },
    { fill: circle(42, 64, 3) },
    { fill: circle(30, 55, 2.2) },
    { fill: circle(51, 50, 2.2) },
    { fill: circle(56, 70, 2) },
  ],
  sweet: [
    { hatch: circle(48, 48, 18, 13), spacing: 2.2, op: 0.5 },
    ...pair({ hatch: 'M31 43 L12 32 C9 40 9 56 12 64 L31 53 Z', spacing: 2.4, op: 0.5 }),
    ...pair({ role: 'outline', d: 'M31 43 L12 32 C9 40 9 56 12 64 L31 53' }),
    ...pair({ d: 'M14 38 L27 46 M14 58 L27 50', w: 1.6 }),
    { role: 'outline', d: circle(48, 48, 18, 13) },
    { d: 'M38 37 C34 44 34 54 40 60 M50 35 C44 42 44 54 50 61 M60 37 C55 44 55 54 60 60', w: 2.2 },
  ],
  chocolate: [
    { hatch: 'M22 52 L74 52 L74 86 L22 86 Z', spacing: 2.6, op: 0.6 },
    { role: 'outline', d: 'M24 52 L24 17 C24 15 25 14 27 14 L69 14 C71 14 72 15 72 17 L72 52' },
    {
      role: 'outline',
      d: 'M22 52 L28 49 L34 53 L40 49 L46 53 L52 49 L58 53 L64 49 L70 53 L74 51 L74 86 L22 86 Z',
    },
    { role: 'thin', d: 'M48 14 L48 50' },
    { role: 'thin', d: 'M24 26 L72 26' },
    { role: 'thin', d: 'M24 38 L72 38' },
  ],
  'ice cream': [
    {
      hatch: 'M56 16 C66 20 72 30 70 36 C73 40 72 45 68 46 L60 46 C66 36 64 24 56 16 Z',
      spacing: 2.4,
    },
    { role: 'outline', d: 'M30 47 L66 47 L48 88 Z' },
    { role: 'thin', d: 'M36 53 L54 72' },
    { role: 'thin', d: 'M45 49 L59 63' },
    { role: 'thin', d: 'M60 53 L42 72' },
    { role: 'thin', d: 'M51 49 L37 62' },
    {
      role: 'outline',
      d: 'M28 46 C24 46 22 40 26 36 C24 24 34 14 48 14 C62 14 72 24 70 36 C74 40 72 46 68 46 Z',
    },
    { role: 'thin', d: 'M40 46 C40 51 42 53 44 50' },
  ],
  pizza: [
    { hatch: circle(46, 40, 5), spacing: 1.8 },
    { hatch: circle(36, 54, 4), spacing: 1.8 },
    { hatch: circle(57, 56, 4.5), spacing: 1.8 },
    { hatch: circle(48, 70, 3.5), spacing: 1.8 },
    { role: 'outline', d: 'M48 87 L15 26 C34 17 62 17 81 26 Z' },
    { d: 'M18 31 C36 23 60 23 78 31', w: 3 },
    { d: circle(46, 40, 5), w: 2 },
    { d: circle(36, 54, 4), w: 2 },
    { d: circle(57, 56, 4.5), w: 2 },
    { d: circle(48, 70, 3.5), w: 2 },
  ],
  burger: [
    {
      hatch:
        'M16 56 L80 56 C82 56 84 58 84 61 C84 64 82 66 80 66 L16 66 C14 66 12 64 12 61 C12 58 14 56 16 56 Z',
      spacing: 1.8,
    },
    { role: 'outline', d: 'M16 46 C16 26 30 18 48 18 C66 18 80 26 80 46 Z' },
    { d: 'M13 50 C19 46 24 54 30 50 C36 46 40 54 46 50 C52 46 56 54 62 50 C68 46 72 54 83 50' },
    {
      d: 'M16 56 L80 56 C82 56 84 58 84 61 C84 64 82 66 80 66 L16 66 C14 66 12 64 12 61 C12 58 14 56 16 56 Z',
    },
    { role: 'outline', d: 'M16 70 L80 70 C80 78 74 82 66 82 L30 82 C22 82 16 78 16 70 Z' },
    { role: 'thin', d: 'M36 30 L38 29' },
    { role: 'thin', d: 'M48 26 L50 26' },
    { role: 'thin', d: 'M60 30 L62 31' },
    { role: 'thin', d: 'M42 38 L44 37' },
    { role: 'thin', d: 'M56 38 L58 39' },
  ],
  sandwich: [
    { hatch: 'M16 58 L80 58 L80 66 L16 66 Z', spacing: 1.8 },
    { role: 'outline', d: 'M16 58 L48 18 L80 58 Z', inner: 0.82 },
    { d: 'M13 62 C19 57 25 66 31 62 C37 57 43 66 49 62 C55 57 61 66 67 62 C73 57 78 64 83 61' },
    { role: 'outline', d: 'M16 66 L80 66 L80 76 L16 76 Z' },
  ],
  soup: [
    { hatch: bowlShade(46, 80), spacing: 2.4 },
    { role: 'outline', d: bowl(46, 80) },
    { d: circle(48, 46, 35, 5), w: 2 },
    { role: 'thin', d: 'M36 36 C32 30 40 26 36 18' },
    { role: 'thin', d: 'M48 34 C44 28 52 24 48 16' },
    { role: 'thin', d: 'M60 36 C56 30 64 26 60 18' },
    { d: 'M64 45 L82 22', w: 3 },
  ],
  salad: [
    { hatch: bowlShade(48, 80), spacing: 2.4 },
    { d: 'M22 48 C20 34 30 28 38 34 C40 22 54 20 58 32 C64 24 76 28 74 44' },
    { role: 'thin', d: 'M30 46 C32 40 36 36 40 36' },
    { role: 'thin', d: 'M46 46 C48 38 52 32 56 32' },
    { d: circle(62, 40, 5), w: 2 },
    { role: 'outline', d: bowl(48, 80) },
  ],
  rice: [
    { hatch: bowlShade(52, 82), spacing: 2.4 },
    { d: 'M18 52 C22 37 36 31 48 31 C60 31 74 37 78 52' },
    { role: 'thin', d: 'M34 44 L37 43' },
    { role: 'thin', d: 'M44 38 L47 38' },
    { role: 'thin', d: 'M54 44 L57 45' },
    { role: 'thin', d: 'M40 48 L43 48' },
    { role: 'thin', d: 'M62 48 L65 47' },
    { d: 'M58 30 L86 10', w: 3 },
    { d: 'M62 34 L89 16', w: 3 },
    { role: 'outline', d: bowl(52, 82) },
  ],
  meat: [
    { hatch: meatChunk, spacing: 2.2, op: 0.55 },
    { d: 'M14.2 26.4 L25 34.4 M17.8 21.6 L28.4 29.4', w: 2.6 },
    { d: circle(12.6, 25.2, 3.8), w: 2.4 },
    { d: circle(16.2, 20.4, 3.8), w: 2.4 },
    { d: 'M68 67.6 L80.2 76.4 M71.6 62.8 L83.8 71.6', w: 2.6 },
    { d: circle(81.8, 77.8, 3.8), w: 2.4 },
    { d: circle(85.4, 72.8, 3.8), w: 2.4 },
    { role: 'outline', d: meatChunk, inner: 0.84 },
    { role: 'thin', d: 'M30 34 C34 30 40 28 46 28' },
  ],

  sausage: [
    {
      hatch: 'M22 58 C38 64 58 66 72 63 C80 61 85 57 86 52 C80 59 68 61 56 60 C42 59 30 58 22 58 Z',
      spacing: 2,
    },
    {
      role: 'outline',
      d: 'M14 48 C14 40 22 35 31 37 C45 41 57 43 70 39 C80 36 87 42 87 51 C87 61 78 66 66 66 C54 66 42 64 30 62 C20 60 14 56 14 48 Z',
    },
    { d: 'M14 47 L7 43', w: 2.6 },
    { d: 'M87 51 L93 51', w: 2.6 },
    { role: 'thin', d: 'M26 44 C40 47 54 50 68 46' },
  ],

  milk: [
    { hatch: 'M58 30 L66 30 L66 84 L58 84 Z', spacing: 2.2 },
    { role: 'outline', d: 'M30 30 L66 30 L66 84 L30 84 Z' },
    { d: 'M30 30 L36 14 L60 14 L66 30' },
    { d: 'M36 14 L36 9 L60 9 L60 14', w: 2.2 },
    {
      d: 'M48 46 C44 54 42 58 42 62 C42 66 45 68 48 68 C51 68 54 66 54 62 C54 58 52 54 48 46 Z',
      w: 2.2,
    },
  ],
  water: [
    { hatch: 'M58 34 C66 44 72 52 72 60 C72 72 64 80 54 82 C64 72 66 56 58 34 Z', spacing: 2.4 },
    {
      role: 'outline',
      d: 'M48 12 C60 30 72 44 72 58 C72 72 62 82 48 82 C34 82 24 72 24 58 C24 44 36 30 48 12 Z',
      inner: 0.88,
    },
    { role: 'thin', d: 'M34 60 C34 52 37 46 41 42' },
  ],
  juice: [
    { hatch: 'M29 36 L67 36 L62 84 L34 84 Z', spacing: 2.6, op: 0.55 },
    { role: 'outline', d: 'M27 26 L69 26 L62 84 L34 84 Z' },
    { d: 'M29 36 C40 33 56 39 67 36', w: 2 },
    { d: 'M56 44 L66 8 L76 8', w: 2.8 },
    { d: circle(28, 25, 9), w: 2.2 },
    { role: 'thin', d: 'M28 25 L28 16' },
    { role: 'thin', d: 'M28 25 L20 21' },
    { role: 'thin', d: 'M28 25 L36 21' },
  ],
  tea: [
    { hatch: 'M58 34 L70 34 L66 68 C64 76 60 79 56 80 C62 70 62 50 58 34 Z', spacing: 2.4 },
    { role: 'outline', d: 'M18 34 L70 34 L66 68 C64 76 58 80 50 80 L38 80 C30 80 24 76 22 68 Z' },
    { d: 'M69 42 C80 40 84 50 78 58 C74 62 70 62 67 60' },
    { d: 'M10 85 C30 88 66 88 86 85' },
    { role: 'thin', d: 'M42 34 C42 26 48 22 56 22' },
    { d: 'M54 18 L64 18 L64 27 L54 27 Z', w: 2 },
  ],
  coffee: [
    { hatch: 'M56 30 L66 30 L66 74 C66 80 62 84 56 84 Z', spacing: 2.4 },
    { role: 'outline', d: 'M20 30 L66 30 L66 74 C66 80 62 84 56 84 L30 84 C24 84 20 80 20 74 Z' },
    { d: 'M66 40 C78 38 82 48 78 56 C74 62 70 62 66 60' },
    { role: 'thin', d: 'M32 22 C28 16 36 12 32 6' },
    { role: 'thin', d: 'M43 22 C39 16 47 12 43 6' },
    { role: 'thin', d: 'M54 22 C50 16 58 12 54 6' },
  ],
};

export default food;
