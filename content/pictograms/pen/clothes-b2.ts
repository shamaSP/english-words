// Pen-піктограми теми «Одяг», пакет batch-002 (DS v1.3 §9A). Полотно 96×96.
import { circle, type PenLayer } from '../../../packages/content-tools/src/media/pen.ts';
import { oval } from './lib/b2.ts';
import { pair } from './lib/shapes.ts';

const clothes: Record<string, PenLayer[]> = {
  apron: [
    { hatch: 'M62 34 C70 38 76 44 80 84 L68 84 C68 62 66 46 62 34 Z', spacing: 2.2 },
    { role: 'outline', d: 'M36 12 L60 12 L62 34 C70 38 76 44 80 84 L16 84 C20 44 26 38 34 34 Z' },
    { d: 'M36 12 C36 2 60 2 60 12', w: 2.4 },
    { d: 'M34 36 L20 42 M62 36 L76 42', w: 2.4 },
    { role: 'thin', d: 'M34 56 L62 56 L62 72 L34 72 Z' },
  ],
  belt: [
    { hatch: 'M34 36 L40 30 L40 66 L34 60 Z', spacing: 2 },
    { role: 'outline', d: 'M6 38 L80 38 L90 48 L80 58 L6 58 Z' },
    { role: 'outline', d: 'M16 30 L40 30 L40 66 L16 66 Z', inner: 0.7 },
    { d: 'M28 48 L52 48', w: 3 },
    { fill: circle(58, 48, 2.2) },
    { fill: circle(68, 48, 2.2) },
    { fill: circle(78, 48, 2) },
    { role: 'thin', d: 'M46 41 L82 41 M46 55 L82 55' },
  ],
  tie: [
    { hatch: 'M54 28 L60 26 L70 78 L58 85 C60 62 58 44 54 28 Z', spacing: 2.2 },
    { role: 'outline', d: 'M40 10 L56 10 L60 26 L36 26 Z' },
    { role: 'outline', d: 'M36 26 L60 26 L70 78 L48 90 L26 78 Z' },
    { role: 'thin', d: 'M32 42 L61 34 M30 54 L66 46 M29 66 L68 58' },
  ],
  sunglasses: [
    ...pair({
      hatch:
        'M10 40 C10 36 14 34 18 34 L38 34 C42 34 44 38 43 44 C42 54 36 62 28 62 C18 62 10 52 10 40 Z',
      spacing: 1.6,
      op: 0.8,
    }),
    ...pair({
      role: 'outline',
      d: 'M10 40 C10 36 14 34 18 34 L38 34 C42 34 44 38 43 44 C42 54 36 62 28 62 C18 62 10 52 10 40 Z',
      inner: 0.88,
    }),
    { d: 'M43 40 C46 36 50 36 53 40', w: 2.6 },
    { d: 'M10 38 L4 30 M86 38 L92 30', w: 2.4 },
    ...pair({ role: 'thin', d: 'M16 46 L22 38' }),
  ],
  glasses: [
    ...pair({ role: 'outline', d: oval(26, 52, 16, 15), inner: 0.88 }),
    { d: 'M42 48 C45 43 51 43 54 48', w: 2.6 },
    { d: 'M10 48 L4 40 M86 48 L92 40', w: 2.4 },
    ...pair({ role: 'thin', d: 'M18 46 L24 42' }),
    { hatch: 'M62 58 C70 66 82 62 84 54 C78 62 70 62 62 58 Z', spacing: 1.8 },
  ],
  swimsuit: [
    { hatch: 'M52 40 C56 52 64 62 70 72 L60 84 L52 84 Z', spacing: 2.2, op: 0.5 },
    {
      role: 'outline',
      d: 'M32 10 L40 10 L42 30 C46 34 50 34 54 30 L56 10 L64 10 L68 40 C64 52 66 64 70 72 L60 84 L36 84 L26 72 C30 64 32 52 28 40 Z',
    },
    { role: 'thin', d: 'M30 50 L66 50 M30 62 L66 62' },
  ],
};
export default clothes;
