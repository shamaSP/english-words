// Pen-піктограми теми «Іграшки та дозвілля» (DS v1.3 §9A). Полотно 96×96.
import { circle, type PenLayer } from '../../../packages/content-tools/src/media/pen.ts';

const pentagon = (cx: number, cy: number, r: number) =>
  'M' +
  Array.from({ length: 5 }, (_, i) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
    return `${(cx + r * Math.cos(a)).toFixed(1)} ${(cy + r * Math.sin(a)).toFixed(1)}`;
  }).join(' L') +
  ' Z';
const spokes = (cx: number, cy: number, r1: number, r2: number): PenLayer[] =>
  Array.from({ length: 5 }, (_, i) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
    return {
      d: `M${(cx + r1 * Math.cos(a)).toFixed(1)} ${(cy + r1 * Math.sin(a)).toFixed(1)} L${(cx + r2 * Math.cos(a)).toFixed(1)} ${(cy + r2 * Math.sin(a)).toFixed(1)}`,
      w: 2.2,
    };
  });
const whiteKeys = Array.from({ length: 6 }, (_, i) => 10 + ((i + 1) * 76) / 7);

const play: Record<string, PenLayer[]> = {
  ball: [
    { hatch: 'M48 16 C60 28 60 68 48 80 C70 76 80 60 80 48 C80 32 66 18 48 16 Z', spacing: 2.4 },
    { role: 'outline', d: circle(48, 48, 32), inner: 0.9 },
    { d: 'M48 16 C36 28 36 68 48 80' },
    { d: 'M48 16 C60 28 60 68 48 80' },
    { role: 'thin', d: 'M24 34 C30 30 36 28 42 28' },
  ],
  doll: [
    { hatch: 'M36 36 L60 36 L70 74 L26 74 Z', spacing: 2.2 },
    { role: 'outline', d: circle(48, 22, 11) },
    { d: 'M37 18 C30 18 26 24 28 32' },
    { d: 'M59 18 C66 18 70 24 68 32' },
    { fill: circle(44, 22, 1.4) },
    { fill: circle(52, 22, 1.4) },
    { role: 'thin', d: 'M45 27 C47 29 49 29 51 27' },
    { role: 'outline', d: 'M38 36 L58 36 L70 74 L26 74 Z' },
    { d: 'M38 40 L26 54' },
    { d: 'M58 40 L70 54' },
    { d: 'M40 74 L40 88' },
    { d: 'M56 74 L56 88' },
  ],
  toy: [
    // кубики-пірамідка й дзиґа
    { role: 'outline', d: 'M8 60 L34 60 L34 86 L8 86 Z' },
    { role: 'outline', d: 'M36 60 L62 60 L62 86 L36 86 Z' },
    { role: 'outline', d: 'M22 32 L48 32 L48 58 L22 58 Z' },
    { hatch: circle(21, 73, 7), spacing: 1.6 },
    { d: circle(21, 73, 7), w: 2 },
    { hatch: 'M49 65 L57 80 L41 80 Z', spacing: 1.6 },
    { d: 'M49 65 L57 80 L41 80 Z', w: 2 },
    { fill: 'M30 39 L40 39 L40 51 L30 51 Z' },
    { hatch: 'M66 66 C66 56 92 56 92 66 L79 86 Z', spacing: 1.8 },
    { role: 'outline', d: 'M66 66 C66 56 92 56 92 66 L79 86 Z' },
    { d: 'M66 66 C72 70 86 70 92 66', w: 1.8 },
    { d: 'M79 58 L79 48', w: 3 },
  ],
  robot: [
    { hatch: 'M36 54 L60 54 L60 68 L36 68 Z', spacing: 1.8 },
    { role: 'outline', d: 'M30 14 L66 14 L66 40 L30 40 Z' },
    { d: circle(40, 26, 4), w: 2 },
    { d: circle(56, 26, 4), w: 2 },
    { role: 'thin', d: 'M40 34 L56 34' },
    { d: 'M48 14 L48 7' },
    { fill: circle(48, 5, 2.4) },
    { d: 'M44 40 L44 46 M52 40 L52 46' },
    { role: 'outline', d: 'M24 46 L72 46 L72 78 L24 78 Z' },
    { d: 'M36 54 L60 54 L60 68 L36 68 Z', w: 2 },
    { d: 'M24 52 L12 66', w: 3 },
    { d: 'M72 52 L84 66', w: 3 },
    { d: 'M34 78 L34 90', w: 3 },
    { d: 'M62 78 L62 90', w: 3 },
  ],
  puzzle: [
    {
      hatch: 'M46 30 L72 30 L72 46 C80 44 84 50 84 54 C84 58 80 64 72 62 L72 80 L46 80 Z',
      spacing: 2.4,
    },
    {
      role: 'outline',
      d: 'M20 30 L38 30 C36 22 42 18 46 18 C50 18 56 22 54 30 L72 30 L72 46 C80 44 84 50 84 54 C84 58 80 64 72 62 L72 80 L20 80 L20 62 C28 64 32 58 32 54 C32 50 28 44 20 46 Z',
    },
  ],
  kite: [
    { hatch: 'M48 8 L72 36 L48 36 Z', spacing: 2 },
    { hatch: 'M48 36 L24 36 L48 70 Z', spacing: 2 },
    { role: 'outline', d: 'M48 8 L72 36 L48 70 L24 36 Z' },
    { d: 'M48 8 L48 70', w: 2 },
    { d: 'M24 36 L72 36', w: 2 },
    { role: 'thin', d: 'M48 70 C42 76 54 80 46 86 C42 89 46 92 50 92' },
    { d: 'M44 78 L39 75 L40 81 Z', w: 1.8 },
    { d: 'M48 86 L53 83 L53 89 Z', w: 1.8 },
  ],
  balloon: [
    { hatch: 'M60 14 C70 20 74 30 74 38 C74 52 62 64 52 67 C64 54 66 30 60 14 Z', spacing: 2.4 },
    {
      role: 'outline',
      d: 'M48 10 C64 10 74 24 74 38 C74 54 60 66 48 68 C36 66 22 54 22 38 C22 24 32 10 48 10 Z',
    },
    { d: 'M44 68 L52 68 L48 74 Z', w: 2 },
    { role: 'thin', d: 'M48 74 C44 80 54 84 48 92' },
    { role: 'thin', d: 'M33 30 C35 23 39 19 44 17' },
  ],
  gift: [
    { hatch: 'M44 32 L52 32 L52 86 L44 86 Z', spacing: 1.6 },
    { role: 'outline', d: 'M18 44 L78 44 L78 86 L18 86 Z' },
    { role: 'outline', d: 'M14 32 L82 32 L82 44 L14 44 Z' },
    { d: 'M44 32 L44 86 M52 32 L52 86', w: 2 },
    { d: 'M48 32 C40 20 28 22 32 30 C34 34 42 32 48 32 C54 32 62 34 64 30 C68 22 56 20 48 32' },
  ],
  card: [
    {
      hatch: 'M45 44 C45 38 37 38 37 44 C37 50 45 54 45 60 C45 54 53 50 53 44 C53 38 45 38 45 44 Z',
      spacing: 1.6,
    },
    { d: 'M62 18 L80 22 C82 23 83 25 82 27 L70 86 C69 88 67 89 65 88 L56 86', w: 2.2 },
    {
      role: 'outline',
      d: 'M24 10 L62 10 C64 10 66 12 66 14 L66 82 C66 84 64 86 62 86 L24 86 C22 86 20 84 20 82 L20 14 C20 12 22 10 24 10 Z',
    },
    {
      d: 'M45 44 C45 38 37 38 37 44 C37 50 45 54 45 60 C45 54 53 50 53 44 C53 38 45 38 45 44 Z',
      w: 2.2,
    },
    {
      role: 'thin',
      d: 'M27 18 C27 16 24 16 24 18 C24 20 27 22 27 23 C27 22 30 20 30 18 C30 16 27 16 27 18 Z',
    },
  ],
  camera: [
    { hatch: circle(48, 52, 7), spacing: 1.6 },
    { role: 'outline', d: 'M12 30 L32 30 L38 20 L58 20 L64 30 L84 30 L84 76 L12 76 Z' },
    { role: 'outline', d: circle(48, 52, 15) },
    { d: circle(48, 52, 7), w: 2 },
    { d: 'M70 38 L78 38', w: 3 },
    { d: 'M18 26 L26 26', w: 2.4 },
  ],
  guitar: [
    { hatch: circle(48, 68, 6), spacing: 1.6 },
    { hatch: 'M62 60 C70 64 72 76 66 84 C62 88 56 89 52 89 C62 82 66 70 62 60 Z', spacing: 2.2 },
    {
      role: 'outline',
      d: 'M48 44 C36 44 30 52 34 60 C26 64 24 76 30 84 C36 90 60 90 66 84 C72 76 70 64 62 60 C66 52 60 44 48 44 Z',
    },
    { d: circle(48, 68, 6), w: 2 },
    { d: 'M45 44 L45 12 M51 44 L51 12' },
    { role: 'outline', d: 'M43 12 L53 12 L54 4 L42 4 Z' },
    { role: 'thin', d: 'M48 12 L48 80' },
    { d: 'M42 80 L54 80', w: 3 },
  ],
  piano: [
    { role: 'outline', d: 'M10 30 L86 30 L86 74 L10 74 Z' },
    { d: 'M10 30 L10 20 L86 20 L86 30', w: 2.4 },
    ...whiteKeys.map((x): PenLayer => ({
      role: 'thin',
      d: `M${x.toFixed(1)} 30 L${x.toFixed(1)} 74`,
    })),
    ...[0, 1, 3, 4, 5].map((i): PenLayer => {
      const x = whiteKeys[i]!;
      return {
        fill: `M${(x - 3).toFixed(1)} 30 L${(x + 3).toFixed(1)} 30 L${(x + 3).toFixed(1)} 54 L${(x - 3).toFixed(1)} 54 Z`,
      };
    }),
  ],
  drum: [
    { hatch: 'M16 56 C30 64 66 64 80 56 L80 68 C80 76 16 76 16 68 Z', spacing: 2.2 },
    { role: 'outline', d: circle(48, 32, 32, 7) },
    { role: 'outline', d: 'M16 32 L16 68 C16 77 80 77 80 68 L80 32' },
    { d: 'M16 40 L32 66 L48 42 L64 66 L80 40', w: 2.2 },
    { d: 'M58 26 L82 6', w: 3 },
    { d: 'M38 26 L14 6', w: 3 },
    { fill: circle(82, 6, 2.6) },
    { fill: circle(14, 6, 2.6) },
  ],
  football: [
    { hatch: pentagon(48, 48, 11), spacing: 1.6 },
    { role: 'outline', d: circle(48, 48, 32) },
    { d: pentagon(48, 48, 11), w: 2.4 },
    ...spokes(48, 48, 11, 31),
  ],
  basketball: [
    { hatch: 'M48 16 C64 18 80 30 80 48 L48 48 Z', spacing: 2.2 },
    { role: 'outline', d: circle(48, 48, 32) },
    { d: 'M16 48 L80 48', w: 2.2 },
    { d: 'M48 16 L48 80', w: 2.2 },
    { d: 'M26 24 C36 36 36 60 26 72', w: 2.2 },
    { d: 'M70 24 C60 36 60 60 70 72', w: 2.2 },
  ],
  tennis: [
    { hatch: circle(76, 24, 8), spacing: 1.6 },
    { role: 'outline', d: circle(40, 38, 22, 26) },
    { hatch: circle(40, 38, 21, 25), spacing: 9, angle: 0, op: 0.7 },
    { hatch: circle(40, 38, 21, 25), spacing: 9, angle: 90, op: 0.7 },
    { role: 'outline', d: 'M52 60 L74 86' },
    { d: 'M55 63 L71 81', w: 4 },
    { d: circle(76, 24, 8), w: 2.2 },
  ],
};

export default play;
