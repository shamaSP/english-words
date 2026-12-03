// Pen-піктограми теми «Природа і погода», пакет batch-002 (DS v1.3 §9A). Полотно 96×96.
import { type PenLayer } from '../../../packages/content-tools/src/media/pen.ts';

const nature: Record<string, PenLayer[]> = {
  rose: [
    { hatch: 'M58 18 C70 18 76 28 70 40 C66 50 58 56 50 58 C58 48 62 30 58 18 Z', spacing: 2 },
    {
      role: 'outline',
      d: 'M26 34 C24 22 40 14 52 16 C66 16 76 26 70 40 C66 52 56 58 48 58 C38 58 28 48 26 34 Z',
    },
    {
      role: 'thin',
      d: 'M40 30 C44 24 56 24 58 32 C60 40 50 44 44 40 C40 36 44 32 48 32 M30 40 C36 46 44 48 52 46',
    },
    { d: 'M48 58 L48 88 M48 70 L56 66', w: 3 },
    { hatch: 'M48 76 C58 70 68 70 74 76 C66 82 56 82 48 76 Z', spacing: 1.8 },
    { d: 'M48 76 C58 70 68 70 74 76 C66 82 56 82 48 76 Z', w: 2.2 },
  ],
};
export default nature;
