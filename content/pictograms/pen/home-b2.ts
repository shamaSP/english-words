// Pen-піктограми теми «Дім і речі», пакет batch-002 (DS v1.3 §9A). Полотно 96×96.
import { circle, type PenLayer } from '../../../packages/content-tools/src/media/pen.ts';

const home: Record<string, PenLayer[]> = {
  shelf: [
    { hatch: 'M8 62 L88 62 L88 68 L8 68 Z', spacing: 1.8 },
    { role: 'outline', d: 'M8 62 L88 62 L88 68 L8 68 Z' },
    { d: 'M16 68 L16 82 L30 68 M80 68 L80 82 L66 68', w: 2.4 },
    { d: 'M18 34 L28 34 L28 62 L18 62 Z', w: 2.4 },
    { d: 'M30 40 L40 40 L40 62 L30 62 Z', w: 2.4 },
    { d: 'M42 30 L52 30 L52 62 L42 62 Z', w: 2.4 },
    { hatch: 'M18 34 L28 34 L28 62 L18 62 Z', spacing: 2.2, op: 0.5 },
    { hatch: 'M42 30 L52 30 L52 62 L42 62 Z', spacing: 2.2, op: 0.5 },
    { d: 'M62 48 L78 48 L76 62 L64 62 Z', w: 2.2 },
    { role: 'thin', d: 'M70 48 C66 38 68 30 72 26 M70 48 C76 40 80 36 84 36' },
  ],
  towel: [
    { hatch: 'M62 22 L74 22 L74 78 C70 80 66 78 62 78 Z', spacing: 2 },
    { d: 'M10 14 L86 14', w: 3 },
    {
      role: 'outline',
      d: 'M22 14 L74 14 L74 78 C68 82 62 76 56 80 C50 84 44 76 38 80 C32 84 28 76 22 78 Z',
    },
    { role: 'thin', d: 'M22 58 L74 58 M22 64 L74 64 M22 22 L74 22' },
  ],
  oven: [
    { hatch: 'M22 42 L74 42 L74 72 L22 72 Z', spacing: 2.2, op: 0.35 },
    { role: 'outline', d: 'M12 18 L84 18 L84 84 L12 84 Z' },
    { d: 'M12 32 L84 32', w: 2.2 },
    { fill: circle(24, 25, 2.6) },
    { fill: circle(36, 25, 2.6) },
    { fill: circle(60, 25, 2.6) },
    { fill: circle(72, 25, 2.6) },
    { d: 'M22 42 L74 42 L74 72 L22 72 Z', w: 2.2 },
    { d: 'M26 36 L70 36', w: 3 },
    { d: 'M16 84 L16 89 M80 84 L80 89', w: 3 },
  ],
  vase: [
    { hatch: 'M58 46 C68 54 70 66 66 76 C62 82 56 85 50 86 C58 76 60 58 58 46 Z', spacing: 2.2 },
    {
      role: 'outline',
      d: 'M38 30 L58 30 C58 36 54 38 54 42 C54 46 70 52 70 66 C70 78 62 86 48 86 C34 86 26 78 26 66 C26 52 42 46 42 42 C42 38 38 36 38 30 Z',
    },
    { d: 'M44 30 L40 14 M52 30 L56 12', w: 2.2 },
    { d: circle(40, 10, 5), w: 2.2 },
    { d: circle(57, 8, 5), w: 2.2 },
    { role: 'thin', d: 'M48 30 C48 22 52 18 56 18 M30 66 C40 70 56 70 66 66' },
  ],
  soap: [
    {
      hatch: 'M14 58 L78 58 L78 66 C78 70 74 72 70 72 L22 72 C18 72 14 70 14 66 Z',
      spacing: 2,
      op: 0.5,
    },
    {
      role: 'outline',
      d: 'M14 48 C14 44 18 42 22 42 L70 42 C74 42 78 44 78 48 L78 66 C78 70 74 72 70 72 L22 72 C18 72 14 70 14 66 Z',
    },
    { role: 'thin', d: 'M22 50 L70 50 L70 64 L22 64 Z' },
    { d: circle(30, 28, 7), w: 2 },
    { d: circle(46, 20, 5), w: 2 },
    { d: circle(62, 28, 9), w: 2 },
    { role: 'thin', d: 'M28 25 L30 23 M60 24 L62 22' },
  ],
  umbrella: [
    { hatch: 'M48 10 C68 10 88 26 88 50 C82 44 76 44 68 50 Z', spacing: 2.2, op: 0.5 },
    {
      role: 'outline',
      d: 'M8 50 C8 26 28 10 48 10 C68 10 88 26 88 50 C82 44 76 44 68 50 C62 44 54 44 48 50 C42 44 34 44 28 50 C20 44 14 44 8 50 Z',
    },
    { role: 'thin', d: 'M48 10 L28 50 M48 10 L68 50 M48 10 L48 50' },
    { d: 'M48 50 L48 80 C48 88 38 88 38 80', w: 3 },
    { d: 'M48 10 L48 4', w: 2.4 },
  ],
};
export default home;
