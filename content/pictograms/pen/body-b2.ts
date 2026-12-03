// Pen-піктограми теми «Тіло», пакет batch-002 (DS v1.3 §9A). Полотно 96×96.
import { type PenLayer } from '../../../packages/content-tools/src/media/pen.ts';

const body: Record<string, PenLayer[]> = {
  heart: [
    { hatch: 'M58 22 C70 18 80 24 82 34 C84 46 76 60 56 76 C66 60 68 40 58 22 Z', spacing: 2.2 },
    {
      role: 'outline',
      d: 'M48 82 C20 62 10 46 14 32 C18 18 38 14 48 30 C58 14 78 18 82 32 C86 46 76 62 48 82 Z',
      inner: 0.9,
    },
    { role: 'thin', d: 'M22 32 C24 26 30 24 34 26' },
  ],
  lip: [
    {
      hatch: 'M24 58 C32 66 40 69 48 69 C56 69 64 66 72 58 C62 60 56 62 48 62 C40 62 34 60 24 58 Z',
      spacing: 1.8,
    },
    {
      role: 'outline',
      d: 'M12 50 C22 40 34 34 42 40 C46 36 50 36 54 40 C62 34 74 40 84 50 C74 66 62 72 48 72 C34 72 22 66 12 50 Z',
    },
    { d: 'M12 50 C28 54 38 52 48 54 C58 52 68 54 84 50', w: 2.2 },
    { role: 'thin', d: 'M34 42 L40 46' },
  ],
};
export default body;
