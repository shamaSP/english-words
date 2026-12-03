// Pen-піктограми теми «Іграшки та дозвілля», пакет batch-002 (DS v1.3 §9A). Полотно 96×96.
import { circle, type PenLayer } from '../../../packages/content-tools/src/media/pen.ts';
import { tower } from './lib/b2.ts';

const play: Record<string, PenLayer[]> = {
  flag: [
    {
      hatch:
        'M24 32 C40 26 52 40 68 34 C74 32 78 32 82 34 L82 52 C78 50 74 50 68 52 C52 58 40 44 24 50 Z',
      spacing: 2.2,
      op: 0.45,
    },
    { d: 'M22 8 L22 90', w: 3.4 },
    { d: circle(22, 8, 3), w: 2 },
    {
      role: 'outline',
      d: 'M24 14 C40 8 52 22 68 16 C74 14 78 14 82 16 L82 52 C78 50 74 50 68 52 C52 58 40 44 24 50 Z',
    },
    { role: 'thin', d: 'M24 32 C40 26 52 40 68 34 C74 32 78 32 82 34 M14 90 L30 90' },
  ],
  medal: [
    { hatch: `${circle(48, 62, 22)} ${circle(48, 62, 15)}`, spacing: 2, op: 0.45 },
    { role: 'outline', d: 'M24 6 L38 6 L52 38 L42 44 Z' },
    { role: 'outline', d: 'M72 6 L58 6 L44 38 L54 44 Z' },
    { role: 'outline', d: circle(48, 62, 22) },
    { d: circle(48, 62, 15), w: 2 },
    {
      d: 'M48 50 L51.5 58 L60 59 L53.6 64.8 L55.6 73.4 L48 69 L40.4 73.4 L42.4 64.8 L36 59 L44.5 58 Z',
      w: 2,
    },
  ],
  crown: [
    { hatch: 'M48 22 L66 50 L86 30 L82 72 L48 72 Z', spacing: 2.2, op: 0.35 },
    { role: 'outline', d: 'M14 72 L10 30 L30 50 L48 22 L66 50 L86 30 L82 72 Z' },
    { role: 'outline', d: 'M14 72 L82 72 L82 82 L14 82 Z' },
    { fill: circle(10, 28, 3.4) },
    { fill: circle(48, 20, 3.4) },
    { fill: circle(86, 28, 3.4) },
    { fill: circle(28, 77, 2.6) },
    { fill: circle(48, 77, 3) },
    { fill: circle(68, 77, 2.6) },
    { role: 'thin', d: 'M30 50 L26 72 M66 50 L70 72' },
  ],
  castle: [
    { hatch: 'M56 34 L68 34 L68 86 L56 86 Z', spacing: 2.2, op: 0.5 },
    { role: 'outline', d: tower(6, 28, 40, 6, 2, 86) },
    { role: 'outline', d: tower(68, 90, 40, 6, 2, 86) },
    { role: 'outline', d: tower(30, 66, 30, 6, 3, 86) },
    { d: 'M42 86 L42 68 C42 58 54 58 54 68 L54 86', w: 2.4 },
    { role: 'thin', d: 'M16 54 L16 62 M78 54 L78 62 M44 44 L44 50 M52 44 L52 50' },
    { d: 'M48 8 L48 24 M48 10 L62 15 L48 20', w: 2 },
  ],
};
export default play;
