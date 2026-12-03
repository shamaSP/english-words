// Pen-піктограми теми «Люди і сім'я», пакет batch-002 (DS v1.3 §9A). Полотно 96×96.
import { circle, type PenLayer } from '../../../packages/content-tools/src/media/pen.ts';
import { figure } from './lib/figure.ts';

const people: Record<string, PenLayer[]> = {
  nurse: [
    ...figure({ cx: 48, h: 80, hair: 'bun', wear: 'dress', plain: true }),
    { d: 'M38 11 L40 3 L56 3 L58 11 Z', w: 2 },
    {
      fill: 'M47 5 L49 5 L49 6.5 L51 6.5 L51 8.5 L49 8.5 L49 10 L47 10 L47 8.5 L45 8.5 L45 6.5 L47 6.5 Z',
    },
    {
      fill: 'M45 48 L48 48 L48 45 L51 45 L51 48 L54 48 L54 51 L51 51 L51 54 L48 54 L48 51 L45 51 Z',
    },
  ],
  king: [
    ...figure({ cx: 48, h: 76, hair: 'short', wear: 'coat', mustache: true }),
    { role: 'outline', d: 'M38 12 L37 4 L42 8 L48 2 L54 8 L59 4 L58 12 Z' },
    { fill: circle(37, 3, 1.6) },
    { fill: circle(48, 1.4, 1.6) },
    { fill: circle(59, 3, 1.6) },
  ],
  queen: [
    ...figure({ cx: 48, h: 76, hair: 'long', wear: 'dress' }),
    { role: 'outline', d: 'M39 12 L38 5 L43 8 L48 3 L53 8 L58 5 L57 12 Z' },
    { fill: circle(38, 4, 1.5) },
    { fill: circle(48, 2, 1.5) },
    { fill: circle(58, 4, 1.5) },
    { role: 'thin', d: 'M42 56 L54 56' },
  ],
};
export default people;
