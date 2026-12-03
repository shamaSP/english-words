// Pen-піктограми теми «Їжа та напої», пакет batch-002 (DS v1.3 §9A). Полотно 96×96.
import { circle, type PenLayer } from '../../../packages/content-tools/src/media/pen.ts';

const food: Record<string, PenLayer[]> = {
  onion: [
    { hatch: 'M62 30 C70 36 76 44 76 54 C76 68 64 78 52 80 C62 70 66 48 62 30 Z', spacing: 2.2 },
    {
      role: 'outline',
      d: 'M48 20 C52 28 74 32 76 54 C78 70 62 80 48 80 C34 80 18 70 20 54 C22 32 44 28 48 20 Z',
    },
    { d: 'M48 20 C46 14 50 10 54 8', w: 2.6 },
    {
      role: 'thin',
      d: 'M48 24 C30 40 32 68 48 80 M48 24 C66 40 64 68 48 80 M48 24 C40 44 40 64 48 80',
    },
    { role: 'thin', d: 'M44 80 L42 86 M48 80 L48 87 M52 80 L54 86' },
  ],
  mushroom: [
    { hatch: 'M62 20 C76 26 84 38 84 52 C78 54 72 55 66 56 C70 44 68 30 62 20 Z', spacing: 2 },
    { role: 'outline', d: 'M12 52 C12 30 30 16 48 16 C66 16 84 30 84 52 C70 57 26 57 12 52 Z' },
    { d: 'M38 56 C38 66 36 74 32 82 L64 82 C60 74 58 66 58 56', w: 2.6 },
    { fill: circle(34, 36, 3) },
    { fill: circle(52, 28, 3.4) },
    { fill: circle(64, 42, 3) },
    { d: 'M18 82 L78 82', w: 2 },
  ],
  pear: [
    { hatch: 'M58 46 C68 52 72 66 66 76 C62 82 56 84 50 84 C60 76 62 60 58 46 Z', spacing: 2.2 },
    {
      role: 'outline',
      d: 'M48 24 C54 24 56 30 56 36 C56 44 70 48 72 62 C74 76 62 84 48 84 C34 84 22 76 24 62 C26 48 40 44 40 36 C40 30 42 24 48 24 Z',
      inner: 0.9,
    },
    { d: 'M48 24 C48 18 50 14 52 10', w: 3 },
    { d: 'M50 18 C56 12 66 12 70 16 C64 22 56 22 50 18 Z' },
    { role: 'thin', d: 'M34 60 C34 66 38 72 42 74' },
  ],
};
export default food;
