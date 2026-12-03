// Pen-піктограми теми «Школа», пакет batch-002 (DS v1.3 §9A). Полотно 96×96.
import { circle, type PenLayer } from '../../../packages/content-tools/src/media/pen.ts';

const school: Record<string, PenLayer[]> = {
  calendar: [
    { hatch: 'M14 20 L82 20 L82 36 L14 36 Z', spacing: 2, op: 0.55 },
    { role: 'outline', d: 'M14 20 L82 20 L82 84 L14 84 Z' },
    { d: 'M28 12 L28 26 M48 12 L48 26 M68 12 L68 26', w: 3.2 },
    {
      role: 'thin',
      d: 'M14 36 L82 36 M31 36 L31 84 M48 36 L48 84 M65 36 L65 84 M14 52 L82 52 M14 68 L82 68',
    },
    { d: circle(57, 60, 6), w: 2 },
  ],
  envelope: [
    { hatch: 'M10 74 L48 52 L86 74 Z', spacing: 2.2, op: 0.4 },
    { role: 'outline', d: 'M10 24 L86 24 L86 74 L10 74 Z' },
    { d: 'M10 24 L48 54 L86 24', w: 2.6 },
    { role: 'thin', d: 'M10 74 L36 46 M86 74 L60 46' },
  ],
};
export default school;
