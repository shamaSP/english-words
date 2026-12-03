// Pen-піктограми предметів, пакет batch-008 (DS v1.3 §9A). Полотно 96×96.
import { circle, type PenLayer } from '../../../packages/content-tools/src/media/pen.ts';

const f = (n: number) => +n.toFixed(1);
/** Промені/спиці: відрізки від r1 до r2 навколо центру. */
const rays = (cx: number, cy: number, r1: number, r2: number, n: number, a0 = 0, ry = 1) =>
  Array.from({ length: n }, (_, i) => {
    const a = a0 + (i * 2 * Math.PI) / n;
    return `M${f(cx + r1 * Math.cos(a))} ${f(cy + r1 * ry * Math.sin(a))} L${f(cx + r2 * Math.cos(a))} ${f(cy + r2 * ry * Math.sin(a))}`;
  }).join(' ');
/** Рамка марки: n виїмок з кожного боку, крок st. */
const scallop = (x: number, y: number, st: number, _u: number, n: number) => {
  let d = `M${x} ${y}`;
  for (let i = 0; i < n; i++)
    d += ` L${x + i * st + 2} ${y} Q${x + i * st + st / 2} ${y + 5} ${x + i * st + st - 2} ${y}`;
  const x1 = x + n * st;
  d += ` L${x1} ${y}`;
  for (let i = 0; i < n; i++)
    d += ` L${x1} ${y + i * st + 2} Q${x1 - 5} ${y + i * st + st / 2} ${x1} ${y + i * st + st - 2}`;
  const y1 = y + n * st;
  d += ` L${x1} ${y1}`;
  for (let i = 0; i < n; i++)
    d += ` L${x1 - i * st - 2} ${y1} Q${x1 - i * st - st / 2} ${y1 - 5} ${x1 - i * st - st + 2} ${y1}`;
  d += ` L${x} ${y1}`;
  for (let i = 0; i < n; i++)
    d += ` L${x} ${y1 - i * st - 2} Q${x + 5} ${y1 - i * st - st / 2} ${x} ${y1 - i * st - st + 2}`;
  return d + ' Z';
};
const star = (cx: number, cy: number, R: number, r: number) =>
  Array.from({ length: 10 }, (_, i) => {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 === 0 ? R : r;
    return `${i === 0 ? 'M' : 'L'}${f(cx + rr * Math.cos(a))} ${f(cy + rr * Math.sin(a))}`;
  }).join(' ') + ' Z';

const things: Record<string, PenLayer[]> = {
  bench: [
    { hatch: 'M10 58 H86 V66 H10 Z', spacing: 1.8 },
    { role: 'outline', d: 'M14 26 H82 V38 H14 Z' },
    { role: 'outline', d: 'M14 42 H82 V52 H14 Z' },
    { role: 'outline', d: 'M8 58 H88 V66 H8 Z' },
    { d: 'M18 52 V58 M78 52 V58', w: 2.4 },
    { d: 'M16 66 V86 M80 66 V86', w: 3 },
    { d: 'M30 66 V80 M66 66 V80', w: 2 },
  ],
  bell: [
    {
      hatch: 'M58 20 C64 28 66 36 66 44 C66 56 72 62 80 68 H70 C62 62 60 52 58 20 Z',
      spacing: 2.2,
    },
    {
      role: 'outline',
      d: 'M48 14 C58 14 66 24 66 40 C66 54 72 60 80 68 H16 C24 60 30 54 30 40 C30 24 38 14 48 14 Z',
    },
    { fill: circle(48, 9, 3.4) },
    { d: 'M16 68 C30 74 66 74 80 68', w: 2.4 },
    { role: 'outline', d: circle(48, 80, 6) },
    { role: 'thin', d: 'M36 32 C36 26 40 22 44 20' },
  ],
  button: [
    { hatch: `${circle(48, 48, 32)} ${circle(48, 48, 25)}`, spacing: 2.2, op: 0.4 },
    { role: 'outline', d: circle(48, 48, 32) },
    { role: 'thin', d: circle(48, 48, 25) },
    { fill: circle(39, 40, 3.2) },
    { fill: circle(57, 40, 3.2) },
    { fill: circle(39, 56, 3.2) },
    { fill: circle(57, 56, 3.2) },
    { role: 'thin', d: 'M39 40 L57 56 M57 40 L39 56' },
  ],
  comb: [
    { hatch: 'M10 20 H86 V32 H10 Z', spacing: 2 },
    { role: 'outline', d: 'M10 20 H86 V36 H10 Z' },
    {
      d: 'M14 36 V80 M22 36 V76 M30 36 V80 M38 36 V76 M46 36 V80 M54 36 V76 M62 36 V80 M70 36 V76 M78 36 V80 M84 36 V76',
      w: 2.4,
    },
    { role: 'thin', d: 'M16 28 H80' },
  ],
  brush: [
    { hatch: 'M62 18 H72 V48 H62 Z', spacing: 2 },
    {
      role: 'outline',
      d: 'M22 8 H70 C76 8 80 12 80 18 V46 C80 52 76 56 70 56 H22 C16 56 12 52 12 46 V18 C12 12 16 8 22 8 Z',
    },
    {
      fill: Array.from({ length: 12 }, (_, i) =>
        circle(22 + (i % 4) * 14, 20 + Math.floor(i / 4) * 12, 2.2),
      ).join(' '),
    },
    { role: 'outline', d: 'M38 56 L36 86 C36 90 56 90 56 86 L54 56' },
    { role: 'thin', d: 'M46 64 V80' },
  ],
  bucket: [
    { hatch: 'M62 34 L70 82 H60 L58 34 Z', spacing: 2.2 },
    { role: 'outline', d: 'M16 30 L26 82 H70 L80 30 Z' },
    { role: 'outline', d: circle(48, 30, 32, 7) },
    { d: 'M18 28 C22 2 74 2 78 28', w: 2.4 },
    { role: 'thin', d: 'M21 54 C40 58 56 58 75 54' },
  ],
  cupboard: [
    { hatch: 'M48 12 H76 V80 H48 Z', spacing: 2.4, op: 0.4 },
    { role: 'outline', d: 'M18 10 H78 V80 H18 Z' },
    { d: 'M48 10 V80', w: 2.4 },
    { role: 'thin', d: 'M24 16 H42 V74 H24 Z M54 16 H72 V74 H54 Z' },
    { fill: circle(43, 46, 2.6) },
    { fill: circle(53, 46, 2.6) },
    { d: 'M22 80 V88 M74 80 V88', w: 3 },
  ],
  drawer: [
    { hatch: 'M82 20 V80 H72 V20 Z', spacing: 2 },
    { role: 'outline', d: 'M14 14 H82 V80 H14 Z' },
    { d: 'M14 36 H82 M14 58 H82', w: 2.4 },
    { d: 'M38 25 H58 M38 47 H58 M38 69 H58', w: 3.2 },
    { d: 'M20 80 V88 M76 80 V88', w: 3 },
  ],
  fence: [
    {
      hatch: 'M26 28 L32 18 L38 28 V80 H26 Z M58 28 L64 18 L70 28 V80 H58 Z',
      spacing: 2.4,
      op: 0.4,
    },
    { role: 'outline', d: 'M10 28 L16 18 L22 28 V80 H10 Z' },
    { role: 'outline', d: 'M26 28 L32 18 L38 28 V80 H26 Z' },
    { role: 'outline', d: 'M42 28 L48 18 L54 28 V80 H42 Z' },
    { role: 'outline', d: 'M58 28 L64 18 L70 28 V80 H58 Z' },
    { role: 'outline', d: 'M74 28 L80 18 L86 28 V80 H74 Z' },
    { d: 'M6 40 H90 M6 64 H90', w: 2.4 },
  ],
  gate: [
    { hatch: 'M76 12 H86 V84 H76 Z', spacing: 2 },
    { role: 'outline', d: 'M8 12 H20 V84 H8 Z' },
    { role: 'outline', d: 'M76 12 H88 V84 H76 Z' },
    { role: 'outline', d: 'M20 28 H76 V74 H20 Z' },
    { d: 'M32 28 V74 M44 28 V74 M56 28 V74 M68 28 V74', w: 2.2 },
    { role: 'thin', d: 'M20 74 L76 28' },
    { fill: circle(23, 34, 2) },
    { fill: circle(23, 68, 2) },
    { d: 'M20 86 H76', w: 2 },
  ],
  globe: [
    { hatch: 'M64 22 C80 34 78 54 62 62 C70 48 70 34 64 22 Z', spacing: 2.2 },
    { role: 'outline', d: circle(48, 40, 30) },
    {
      role: 'thin',
      d: `${circle(48, 40, 12, 30)} M18 40 H78 M24 24 C38 30 58 30 72 24 M24 56 C38 50 58 50 72 56`,
    },
    { d: 'M20 62 C22 78 36 82 48 82 C60 82 72 78 74 62', w: 2.4 },
    { d: 'M48 70 V82 M32 88 H64', w: 3 },
  ],
  lock: [
    { hatch: 'M62 46 H74 V82 H62 Z', spacing: 2 },
    { d: 'M32 44 V32 C32 8 64 8 64 32 V44', w: 3.4 },
    { role: 'outline', d: 'M20 44 H76 V84 H20 Z' },
    { fill: circle(48, 60, 5.4) },
    { d: 'M48 62 V74', w: 3.6 },
  ],
  mug: [
    { hatch: 'M58 30 H70 V76 C70 82 64 84 58 84 Z', spacing: 2 },
    { role: 'outline', d: 'M18 28 H68 V76 C68 82 62 86 56 86 H30 C24 86 18 82 18 76 Z' },
    { d: 'M68 38 C90 34 90 70 68 66', w: 3.2 },
    { d: 'M22 28 C40 34 52 34 66 28', w: 2 },
    { role: 'thin', d: 'M32 20 C28 14 36 10 32 4 M44 20 C40 14 48 10 44 4' },
  ],
  napkin: [
    { hatch: 'M14 22 H38 L14 46 Z', spacing: 2 },
    { role: 'outline', d: 'M14 22 H82 V78 H14 Z' },
    { d: 'M14 46 L38 22', w: 2.4 },
    {
      role: 'thin',
      d: 'M46 40 C54 36 62 44 74 40 M46 54 C54 50 62 58 74 54 M24 66 C40 62 52 70 72 66',
    },
  ],
  pan: [
    { hatch: 'M50 52 C60 54 66 56 68 50 C68 66 58 78 40 80 C52 72 52 62 50 52 Z', spacing: 2 },
    { role: 'outline', d: 'M8 46 C8 68 20 80 38 80 C56 80 68 68 68 46' },
    { role: 'outline', d: circle(38, 46, 30, 10) },
    { role: 'thin', d: circle(38, 47, 23, 6.6) },
    { role: 'outline', d: 'M66 54 L92 46 L94 54 L68 62 Z' },
    { fill: circle(88, 50, 1.6) },
  ],
  rope: [
    { hatch: `${circle(48, 38, 28)} ${circle(48, 38, 21)}`, spacing: 2.2, op: 0.4 },
    { role: 'outline', d: circle(48, 38, 28) },
    { role: 'outline', d: circle(48, 38, 21) },
    { role: 'thin', d: rays(48, 38, 21, 28, 20, 0.15) },
    { d: 'M44 64 C40 74 34 80 26 88', w: 4 },
    { d: 'M52 64 C56 74 62 80 70 88', w: 4 },
    { role: 'thin', d: 'M36 74 L40 78 M60 74 L56 78' },
  ],
  screw: [
    { hatch: 'M52 18 H60 V60 L52 76 Z', spacing: 2 },
    { role: 'outline', d: circle(48, 14, 16, 6) },
    { role: 'outline', d: 'M36 16 V60 L48 88 L60 60 V16' },
    { role: 'thin', d: 'M36 28 L60 34 M36 38 L60 44 M36 48 L60 54 M38 58 L58 64' },
    { d: 'M40 14 H56', w: 2.6 },
  ],
  battery: [
    { hatch: 'M62 20 H68 V84 H62 Z', spacing: 1.8 },
    { role: 'outline', d: 'M42 6 H54 V16 H42 Z' },
    { role: 'outline', d: 'M28 16 H68 V86 H28 Z' },
    { d: 'M28 32 H68', w: 2.2 },
    { d: 'M48 42 V58 M40 50 H56', w: 3 },
    { role: 'thin', d: 'M28 70 H68 M28 76 H68' },
  ],
  bulb: [
    { hatch: 'M62 26 C70 36 68 46 60 56 C64 46 64 36 62 26 Z', spacing: 2 },
    {
      role: 'outline',
      d: 'M36 58 C26 50 22 44 22 36 C22 22 34 12 48 12 C62 12 74 22 74 36 C74 44 70 50 60 58 Z',
    },
    { role: 'outline', d: 'M36 58 H60 V84 L54 90 H42 L36 84 Z' },
    { d: 'M36 68 H60 M36 76 H60', w: 2 },
    { role: 'thin', d: 'M42 58 V44 C42 36 54 36 54 44 V58' },
    { role: 'thin', d: 'M48 2 V6 M18 12 L22 16 M78 12 L74 16 M8 36 H12 M84 36 H88' },
  ],
  basket: [
    { hatch: 'M62 42 H80 L74 80 H60 Z', spacing: 2.2 },
    { role: 'outline', d: 'M12 42 H84 L76 82 H20 Z' },
    { d: 'M22 42 C22 4 74 4 74 42', w: 3 },
    { role: 'thin', d: 'M16 54 H80 M18 66 H78' },
    { role: 'thin', d: 'M30 42 V82 M42 42 V82 M54 42 V82 M66 42 V82' },
  ],
  box: [
    { hatch: 'M70 36 L86 20 V68 L70 84 Z', spacing: 2 },
    { role: 'outline', d: 'M12 36 H70 V84 H12 Z' },
    { role: 'outline', d: 'M12 36 L28 20 H86 L70 36 Z' },
    { role: 'outline', d: 'M70 36 L86 20 V68 L70 84 Z' },
    { d: 'M46 20 L30 36 M30 36 H44 V50 H30', w: 2 },
    { role: 'thin', d: 'M20 62 H40 V74 H20 Z' },
  ],
  bookcase: [
    {
      hatch: 'M52 36 L56 17 L63 19 L58 36 Z M20 62 V44 H28 V62 Z M60 62 V48 H70 V62 Z',
      spacing: 2,
    },
    { role: 'outline', d: 'M12 6 H84 V90 H12 Z' },
    { d: 'M12 36 H84 M12 62 H84', w: 2.4 },
    {
      d: 'M20 36 V16 H27 V36 M29 36 V20 H35 V36 M37 36 V14 H45 V36 M50 36 L56 17 L63 19 L58 36',
      w: 2.2,
    },
    { d: 'M20 62 V44 H28 V62 M30 62 V40 H37 V62 M39 62 V46 H45 V62 M60 62 V48 H70 V62', w: 2.2 },
    { d: 'M22 90 V74 H44 V90 M60 90 V70 H74 V90', w: 2.2 },
  ],
  toothbrush: [
    { hatch: 'M62 52 L22 92 Q14 92 16 86 L56 46 Z', spacing: 1.8, op: 0.4 },
    { role: 'outline', d: 'M56 46 L16 86 Q14 92 22 92 L62 52 Z' },
    { role: 'outline', d: 'M56 46 L74 28 L80 34 L62 52 Z' },
    { d: 'M58 44 L51 37 M62 40 L55 33 M66 36 L59 29 M70 32 L63 25', w: 2.4 },
    { role: 'thin', d: 'M24 78 L48 54' },
  ],
  wheel: [
    { hatch: `${circle(48, 48, 38)} ${circle(48, 48, 30)}`, spacing: 2.2, op: 0.5 },
    { role: 'outline', d: circle(48, 48, 38) },
    { role: 'outline', d: circle(48, 48, 29) },
    { d: rays(48, 48, 7, 29, 8, 0.2), w: 2.2 },
    { role: 'outline', d: circle(48, 48, 7) },
    { fill: circle(48, 48, 2.2) },
  ],
  handbag: [
    { hatch: 'M70 44 C76 56 78 70 76 82 C82 82 86 82 88 82 C90 70 86 56 82 44 Z', spacing: 2 },
    { d: 'M30 42 C30 12 66 12 66 42', w: 3.2 },
    {
      role: 'outline',
      d: 'M14 42 H82 C86 56 90 70 88 82 C70 86 26 86 8 82 C6 70 10 56 14 42 Z',
    },
    { role: 'thin', d: 'M12 54 C30 66 66 66 84 54' },
    { fill: circle(48, 61, 3.4) },
  ],
  wallet: [
    { hatch: 'M8 66 H84 V78 H8 Z', spacing: 2 },
    { d: 'M18 26 V14 H46 V26', w: 2.4 },
    { role: 'outline', d: 'M8 26 H84 V78 H8 Z' },
    { role: 'outline', d: 'M62 42 H90 V62 H62 Z' },
    { fill: circle(76, 52, 3) },
    { role: 'thin', d: 'M14 32 H78 M14 72 H56' },
  ],
  suitcase: [
    { hatch: 'M74 30 H86 V82 H74 Z', spacing: 2 },
    { d: 'M36 30 V16 H60 V30', w: 3.2 },
    { role: 'outline', d: 'M10 30 H86 V82 H10 Z' },
    { d: 'M30 30 V82 M66 30 V82', w: 2.4 },
    { role: 'outline', d: 'M42 48 H54 V58 H42 Z' },
    { d: 'M20 82 V88 M76 82 V88', w: 3.4 },
  ],
  trousers: [
    { hatch: 'M52 22 L70 18 L74 84 H54 Z', spacing: 2.2 },
    { role: 'outline', d: 'M26 8 H70 V18 H26 Z' },
    { role: 'outline', d: 'M26 18 L22 86 H44 L48 42 L52 86 H74 L70 18 Z' },
    { d: 'M48 18 V42', w: 2 },
    { role: 'thin', d: 'M30 24 C32 30 34 32 38 34 M32 8 V18 M48 8 V18 M64 8 V18' },
  ],
  earring: [
    {
      hatch:
        'M34 52 C38 60 38 70 34 80 C38 76 40 66 34 52 Z M74 52 C78 60 78 70 74 80 C78 76 80 66 74 52 Z',
      spacing: 2,
    },
    { d: 'M24 8 C24 0 36 2 36 12 C36 18 30 20 30 24', w: 2.6 },
    { d: 'M64 8 C64 0 76 2 76 12 C76 18 70 20 70 24', w: 2.6 },
    { role: 'outline', d: circle(30, 30, 5) },
    { role: 'outline', d: circle(70, 30, 5) },
    { role: 'outline', d: 'M30 40 C42 54 42 72 30 86 C18 72 18 54 30 40 Z' },
    { role: 'outline', d: 'M70 40 C82 54 82 72 70 86 C58 72 58 54 70 40 Z' },
  ],
  pocket: [
    { hatch: 'M62 26 H78 V58 L56 74 Z', spacing: 2.2 },
    { role: 'outline', d: 'M16 24 H80 V58 L48 82 L16 58 Z' },
    { role: 'thin', d: 'M22 30 H74 V56 L48 74 L22 56 Z' },
    { d: 'M16 36 H80', w: 2 },
    { role: 'outline', d: 'M56 24 V8 H64 V24' },
  ],
  ring: [
    { hatch: `${circle(48, 60, 28, 26)} ${circle(48, 60, 21, 19)}`, spacing: 2.2, op: 0.4 },
    { role: 'outline', d: circle(48, 60, 28, 26) },
    { role: 'outline', d: circle(48, 60, 21, 19) },
    { role: 'outline', d: 'M48 8 L62 18 L48 36 L34 18 Z' },
    { role: 'thin', d: 'M34 18 H62 M48 8 L42 18 L48 36 M48 8 L54 18 L48 36' },
  ],
  coin: [
    { hatch: `${circle(48, 48, 36)} ${circle(48, 48, 28)}`, spacing: 2.2, op: 0.4 },
    { role: 'outline', d: circle(48, 48, 36) },
    { role: 'thin', d: circle(48, 48, 28) },
    { role: 'outline', d: star(48, 48, 14, 6) },
    { role: 'thin', d: rays(48, 48, 29, 35, 24) },
  ],
  ticket: [
    { hatch: 'M68 30 H86 V43 C80 43 80 55 86 55 V68 H68 Z', spacing: 2 },
    {
      role: 'outline',
      d: 'M10 28 H86 V42 C79 42 79 56 86 56 V70 H10 V56 C17 56 17 42 10 42 Z',
    },
    { d: 'M62 30 V35 M62 40 V45 M62 50 V55 M62 60 V68', w: 2 },
    { role: 'thin', d: 'M20 40 H52 M20 50 H46 M20 60 H38' },
  ],
  stamp: [
    { hatch: 'M62 28 H72 V70 L62 74 Z', spacing: 2, op: 0.4 },
    { role: 'outline', d: scallop(14, 12, 8, 0, 9) },
    { role: 'thin', d: 'M24 20 H72 V76 H24 Z' },
    { d: 'M24 76 L40 52 L52 66 L60 58 L72 76', w: 2.2 },
    { role: 'outline', d: circle(46, 36, 8) },
    { d: 'M74 8 C80 14 86 4 92 10 M74 16 C80 22 86 12 92 18', w: 1.8 },
  ],
  newspaper: [
    { hatch: 'M20 32 H40 V50 H20 Z', spacing: 2 },
    { role: 'outline', d: 'M12 14 H70 V78 H18 C14 78 12 74 12 70 Z' },
    { role: 'outline', d: 'M70 30 H86 V72 C86 76 82 78 78 78 H70' },
    { d: 'M20 22 H62', w: 4 },
    {
      role: 'thin',
      d: 'M20 32 H40 V50 H20 Z M44 34 H62 M44 40 H62 M44 46 H62 M20 58 H62 M20 64 H62 M20 70 H48',
    },
    { role: 'thin', d: 'M74 38 H82 M74 44 H82 M74 50 H82 M74 56 H82' },
  ],
  magazine: [
    { hatch: 'M32 30 H68 V64 H32 Z', spacing: 2.4, op: 0.45 },
    { role: 'outline', d: 'M20 8 H76 V88 H20 Z' },
    { d: 'M26 8 V88', w: 2 },
    { d: 'M32 18 H68', w: 5 },
    { role: 'thin', d: 'M32 30 H68 V64 H32 Z M32 64 L44 48 L52 58 L58 52 L68 64' },
    { fill: circle(58, 38, 3.4) },
    { role: 'thin', d: 'M32 72 H68 M32 78 H56' },
  ],
  diamond: [
    { hatch: 'M56 32 H72 L48 82 Z', spacing: 2.2 },
    { role: 'outline', d: 'M24 32 L34 16 H62 L72 32 L48 82 Z' },
    {
      role: 'thin',
      d: 'M24 32 H72 M34 16 L40 32 L48 16 L56 32 L62 16 M40 32 L48 82 M56 32 L48 82',
    },
    { d: 'M8 14 H18 M13 9 V19 M78 66 H88 M83 61 V71', w: 2 },
  ],
  bicycle: [
    { role: 'outline', d: circle(24, 62, 20) },
    { role: 'outline', d: circle(72, 62, 20) },
    { fill: circle(24, 62, 2.6) },
    { fill: circle(72, 62, 2.6) },
    { d: 'M24 62 L46 62 L38 34 L24 62 M38 34 H64 L46 62 M64 36 L72 62', w: 3 },
    { d: 'M62 26 L64 36 M60 26 H72', w: 3 },
    { d: 'M31 32 H45', w: 4.4 },
    { role: 'thin', d: 'M42 68 H50 M46 62 L48 68' },
  ],
  tower: [
    { hatch: 'M58 34 H66 V86 H58 Z M60 14 H72 V30 H60 Z', spacing: 2, op: 0.6 },
    { role: 'outline', d: 'M24 30 V10 H34 V18 H42 V10 H54 V18 H62 V10 H72 V30 Z' },
    { role: 'outline', d: 'M30 30 V86 H66 V30' },
    { role: 'outline', d: 'M42 58 V46 C42 36 54 36 54 46 V58 Z' },
    { role: 'outline', d: 'M40 86 V76 C40 68 56 68 56 76 V86' },
    { role: 'thin', d: 'M30 66 H38 M58 64 H66 M30 50 H38' },
    { d: 'M20 86 H76', w: 2.4 },
  ],
  church: [
    { hatch: 'M64 56 H76 V86 H64 Z', spacing: 2 },
    { d: 'M48 12 V3 M44 6 H52', w: 2.4 },
    { role: 'outline', d: 'M40 42 V26 L48 12 L56 26 V42' },
    { role: 'outline', d: 'M18 56 L48 40 L78 56 Z' },
    { role: 'outline', d: 'M22 56 V86 H74 V56' },
    { role: 'outline', d: 'M42 86 V72 C42 62 54 62 54 72 V86' },
    { role: 'thin', d: 'M28 68 V78 C28 72 34 72 34 78 M62 68 V78 C62 72 68 72 68 78' },
    { d: 'M10 86 H86', w: 2.4 },
  ],
};
export default things;
