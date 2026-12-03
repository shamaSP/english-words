// Pen-піктограми теми «Одяг» (DS v1.3 §9A). Полотно 96×96.
import { circle, type PenLayer } from '../../../packages/content-tools/src/media/pen.ts';

const clothes: Record<string, PenLayer[]> = {
  shirt: [
    { hatch: 'M26 16 L10 32 L18 44 L26 38 Z', spacing: 2 },
    { hatch: 'M70 16 L86 32 L78 44 L70 38 Z', spacing: 2 },
    {
      role: 'outline',
      d: 'M34 12 L26 16 L10 32 L18 44 L26 38 L26 86 L70 86 L70 38 L78 44 L86 32 L70 16 L62 12',
    },
    { d: 'M34 12 L40 24 L48 16 L56 24 L62 12' },
    { role: 'thin', d: 'M48 18 L48 86' },
    { fill: circle(51, 34, 1.6) },
    { fill: circle(51, 48, 1.6) },
    { fill: circle(51, 62, 1.6) },
    { fill: circle(51, 76, 1.6) },
    { role: 'thin', d: 'M32 40 L42 40 L42 50 L32 50 Z' },
  ],
  'T-shirt': [
    {
      hatch: 'M60 12 L76 18 L88 34 L76 42 L70 36 L70 86 L62 86 C66 60 66 30 60 12 Z',
      spacing: 2.4,
    },
    {
      role: 'outline',
      d: 'M36 12 C38 18 58 18 60 12 L76 18 L88 34 L76 42 L70 36 L70 86 L26 86 L26 36 L20 42 L8 34 L20 18 Z',
    },
    { d: 'M36 12 C38 23 58 23 60 12' },
  ],
  sweater: [
    { hatch: 'M72 16 L84 30 L88 78 L78 80 L72 40 Z', spacing: 2 },
    { hatch: 'M24 16 L12 30 L8 78 L18 80 L24 40 Z', spacing: 2 },
    {
      role: 'outline',
      d: 'M36 12 C40 18 56 18 60 12 L72 16 L84 30 L88 78 L78 80 L72 40 L72 86 L24 86 L24 40 L18 80 L8 78 L12 30 L24 16 Z',
    },
    { d: 'M36 12 C38 23 58 23 60 12' },
    { role: 'thin', d: 'M24 78 L72 78' },
    { role: 'thin', d: 'M30 50 L36 44 L42 50 L48 44 L54 50 L60 44 L66 50' },
  ],
  jacket: [
    { hatch: 'M48 22 L62 12 L72 16 L84 30 L86 78 L74 78 L72 42 L72 86 L48 86 Z', spacing: 2.6 },
    {
      role: 'outline',
      d: 'M34 12 L24 16 L12 30 L10 78 L22 78 L24 42 L24 86 L72 86 L72 42 L74 78 L86 78 L84 30 L72 16 L62 12',
    },
    { d: 'M48 22 L48 86', w: 2.4 },
    { d: 'M34 12 L48 24 L62 12' },
    { d: 'M30 62 L40 58' },
    { d: 'M66 62 L56 58' },
  ],
  coat: [
    { hatch: 'M48 26 L62 8 L74 14 L84 30 L86 76 L76 76 L74 44 L76 90 L48 90 Z', spacing: 2.6 },
    {
      role: 'outline',
      d: 'M34 8 L22 14 L12 30 L10 76 L20 76 L22 44 L20 90 L76 90 L74 44 L76 76 L86 76 L84 30 L74 14 L62 8',
    },
    { d: 'M34 8 L42 30 L48 24 L54 30 L62 8' },
    { d: 'M48 26 L48 90', w: 2 },
    { d: 'M21 56 L75 56', w: 3.2 },
    { fill: circle(42, 40, 1.8) },
    { fill: circle(54, 40, 1.8) },
    { fill: circle(42, 68, 1.8) },
    { fill: circle(54, 68, 1.8) },
  ],
  dress: [
    { hatch: 'M36 41 L19 84 C25 86 31 87 37 87 L44 43 Z', spacing: 2.6 },
    { hatch: 'M38 12 L44 12 L43 30 L39 30 Z', spacing: 2 },
    {
      role: 'outline',
      d: 'M38 12 L58 12 L57 30 C61 33 62 37 60 41 L77 84 C61 89 35 89 19 84 L36 41 C34 37 35 33 39 30 Z',
    },
    { d: 'M37 41 C44 44 52 44 60 41', w: 2 },
    { role: 'thin', d: 'M39 30 C45 32 51 32 57 30' },
    { role: 'thin', d: 'M44 46 L37 84' },
    { role: 'thin', d: 'M52 46 L59 84' },
  ],
  skirt: [
    { hatch: 'M30 20 L66 20 L66 28 L30 28 Z', spacing: 1.8 },
    { hatch: 'M30 28 L14 80 C20 82 26 83 32 84 L40 28 Z', spacing: 2.6 },
    { role: 'outline', d: 'M30 20 L66 20 L66 28 L30 28 Z' },
    { role: 'outline', d: 'M30 28 L14 80 C34 86 62 86 82 80 L66 28' },
    { role: 'thin', d: 'M40 28 L32 84' },
    { role: 'thin', d: 'M48 28 L48 86' },
    { role: 'thin', d: 'M56 28 L64 84' },
  ],
  jeans: [
    { hatch: 'M24 18 L48 18 L47 36 L40 86 L20 86 Z', spacing: 2.6 },
    { role: 'outline', d: 'M24 10 L72 10 L76 86 L56 86 L49 36 L47 36 L40 86 L20 86 Z' },
    { d: 'M24 18 L72 18', w: 2 },
    { role: 'thin', d: 'M48 18 L48 34' },
    { role: 'thin', d: 'M28 18 C30 26 36 28 40 26' },
    { role: 'thin', d: 'M68 18 C66 26 60 28 56 26' },
  ],
  hat: [
    { hatch: 'M31 42 L65 42 L66 52 L30 52 Z', spacing: 1.6 },
    { hatch: 'M56 24 C62 28 66 36 66 52 L58 52 C60 40 60 30 56 24 Z', spacing: 2.2 },
    { role: 'outline', d: 'M30 52 C30 30 36 22 48 22 C60 22 66 30 66 52' },
    { role: 'outline', d: circle(48, 56, 40, 6) },
    { d: 'M31 42 L65 42', w: 2 },
  ],
  cap: [
    { hatch: 'M70 58 C80 54 92 56 94 62 C94 68 84 70 70 66 Z', spacing: 1.8 },
    {
      hatch: 'M18 60 C16 40 30 24 46 22 C40 36 40 50 44 64 C34 64 24 62 18 60 Z',
      spacing: 2.4,
      op: 0.5,
    },
    { role: 'outline', d: 'M18 60 C16 36 32 22 48 22 C64 22 76 34 76 58' },
    { role: 'outline', d: 'M70 58 C80 54 92 56 94 62 C94 68 84 70 70 66' },
    { role: 'outline', d: 'M18 60 C32 64 56 66 76 63' },
    { d: 'M47 22 C41 36 41 50 44 64 M47 22 C58 34 62 50 62 65', w: 1.8 },
    { fill: circle(47, 21, 2.4) },
    { role: 'thin', d: 'M20 54 C24 51 28 53 28 58' },
  ],
  scarf: [
    { hatch: 'M56 32 L54 80 L66 80 L68 30 Z', spacing: 2 },
    { role: 'outline', d: 'M28 18 C40 26 56 26 68 18 L72 28 C58 36 38 36 24 28 Z' },
    { role: 'outline', d: 'M56 32 L54 80 L66 80 L68 30' },
    { role: 'outline', d: 'M42 34 L34 76 L46 78 L52 34' },
    { role: 'thin', d: 'M55 80 L54 86 M58 80 L58 86 M62 80 L62 86 M65 80 L66 86' },
    { role: 'thin', d: 'M35 77 L33 83 M39 77 L38 83 M43 78 L43 84' },
    { role: 'thin', d: 'M55 50 L67 50 M55 62 L67 62' },
  ],
  glove: [
    { hatch: 'M26 76 L60 76 L58 86 L28 86 Z', spacing: 1.8 },
    {
      role: 'outline',
      d: 'M28 86 L28 70 L16 52 C14 48 18 44 22 46 L30 56 L30 22 C30 18 38 18 38 22 L38 46 L38 14 C38 10 46 10 46 14 L46 46 L46 16 C46 12 54 12 54 16 L54 48 L54 24 C54 20 62 20 62 24 L62 64 C62 72 60 76 58 86 Z',
    },
    { d: 'M26 76 L60 76', w: 2.2 },
  ],
  shoe: [
    { hatch: 'M8 70 L88 70 L88 77 L8 77 Z', spacing: 1.8 },
    {
      role: 'outline',
      d: 'M10 70 L10 52 C10 46 16 44 22 46 C30 50 38 52 44 50 L52 40 C60 44 72 52 82 56 C88 58 88 66 86 70 Z',
    },
    { role: 'outline', d: 'M8 70 L88 70 L88 77 L8 77 Z' },
    { role: 'thin', d: 'M44 52 L50 46 M49 55 L55 49 M54 58 L60 52' },
  ],
  boot: [
    { hatch: 'M20 76 L86 76 L86 84 L20 84 Z', spacing: 1.8 },
    { hatch: 'M22 10 L50 10 L50 20 L22 20 Z', spacing: 1.8 },
    { role: 'outline', d: 'M22 10 L50 10 L50 52 C64 54 80 58 84 66 L84 76 L22 76 Z' },
    { role: 'outline', d: 'M20 76 L86 76 L86 84 L20 84 Z' },
    { d: 'M22 20 L50 20', w: 2 },
  ],
  sock: [
    { hatch: 'M32 10 L60 10 L60 22 L32 22 Z', spacing: 1.8 },
    { hatch: 'M66 64 L76 68 C84 72 84 86 72 86 L66 86 C70 80 70 70 66 64 Z', spacing: 1.8 },
    {
      role: 'outline',
      d: 'M32 10 L60 10 L60 56 C60 60 62 62 66 64 L76 68 C84 72 84 86 72 86 L48 86 C38 86 32 80 32 70 Z',
    },
    { d: 'M32 22 L60 22', w: 2 },
    { role: 'thin', d: 'M38 26 L38 40 M44 26 L44 40 M50 26 L50 40 M56 26 L56 40' },
  ],
};

export default clothes;
