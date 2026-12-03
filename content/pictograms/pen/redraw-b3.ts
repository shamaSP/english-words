// Третє перемальовування 15 pen-піктограм batch-002 (власник 19.11.2026: «що має позначки погано — погано, потребує переробки»).
// Полотно 96×96 (DS v1.3 §9A). Простіші силуети, без дрібних невпізнаних деталей.
import { circle, type PenLayer } from '../../../packages/content-tools/src/media/pen.ts';

const f = (n: number) => +n.toFixed(1);
/** Хвиляста «мозкова» обводка: n опуклостей навколо еліпса. */
const bumpy = (cx: number, cy: number, rx: number, ry: number, n: number, amp: number) => {
  const pt = (a: number, k: number) =>
    `${f(cx + rx * k * Math.cos(a))} ${f(cy + ry * k * Math.sin(a))}`;
  let d = `M${pt(0, 1)}`;
  for (let i = 0; i < n; i++) {
    const a0 = (i * 2 * Math.PI) / n;
    const a1 = ((i + 1) * 2 * Math.PI) / n;
    d += ` Q${pt((a0 + a1) / 2, 1 + amp)} ${pt(a1, 1)}`;
  }
  return `${d} Z`;
};
/** Зерна кукурудзи: зміщені ряди овалів усередині еліпса-качана. */
const kernels = (cx: number, cy: number, rx: number, ry: number) => {
  let d = '';
  for (let y = cy - ry + 8, row = 0; y <= cy + ry - 6; y += 8.5, row++) {
    const hw = rx * Math.sqrt(Math.max(0, 1 - ((y - cy) / ry) ** 2)) - 4;
    for (let x = cx - hw + (row % 2) * 4; x <= cx + hw - 1; x += 8)
      d += ` ${circle(f(x), f(y), 3, 3.6)}`;
  }
  return d.trim();
};

const redraw: Record<string, PenLayer[]> = {
  bean: [
    { hatch: 'M52 52 C64 52 72 60 68 70 C60 76 50 70 52 52 Z', spacing: 2.2 },
    {
      role: 'outline',
      d: 'M12 36 C14 18 34 12 50 18 C64 24 62 36 52 36 C44 36 42 44 38 50 C32 60 12 56 12 36 Z',
    },
    {
      role: 'outline',
      d: 'M32 74 C30 62 44 56 60 56 C80 56 88 68 78 78 C72 84 64 78 56 80 C46 84 34 86 32 74 Z',
    },
    { role: 'thin', d: 'M20 30 C24 24 32 22 38 24 M44 66 C50 62 60 62 68 64' },
  ],
  brain: [
    { hatch: 'M62 62 C74 58 82 48 82 40 C84 56 76 70 58 72 Z', spacing: 2 },
    { role: 'outline', d: bumpy(48, 44, 38, 28, 12, 0.14) },
    { d: 'M48 16 C44 26 52 32 46 42 C42 50 52 56 48 70', w: 2.4 },
    {
      role: 'thin',
      d: 'M22 38 C28 30 36 34 40 42 M22 54 C30 50 36 56 40 62 M74 38 C68 30 60 34 56 42 M74 54 C66 50 60 56 56 62 M30 28 C36 22 42 24 44 30 M66 28 C60 22 54 24 52 30',
    },
  ],
  cheek: [
    { hatch: circle(26, 56, 9, 6), spacing: 1.8, op: 0.6 },
    { hatch: circle(70, 56, 9, 6), spacing: 1.8, op: 0.6 },
    { role: 'outline', d: circle(48, 48, 36) },
    { fill: circle(37, 40, 3) },
    { fill: circle(59, 40, 3) },
    { d: 'M38 60 C44 68 52 68 58 60', w: 2.4 },
    { role: 'thin', d: circle(26, 56, 9, 6) },
    { role: 'thin', d: circle(70, 56, 9, 6) },
    { d: 'M2 76 L18 62 M10 62 H18 V70', w: 2.2 },
  ],
  chef: [
    { hatch: 'M52 50 H72 V60 H52 Z M58 76 H78 V90 H58 Z', spacing: 2 },
    {
      role: 'outline',
      d: 'M26 36 C14 36 14 14 28 16 C30 6 46 6 48 12 C52 4 68 6 68 16 C82 14 82 36 70 36 Z',
    },
    { role: 'outline', d: 'M26 36 H70 V44 H26 Z' },
    { role: 'outline', d: circle(48, 56, 13) },
    { fill: circle(43, 54, 1.8) },
    { fill: circle(53, 54, 1.8) },
    { d: 'M42 61 C46 66 50 66 54 61', w: 2 },
    { role: 'outline', d: 'M16 90 C16 76 26 70 38 70 H58 C70 70 80 76 80 90 Z' },
    { d: 'M48 70 V90', w: 2 },
    { fill: circle(41, 78, 1.8) },
    { fill: circle(41, 85, 1.8) },
    { fill: circle(55, 78, 1.8) },
    { fill: circle(55, 85, 1.8) },
  ],
  corn: [
    { hatch: 'M56 16 C66 24 68 44 60 62 C66 52 70 30 56 16 Z', spacing: 2 },
    { role: 'outline', d: circle(48, 38, 20, 32) },
    { fill: kernels(48, 38, 20, 32) },
    { role: 'outline', d: 'M44 86 C20 80 12 56 18 40 C26 52 40 62 48 68 Z' },
    { role: 'outline', d: 'M52 86 C76 80 84 56 78 40 C70 52 56 62 48 68 Z' },
    { d: 'M48 70 V90', w: 2.4 },
  ],
  farmer: [
    { hatch: 'M52 66 H70 V90 H52 Z', spacing: 2, op: 0.5 },
    { role: 'outline', d: 'M30 34 C30 14 66 14 66 34 Z' },
    { role: 'outline', d: 'M12 36 C20 30 76 30 84 36 C76 42 20 42 12 36 Z' },
    { role: 'outline', d: circle(48, 50, 14) },
    { fill: circle(43, 48, 1.8) },
    { fill: circle(53, 48, 1.8) },
    { d: 'M42 55 C46 60 50 60 54 55', w: 2 },
    { role: 'outline', d: 'M20 90 C20 74 30 66 40 66 H56 C66 66 76 74 76 90 Z' },
    { role: 'thin', d: 'M38 66 V80 H58 V66 M38 80 V90 M58 80 V90' },
    { d: 'M84 90 V36 M78 36 V46 C78 52 90 52 90 46 V36', w: 2.6 },
  ],
  garlic: [
    { hatch: 'M60 36 C72 46 76 62 66 74 C62 78 56 80 50 80 C60 66 62 48 60 36 Z', spacing: 2.2 },
    {
      role: 'outline',
      d: 'M48 8 C50 20 72 26 76 46 C80 64 66 80 48 80 C30 80 16 64 20 46 C24 26 46 20 48 8 Z',
    },
    {
      role: 'thin',
      d: 'M48 12 C38 34 32 60 48 80 M48 12 C58 34 64 60 48 80 M44 20 C26 36 24 62 34 76 M52 20 C70 36 72 62 62 76',
    },
    { d: 'M42 80 L40 90 M48 80 V92 M54 80 L56 90', w: 2 },
  ],
  hill: [
    { hatch: 'M70 62 C80 62 88 66 92 70 V84 H76 C78 74 76 66 70 62 Z', spacing: 2.2 },
    { role: 'outline', d: 'M4 84 C10 48 40 36 62 52 C72 60 76 72 80 84 Z' },
    { role: 'outline', d: 'M50 84 C58 66 76 58 92 70 V84 Z' },
    { d: 'M2 86 H94', w: 2.2 },
    { role: 'thin', d: 'M18 72 L16 66 M24 70 L24 64 M30 74 L32 68 M62 78 L60 72 M70 78 L72 72' },
    { role: 'outline', d: circle(78, 20, 7) },
    { role: 'thin', d: rays(78, 20, 11, 15, 8) },
  ],
  honey: [
    { hatch: 'M62 34 H72 V76 C72 82 66 86 60 86 H62 Z', spacing: 2 },
    { role: 'outline', d: 'M22 34 H72 V78 C72 84 66 88 60 88 H34 C28 88 22 84 22 78 Z' },
    { role: 'outline', d: 'M18 22 H76 V34 H18 Z' },
    { d: 'M28 34 C28 44 36 44 36 34 M54 34 C54 42 60 42 60 34', w: 2.2 },
    { role: 'thin', d: 'M30 52 H64 V76 H30 Z' },
    { role: 'outline', d: 'M47 54 L57 60 V70 L47 76 L37 70 V60 Z' },
    { role: 'outline', d: circle(84, 14, 5, 4) },
    { role: 'thin', d: 'M82 10 V18 M86 10 V18 M80 8 C78 2 84 2 84 8 M86 8 C86 2 92 2 90 8' },
  ],
  lake: [
    { hatch: 'M26 66 C46 74 72 72 86 62 C82 76 60 84 36 80 Z', spacing: 2 },
    {
      role: 'outline',
      d: 'M6 62 C10 48 30 46 48 48 C68 50 90 52 90 64 C90 76 66 82 48 82 C28 82 4 76 6 62 Z',
    },
    {
      role: 'thin',
      d: 'M22 62 C28 58 34 64 40 60 M50 68 C56 64 62 70 68 66 M32 72 C38 68 44 74 50 70',
    },
    { d: 'M4 44 C16 28 30 30 40 42 M56 42 C68 26 82 28 92 44', w: 2.4 },
    { d: 'M8 52 L6 38 M12 52 L14 36 M16 54 L18 40 M84 54 L86 40 M88 56 L90 42', w: 2 },
    { role: 'outline', d: circle(76, 14, 6) },
    { role: 'thin', d: rays(76, 14, 9, 13, 8) },
  ],
  melon: [
    { hatch: 'M52 56 H84 C84 66 78 76 68 80 L62 74 Z', spacing: 1.8, op: 0.5 },
    { role: 'outline', d: circle(34, 44, 26) },
    {
      role: 'thin',
      d: 'M34 18 C26 30 26 58 34 70 M34 18 C42 30 42 58 34 70 M12 34 C22 38 46 38 56 34 M12 54 C22 50 46 50 56 54',
    },
    { d: 'M34 18 C34 12 38 10 42 8', w: 2.4 },
    { role: 'outline', d: 'M44 52 H90 C90 72 74 84 67 84 C58 84 44 72 44 52 Z' },
    { role: 'thin', d: 'M48 56 H86 C86 70 74 80 67 80 C60 80 48 70 48 56 Z' },
    { fill: 'M58 62 L61 68 L55 68 Z M70 62 L73 68 L67 68 Z M64 70 L67 76 L61 76 Z' },
  ],
  pasta: [
    { hatch: 'M62 56 C74 60 82 64 80 70 C78 78 70 82 62 84 Z', spacing: 2 },
    { role: 'outline', d: 'M10 54 H86 C86 74 72 86 48 86 C24 86 10 74 10 54 Z' },
    { role: 'outline', d: 'M16 54 C14 36 30 24 48 26 C66 24 82 36 80 54' },
    {
      role: 'thin',
      d: 'M22 48 C32 38 44 48 54 38 C62 32 70 40 74 48 M26 56 C34 46 46 54 56 46 M30 40 C38 34 44 38 50 32',
    },
    { d: 'M70 6 V20 M77 4 V20 M84 6 V20 M70 20 C70 28 84 28 84 20', w: 2.4 },
    { d: 'M77 26 V42', w: 3 },
    { d: 'M14 54 H82', w: 2 },
  ],
  pilot: [
    { hatch: 'M56 74 H78 V90 H56 Z', spacing: 2, op: 0.5 },
    { role: 'outline', d: 'M22 30 C22 10 74 10 74 30 Z' },
    { role: 'outline', d: 'M16 30 H80 V38 H16 Z' },
    { role: 'outline', d: 'M40 14 L48 22 L56 14 L48 18 Z' },
    { role: 'outline', d: circle(48, 54, 16) },
    { role: 'outline', d: 'M32 50 H46 V58 H32 Z M50 50 H64 V58 H50 Z' },
    { d: 'M46 53 H50', w: 2 },
    { d: 'M42 64 C46 68 50 68 54 64', w: 2 },
    { role: 'outline', d: 'M14 92 C14 82 24 74 36 72 H60 C72 74 82 82 82 92 Z' },
    { d: 'M44 74 L48 86 L52 74', w: 2.2 },
    { role: 'thin', d: 'M18 84 H30 M66 84 H78' },
  ],
  shoulder: [
    { hatch: circle(20, 46, 11, 11), spacing: 1.8, op: 0.7 },
    { role: 'outline', d: circle(48, 16, 11) },
    { d: 'M43 26 V34 M53 26 V34', w: 2.2 },
    {
      role: 'outline',
      d: 'M43 34 C28 34 14 38 12 52 L10 86 H24 L26 62 V90 H70 V62 L72 86 H86 L84 52 C82 38 68 34 53 34 Z',
    },
    { role: 'thin', d: circle(20, 46, 11, 11) },
    { d: 'M2 22 L12 34 M2 22 H10 M2 22 V30', w: 2.4 },
  ],
  toe: [
    { hatch: circle(26, 24, 11, 13), spacing: 1.6, op: 0.8 },
    {
      role: 'outline',
      d: 'M14 34 C8 56 14 74 26 86 C38 94 56 90 62 78 C70 64 74 46 74 36 C60 36 36 38 14 34 Z',
    },
    { role: 'outline', d: circle(26, 24, 11, 13) },
    { role: 'outline', d: circle(43, 20, 7, 8) },
    { role: 'outline', d: circle(55, 24, 6, 7) },
    { role: 'outline', d: circle(65, 29, 5.4, 6.4) },
    { role: 'outline', d: circle(72, 36, 4.6, 5.4) },
    { d: 'M2 8 L14 18 M2 8 H10 M2 8 V16', w: 2.4 },
  ],
};
/** Промені (для сонця). */
function rays(cx: number, cy: number, r1: number, r2: number, n: number): string {
  return Array.from({ length: n }, (_, i) => {
    const a = (i * 2 * Math.PI) / n;
    return `M${f(cx + r1 * Math.cos(a))} ${f(cy + r1 * Math.sin(a))} L${f(cx + r2 * Math.cos(a))} ${f(cy + r2 * Math.sin(a))}`;
  }).join(' ');
}
export default redraw;
