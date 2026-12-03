// Pen-піктограми теми «Природа і погода» (DS v1.3 §9A). Полотно 96×96.
import { circle, type PenLayer } from '../../../packages/content-tools/src/media/pen.ts';
import { fleece, pair } from './lib/shapes.ts';

const riverWater =
  'M4 42 C20 38 34 46 50 42 C66 38 80 44 92 40 L92 72 C78 76 64 70 48 74 C32 78 18 72 4 76 Z';

const star = (cx: number, cy: number, R: number, r: number) => {
  const p: string[] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rad = i % 2 ? r : R;
    p.push(`${(cx + rad * Math.cos(a)).toFixed(1)} ${(cy + rad * Math.sin(a)).toFixed(1)}`);
  }
  return `M${p.join(' L')} Z`;
};
const rays = (cx: number, cy: number, r1: number, r2: number, n: number): PenLayer[] =>
  Array.from({ length: n }, (_, i) => {
    const a = (i * 2 * Math.PI) / n;
    return {
      d: `M${(cx + r1 * Math.cos(a)).toFixed(1)} ${(cy + r1 * Math.sin(a)).toFixed(1)} L${(cx + r2 * Math.cos(a)).toFixed(1)} ${(cy + r2 * Math.sin(a)).toFixed(1)}`,
      w: 3,
    };
  });
const cloud =
  'M26 64 C14 64 10 52 18 46 C16 34 30 28 38 34 C42 22 60 20 66 32 C78 30 86 40 82 50 C88 56 84 66 74 64 Z';
const flake: PenLayer[] = [0, 60, 120].flatMap((deg) => {
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const pt = (x: number, y: number) =>
    `${(48 + x * c - y * s).toFixed(1)} ${(48 + x * s + y * c).toFixed(1)}`;
  return [
    { role: 'outline' as const, d: `M${pt(-34, 0)} L${pt(34, 0)}` },
    { d: `M${pt(22, -8)} L${pt(28, 0)} L${pt(22, 8)}`, w: 2.4 },
    { d: `M${pt(-22, -8)} L${pt(-28, 0)} L${pt(-22, 8)}`, w: 2.4 },
  ];
});

const nature: Record<string, PenLayer[]> = {
  sun: [
    { hatch: 'M56 34 C64 40 66 52 60 60 C56 64 52 66 48 66 C56 58 58 44 56 34 Z', spacing: 2.2 },
    { role: 'outline', d: circle(48, 48, 17), inner: 0.84 },
    ...rays(48, 48, 25, 38, 8),
  ],
  moon: [
    {
      hatch: 'M60 14 C40 16 26 32 26 50 C26 70 42 84 62 84 C46 76 36 62 38 46 C40 32 48 20 60 14 Z',
      spacing: 2.4,
    },
    {
      role: 'outline',
      d: 'M60 14 C40 16 26 32 26 50 C26 70 42 84 62 84 C70 84 76 82 80 78 C64 76 50 64 50 46 C50 32 56 20 60 14 Z',
    },
    { role: 'thin', d: 'M72 26 L72 34 M68 30 L76 30' },
    { role: 'thin', d: 'M80 48 L80 54 M77 51 L83 51' },
  ],
  star: [
    { hatch: 'M48 14 L48 74 L69 85 L65 60 L82 43 L58 39 Z', spacing: 2.4 },
    { role: 'outline', d: star(48, 50, 37, 15) },
  ],
  cloud: [
    {
      hatch:
        'M18 50 C22 58 30 62 40 62 L74 62 C80 62 84 58 83 52 C80 56 76 58 70 58 L34 58 C26 58 20 56 18 50 Z',
      spacing: 2.2,
    },
    { role: 'outline', d: cloud, inner: 0.88 },
  ],
  rainbow: [
    {
      hatch:
        'M12 74 C12 50 30 32 48 32 C66 32 84 50 84 74 L74 74 C74 56 62 42 48 42 C34 42 22 56 22 74 Z',
      spacing: 2.6,
    },
    { role: 'outline', d: 'M12 74 C12 50 30 32 48 32 C66 32 84 50 84 74' },
    { d: 'M22 74 C22 56 34 42 48 42 C62 42 74 56 74 74' },
    { d: 'M32 74 C32 62 40 52 48 52 C56 52 64 62 64 74' },
    {
      d: 'M4 80 C4 74 10 72 14 74 C16 70 24 70 26 76 C30 76 32 80 28 82 L6 82 C4 82 4 81 4 80 Z',
      w: 2,
    },
    {
      d: 'M70 80 C70 74 76 72 80 74 C82 70 90 70 92 76 C94 78 94 82 90 82 L72 82 C70 82 70 81 70 80 Z',
      w: 2,
    },
  ],
  rain: [
    {
      hatch:
        'M20 44 C24 50 30 52 40 52 L72 52 C78 52 82 48 81 44 C78 46 74 48 68 48 L34 48 C28 48 22 48 20 44 Z',
      spacing: 2.2,
    },
    {
      role: 'outline',
      d: 'M26 54 C14 54 10 44 18 38 C16 28 30 22 38 28 C42 16 60 14 66 26 C78 24 86 34 82 42 C88 48 84 56 74 54 Z',
    },
    { d: 'M30 62 L26 72', w: 2.6 },
    { d: 'M44 62 L40 74', w: 2.6 },
    { d: 'M58 62 L54 72', w: 2.6 },
    { d: 'M72 62 L68 74', w: 2.6 },
    { d: 'M36 78 L33 86', w: 2.6 },
    { d: 'M52 80 L49 88', w: 2.6 },
    { d: 'M66 78 L63 86', w: 2.6 },
  ],
  snow: [...flake, { fill: circle(48, 48, 3) }],
  wind: [
    { role: 'outline', d: 'M10 38 L58 38 C66 38 70 32 70 26 C70 20 64 16 58 18' },
    { role: 'outline', d: 'M10 52 L74 52 C82 52 86 58 86 64 C86 70 80 74 74 72' },
    { role: 'outline', d: 'M16 66 L46 66 C52 66 55 70 55 74 C55 78 51 81 46 80' },
  ],
  tree: [
    {
      hatch: 'M60 16 C70 20 74 28 72 34 C80 38 82 50 74 56 C72 64 62 68 54 64 C66 56 68 34 60 16 Z',
      spacing: 2.4,
    },
    {
      role: 'outline',
      d: 'M48 12 C34 12 24 22 26 34 C16 38 14 52 24 58 C26 68 40 70 48 64 C56 70 70 68 72 58 C82 52 80 38 70 34 C72 22 62 12 48 12 Z',
    },
    { role: 'outline', d: 'M43 86 L45 62' },
    { role: 'outline', d: 'M53 86 L51 62' },
    { role: 'thin', d: 'M48 64 L48 52 M48 56 L40 48 M48 58 L56 50' },
    { d: 'M26 86 L70 86' },
  ],
  flower: [
    { hatch: circle(48, 36, 6), spacing: 1.6 },
    { hatch: 'M48 72 C40 62 30 62 26 66 C32 74 42 74 48 72 Z', spacing: 1.8 },
    { d: circle(48, 23, 8) },
    { d: circle(60.4, 32, 8) },
    { d: circle(55.6, 46.5, 8) },
    { d: circle(40.4, 46.5, 8) },
    { d: circle(35.6, 32, 8) },
    { role: 'outline', d: circle(48, 36, 6.5) },
    { role: 'outline', d: 'M48 54 L48 88' },
    { d: 'M48 72 C40 62 30 62 26 66 C32 74 42 74 48 72 Z' },
    { d: 'M48 64 C56 56 66 56 70 60 C64 68 54 68 48 64 Z' },
  ],
  leaf: [
    { hatch: 'M18 78 C38 60 56 40 72 22 C80 50 62 76 18 78 Z', spacing: 2.4 },
    { role: 'outline', d: 'M18 78 C14 50 30 22 78 16 C82 48 64 78 18 78 Z' },
    { d: 'M18 78 C38 60 56 40 74 20' },
    { role: 'thin', d: 'M34 62 L30 48' },
    { role: 'thin', d: 'M46 50 L42 34' },
    { role: 'thin', d: 'M58 38 L56 26' },
    { d: 'M18 78 L9 87', w: 3 },
  ],
  grass: [
    { role: 'outline', d: 'M14 84 C18 70 18 58 12 46 C22 56 26 70 26 84' },
    { role: 'outline', d: 'M30 84 C32 66 36 52 44 38 C42 56 40 72 40 84' },
    { role: 'outline', d: 'M46 84 C46 64 50 44 56 28 C56 48 54 68 56 84' },
    { role: 'outline', d: 'M60 84 C62 70 68 58 78 50 C72 62 70 74 70 84' },
    { role: 'outline', d: 'M74 84 C76 74 80 66 88 62 C84 70 82 78 82 84' },
    { d: 'M8 86 L88 86' },
  ],
  mountain: [
    { hatch: 'M36 28 L50 50 L44 82 L36 82 Z', spacing: 2.4, op: 0.5 },
    { hatch: 'M62 36 L88 82 L66 82 Z', spacing: 2.4 },
    { role: 'outline', d: 'M8 82 L36 28 L50 50 L62 36 L88 82 Z' },
    { d: 'M28 44 L36 28 L44 44 L40 40 L36 46 L32 40 Z', w: 2 },
  ],
  river: [
    // річка — смуга води між двома берегами; течію показують хвилі й стрілки течії
    { hatch: riverWater, spacing: 3, op: 0.25 },
    { role: 'outline', d: 'M4 42 C20 38 34 46 50 42 C66 38 80 44 92 40' },
    { role: 'outline', d: 'M4 76 C18 72 32 78 48 74 C64 70 78 76 92 72' },
    { d: 'M12 52 C16 49 20 55 24 52 C28 49 32 55 36 52', w: 2 },
    { d: 'M52 50 C56 47 60 53 64 50 C68 47 72 53 76 50', w: 2 },
    { d: 'M26 64 C30 61 34 67 38 64 C42 61 46 67 50 64', w: 2 },
    { d: 'M62 63 C66 60 70 66 74 63 C78 60 82 66 86 63', w: 2 },
    // течія
    { d: 'M40 58 L56 57 M56 57 L52 54 M56 57 L52 60', w: 1.8 },
    // дальній берег: дерева
    { hatch: fleece(20, 25, 13, 9, 9), spacing: 2.2, op: 0.5 },
    { role: 'outline', d: fleece(20, 25, 13, 9, 9) },
    { role: 'outline', d: 'M20 34 L20 40' },
    { hatch: fleece(72, 23, 15, 11, 10), spacing: 2.2, op: 0.5 },
    { role: 'outline', d: fleece(72, 23, 15, 11, 10) },
    { role: 'outline', d: 'M72 34 L72 41' },
    { role: 'thin', d: 'M36 38 L37 33 M40 38 L40 32 M44 38 L45 34 M52 38 L53 34 M88 37 L89 32' },
    // ближній берег: трава й очерет
    { d: 'M8 88 L10 80 M14 88 L14 79 M20 88 L22 81', w: 1.8 },
    { d: 'M70 92 L69 82 M76 92 L77 80', w: 2 },
    { fill: 'M68 82 C67 78 71 78 70 82 L69 86 Z M76 80 C75 76 79 76 78 80 L77 84 Z' },
    { d: 'M40 88 L42 81 M46 88 L46 80', w: 1.8 },
  ],
  sea: [
    {
      hatch: 'M8 52 C16 46 24 46 32 52 C40 58 48 58 56 52 C64 46 72 46 80 52 L88 52 L88 88 L8 88 Z',
      spacing: 3.2,
      op: 0.35,
    },
    { role: 'outline', d: 'M8 52 C16 46 24 46 32 52 C40 58 48 58 56 52 C64 46 72 46 80 52 L88 52' },
    { d: 'M8 66 C16 60 24 60 32 66 C40 72 48 72 56 66 C64 60 72 60 80 66 L88 66' },
    { d: 'M8 80 C16 74 24 74 32 80 C40 86 48 86 56 80 C64 74 72 74 80 80 L88 80' },
    { d: 'M54 40 C54 28 74 28 74 40', w: 2.6 },
    { role: 'thin', d: 'M64 22 L64 16 M50 28 L46 24 M78 28 L82 24' },
  ],
  beach: [
    { hatch: 'M14 44 C18 28 34 20 50 22 L46 44 Z', spacing: 2.2 },
    { hatch: 'M8 86 C30 80 66 80 88 86 L88 92 L8 92 Z', spacing: 2.6, op: 0.45 },
    { role: 'outline', d: 'M14 44 C18 28 34 20 50 22 C66 24 78 34 80 48 Z' },
    { role: 'thin', d: 'M46 44 L50 22 L62 46' },
    { d: 'M48 34 L40 86', w: 3 },
    { d: 'M8 86 C30 80 66 80 88 86' },
    { role: 'thin', d: 'M60 68 C64 64 68 72 72 68 C76 64 80 72 84 68' },
  ],
  fire: [
    {
      hatch:
        'M48 66 C40 66 38 56 42 50 C44 54 46 54 48 52 C46 46 50 40 54 36 C56 44 60 48 58 56 C58 62 54 66 48 66 Z',
      spacing: 1.6,
    },
    ...pair({ role: 'outline', d: 'M14 74 L74 62 C78 61 80 67 76 68 L16 82 C12 83 10 75 14 74 Z' }),
    ...pair({ d: circle(15, 78, 3.5, 4), w: 1.8 }),
    {
      role: 'outline',
      d: 'M48 68 C30 68 26 52 32 40 C34 48 38 50 40 48 C36 36 42 22 52 12 C52 24 60 30 62 40 C64 34 66 32 68 30 C72 44 70 68 48 68 Z',
    },
    {
      d: 'M48 66 C40 66 38 56 42 50 C44 54 46 54 48 52 C46 46 50 40 54 36 C56 44 60 48 58 56 C58 62 54 66 48 66 Z',
      w: 2,
    },
  ],
};

export default nature;
