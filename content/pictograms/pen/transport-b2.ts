// Pen-піктограми теми «Транспорт», пакет batch-002 (DS v1.3 §9A). Полотно 96×96.
import { circle, type PenLayer } from '../../../packages/content-tools/src/media/pen.ts';

const transport: Record<string, PenLayer[]> = {
  tram: [
    { hatch: 'M8 58 L88 58 L88 68 L8 68 Z', spacing: 2, op: 0.45 },
    {
      role: 'outline',
      d: 'M14 22 L82 22 C86 22 88 24 88 28 L88 68 L8 68 L8 28 C8 24 10 22 14 22 Z',
    },
    {
      d: 'M14 32 L28 32 L28 50 L14 50 Z M32 32 L46 32 L46 50 L32 50 Z M50 32 L64 32 L64 50 L50 50 Z M68 32 L82 32 L82 62 L68 62 Z',
      w: 2,
    },
    { d: circle(24, 74, 5), w: 2.4 },
    { d: circle(72, 74, 5), w: 2.4 },
    { d: 'M48 22 L40 10 L58 10 L48 22 Z', w: 2 },
    { role: 'thin', d: 'M4 82 L92 82 M6 5 L90 5' },
  ],
  bridge: [
    { hatch: 'M2 62 L94 62 L94 68 L2 68 Z', spacing: 1.8 },
    { role: 'outline', d: 'M2 62 L94 62 L94 68 L2 68 Z' },
    { d: 'M26 20 L26 62 M70 20 L70 62', w: 4 },
    { d: 'M2 56 C14 50 22 40 26 20 M26 20 C36 50 60 50 70 20 M70 20 C74 40 82 50 94 56', w: 2.4 },
    { role: 'thin', d: 'M34 40 L34 62 M42 46 L42 62 M50 48 L50 62 M58 46 L58 62 M62 40 L62 62' },
    {
      role: 'thin',
      d: 'M6 78 C14 74 18 82 26 78 M44 80 C52 76 56 84 64 80 M72 78 C78 76 82 82 90 78',
    },
  ],
  road: [
    { hatch: 'M8 88 L30 8 L36 8 L20 88 Z', spacing: 2.2, op: 0.45 },
    { role: 'outline', d: 'M30 8 L66 8 L88 88 L8 88 Z' },
    { d: 'M48 14 L48 24 M48 32 L48 46 M48 54 L48 72 M48 80 L48 88', w: 2.8 },
    { role: 'thin', d: 'M10 94 L24 94 M70 94 L86 94' },
  ],
  'traffic light': [
    { hatch: oval(48, 18, 7), spacing: 1.6 },
    { role: 'outline', d: 'M32 6 L64 6 L64 62 L32 62 Z' },
    { d: circle(48, 18, 7), w: 2.2 },
    { d: circle(48, 34, 7), w: 2.2 },
    { d: circle(48, 50, 7), w: 2.2 },
    { d: 'M48 62 L48 90 M36 90 L60 90', w: 4 },
    { role: 'thin', d: 'M28 10 L32 10 M64 10 L68 10' },
  ],
};
function oval(cx: number, cy: number, r: number): string {
  return circle(cx, cy, r);
}
export default transport;
