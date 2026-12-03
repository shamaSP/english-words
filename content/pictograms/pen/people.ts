// Pen-піктограми теми «Люди і сім'я» (DS v1.3 §9A). Полотно 96×96.
// Фігури — узагальнені погруддя без рис конкретних людей (DS §9A: без фото; без персонажів).
import { circle, type PenLayer } from '../../../packages/content-tools/src/media/pen.ts';
import { figure } from './lib/figure.ts';

const f = (n: number) => +n.toFixed(1);

type Hair = 'short' | 'spiky' | 'long' | 'pigtails' | 'bun' | 'bald' | 'curl';
interface Person {
  cx: number;
  cy: number; // центр голови
  r: number; // радіус голови
  w: number; // півширина плечей
  bottom: number;
  hair: Hair;
  tie?: boolean;
  glasses?: boolean;
  mustache?: boolean;
  noBody?: boolean;
}

function person(p: Person): PenLayer[] {
  const { cx, cy, r, w, bottom } = p;
  const top = cy + r - 1; // плечі одразу під підборіддям (голова малюється поверх)
  const out: PenLayer[] = [];
  const shortHair = `M${f(cx - r)} ${f(cy - 1)} C${f(cx - r)} ${f(cy - r * 1.45)} ${f(cx + r)} ${f(cy - r * 1.45)} ${f(cx + r)} ${f(cy - 1)} C${f(cx + r * 0.5)} ${f(cy - r * 0.55)} ${f(cx - r * 0.5)} ${f(cy - r * 0.55)} ${f(cx - r)} ${f(cy - 1)} Z`;
  const longHair = `M${f(cx - r - 2)} ${f(cy + r + 6)} C${f(cx - r - 5)} ${f(cy - r)} ${f(cx - r)} ${f(cy - r * 1.25)} ${f(cx)} ${f(cy - r * 1.18)} C${f(cx + r)} ${f(cy - r * 1.25)} ${f(cx + r + 5)} ${f(cy - r)} ${f(cx + r + 2)} ${f(cy + r + 6)} L${f(cx + r - 3)} ${f(cy + r + 6)} C${f(cx + r - 1)} ${f(cy)} ${f(cx + r - 4)} ${f(cy - r * 0.45)} ${f(cx)} ${f(cy - r * 0.5)} C${f(cx - r + 4)} ${f(cy - r * 0.45)} ${f(cx - r + 1)} ${f(cy)} ${f(cx - r + 3)} ${f(cy + r + 6)} Z`;
  if (p.hair === 'short' || p.hair === 'bun') out.push({ hatch: shortHair, spacing: 1.6 });
  if (p.hair === 'long') out.push({ hatch: longHair, spacing: 1.8 });
  if (p.hair === 'pigtails') {
    out.push({ hatch: shortHair, spacing: 1.6 });
    out.push({ hatch: circle(cx - r - 4, cy + 2, r * 0.42), spacing: 1.6 });
    out.push({ hatch: circle(cx + r + 4, cy + 2, r * 0.42), spacing: 1.6 });
  }
  // тулуб
  if (!p.noBody)
    out.push({
      role: 'outline',
      d: `M${f(cx - w)} ${bottom} L${f(cx - w)} ${f(top + 10)} C${f(cx - w)} ${f(top + 2)} ${f(cx - w / 2)} ${f(top)} ${f(cx)} ${f(top)} C${f(cx + w / 2)} ${f(top)} ${f(cx + w)} ${f(top + 2)} ${f(cx + w)} ${f(top + 10)} L${f(cx + w)} ${bottom}`,
    });
  if (p.tie) {
    out.push({
      hatch: `M${f(cx - 3)} ${f(top + 3)} L${f(cx + 3)} ${f(top + 3)} L${f(cx + 4)} ${f(top + 20)} L${cx} ${f(top + 25)} L${f(cx - 4)} ${f(top + 20)} Z`,
      spacing: 1.4,
    });
    out.push({
      d: `M${f(cx - 3)} ${f(top + 3)} L${f(cx + 3)} ${f(top + 3)} L${f(cx + 4)} ${f(top + 20)} L${cx} ${f(top + 25)} L${f(cx - 4)} ${f(top + 20)} Z`,
      w: 1.8,
    });
    out.push({
      d: `M${f(cx - 9)} ${f(top + 1)} L${cx} ${f(top + 6)} L${f(cx + 9)} ${f(top + 1)}`,
      w: 2,
    });
  }
  // голова
  out.push({ role: 'outline', d: circle(cx, cy, r) });
  if (p.hair === 'short' || p.hair === 'bun' || p.hair === 'pigtails')
    out.push({ d: shortHair, w: 2 });
  if (p.hair === 'spiky')
    out.push({
      d: `M${f(cx - r)} ${f(cy - 2)} L${f(cx - r * 0.8)} ${f(cy - r * 1.25)} L${f(cx - r * 0.35)} ${f(cy - r * 0.8)} L${f(cx)} ${f(cy - r * 1.4)} L${f(cx + r * 0.35)} ${f(cy - r * 0.8)} L${f(cx + r * 0.8)} ${f(cy - r * 1.25)} L${f(cx + r)} ${f(cy - 2)}`,
      w: 2.2,
    });
  if (p.hair === 'long') out.push({ d: longHair, w: 2 });
  if (p.hair === 'pigtails') {
    out.push({ d: circle(cx - r - 4, cy + 2, r * 0.42), w: 2 });
    out.push({ d: circle(cx + r + 4, cy + 2, r * 0.42), w: 2 });
  }
  if (p.hair === 'bun') {
    out.push({ hatch: circle(cx, cy - r - 3, r * 0.4), spacing: 1.4 });
    out.push({ d: circle(cx, cy - r - 3, r * 0.4), w: 2 });
  }
  if (p.hair === 'bald') {
    out.push({
      role: 'thin',
      d: `M${f(cx - r * 0.5)} ${f(cy - r * 0.6)} C${f(cx - r * 0.3)} ${f(cy - r * 0.8)} ${f(cx - r * 0.1)} ${f(cy - r * 0.85)} ${f(cx + r * 0.1)} ${f(cy - r * 0.85)}`,
    });
    out.push({
      d: `M${f(cx - r + 1)} ${f(cy - 4)} C${f(cx - r - 2)} ${f(cy)} ${f(cx - r - 1)} ${f(cy + 4)} ${f(cx - r + 1)} ${f(cy + 6)}`,
      w: 2,
    });
    out.push({
      d: `M${f(cx + r - 1)} ${f(cy - 4)} C${f(cx + r + 2)} ${f(cy)} ${f(cx + r + 1)} ${f(cy + 4)} ${f(cx + r - 1)} ${f(cy + 6)}`,
      w: 2,
    });
  }
  if (p.hair === 'curl')
    out.push({
      d: `M${cx} ${f(cy - r)} C${f(cx - 4)} ${f(cy - r - 6)} ${f(cx + 4)} ${f(cy - r - 8)} ${f(cx + 3)} ${f(cy - r - 3)}`,
      w: 2,
    });
  // обличчя
  const ey = cy + r * 0.08;
  out.push({ fill: circle(cx - r * 0.38, ey, Math.max(1.1, r * 0.11)) });
  out.push({ fill: circle(cx + r * 0.38, ey, Math.max(1.1, r * 0.11)) });
  if (p.glasses) {
    out.push({ role: 'thin', d: circle(cx - r * 0.38, ey, r * 0.27) });
    out.push({ role: 'thin', d: circle(cx + r * 0.38, ey, r * 0.27) });
    out.push({ role: 'thin', d: `M${f(cx - r * 0.11)} ${f(ey)} L${f(cx + r * 0.11)} ${f(ey)}` });
  }
  if (p.mustache)
    out.push(
      {
        fill: `M${f(cx - r * 0.55)} ${f(cy + r * 0.58)} C${f(cx - r * 0.35)} ${f(cy + r * 0.3)} ${f(cx - r * 0.05)} ${f(cy + r * 0.3)} ${cx} ${f(cy + r * 0.42)} C${f(cx + r * 0.05)} ${f(cy + r * 0.3)} ${f(cx + r * 0.35)} ${f(cy + r * 0.3)} ${f(cx + r * 0.55)} ${f(cy + r * 0.58)} C${f(cx + r * 0.3)} ${f(cy + r * 0.48)} ${f(cx - r * 0.3)} ${f(cy + r * 0.48)} ${f(cx - r * 0.55)} ${f(cy + r * 0.58)} Z`,
      },
      {
        role: 'thin',
        d: `M${f(cx - r * 0.22)} ${f(cy + r * 0.7)} C${f(cx - r * 0.08)} ${f(cy + r * 0.78)} ${f(cx + r * 0.08)} ${f(cy + r * 0.78)} ${f(cx + r * 0.22)} ${f(cy + r * 0.7)}`,
      },
    );
  else
    out.push({
      role: 'thin',
      d: `M${f(cx - r * 0.3)} ${f(cy + r * 0.45)} C${f(cx - r * 0.1)} ${f(cy + r * 0.62)} ${f(cx + r * 0.1)} ${f(cy + r * 0.62)} ${f(cx + r * 0.3)} ${f(cy + r * 0.45)}`,
    });
  return out;
}

const people: Record<string, PenLayer[]> = {
  baby: [
    { hatch: 'M24 88 C22 72 30 62 48 62 C66 62 74 72 72 88 Z', spacing: 2.2, op: 0.5 },
    { role: 'outline', d: 'M24 88 C22 72 30 62 48 62 C66 62 74 72 72 88' },
    ...person({ cx: 48, cy: 38, r: 20, w: 0, bottom: 0, hair: 'curl', noBody: true }),
    { d: circle(48, 52, 3.5), w: 2 },
  ],
  child: [
    { hatch: 'M36 44 L60 44 L62 66 L34 66 Z', spacing: 2 },
    { role: 'outline', d: circle(48, 24, 11) },
    { role: 'outline', d: 'M36 44 L60 44 L62 66 L34 66 Z' },
    { d: 'M36 46 L22 60 M60 46 L74 60', w: 3 },
    { d: 'M42 66 L40 88 M54 66 L56 88', w: 3 },
    { fill: circle(44, 25, 1.4) },
    { fill: circle(52, 25, 1.4) },
    { role: 'thin', d: 'M45 29 C47 31 49 31 51 29' },
    { d: 'M48 35 L48 44', w: 2.4 },
  ],
  boy: figure({ cx: 48, h: 62, kid: true, hair: 'spiky', wear: 'shirt' }),
  girl: figure({ cx: 48, h: 62, kid: true, hair: 'pigtails', wear: 'dress' }),
  man: figure({ cx: 48, h: 80, hair: 'short', wear: 'shirt', tie: true }),
  woman: figure({ cx: 48, h: 80, hair: 'long', wear: 'dress' }),
  friend: [
    ...figure({ cx: 26, h: 60, kid: true, hair: 'spiky', wear: 'shirt', right: [47, 38] }),
    ...figure({ cx: 70, h: 60, kid: true, hair: 'pigtails', wear: 'dress', left: [49, 38] }),
    { role: 'thin', d: 'M44 30 L41 25 M48 28 L48 22 M52 30 L55 25' },
  ],
  doctor: [
    ...figure({ cx: 48, h: 80, hair: 'short', wear: 'coat', plain: true }),
    // стетоскоп
    { d: 'M44 31 C46 40 50 46 54 47 C57 44 57 38 54 31', w: 2 },
    { d: circle(55, 50, 2.6), w: 2 },
    // хрестик на кишені
    {
      fill: 'M37 50 L40 50 L40 47 L43 47 L43 50 L46 50 L46 53 L43 53 L43 56 L40 56 L40 53 L37 53 Z',
    },
  ],
  family: [
    ...figure({ cx: 14, h: 76, hair: 'short', wear: 'shirt', right: [28, 66] }),
    ...figure({ cx: 82, h: 72, hair: 'long', wear: 'dress', left: [68, 66] }),
    ...figure({
      cx: 38,
      h: 42,
      kid: true,
      hair: 'spiky',
      wear: 'shirt',
      left: [28, 67],
      right: [48, 70],
    }),
    ...figure({
      cx: 58,
      h: 42,
      kid: true,
      hair: 'pigtails',
      wear: 'dress',
      left: [48, 70],
      right: [68, 67],
    }),
  ],
  mother: [
    ...figure({ cx: 34, h: 80, hair: 'long', wear: 'dress', right: [54, 62] }),
    ...figure({ cx: 70, h: 48, kid: true, hair: 'pigtails', wear: 'dress', left: [55, 62] }),
  ],
  father: [
    ...figure({ cx: 34, h: 80, hair: 'short', wear: 'shirt', right: [54, 62] }),
    ...figure({ cx: 70, h: 48, kid: true, hair: 'spiky', wear: 'shirt', left: [55, 62] }),
  ],
  brother: [
    ...figure({ cx: 30, h: 66, kid: true, hair: 'short', wear: 'shirt', right: [50, 66] }),
    ...figure({ cx: 70, h: 50, kid: true, hair: 'spiky', wear: 'shirt', left: [51, 66] }),
  ],
  sister: [
    ...figure({ cx: 30, h: 66, kid: true, hair: 'long', wear: 'dress', right: [50, 66] }),
    ...figure({ cx: 70, h: 50, kid: true, hair: 'pigtails', wear: 'dress', left: [51, 66] }),
  ],
  grandmother: figure({
    cx: 44,
    h: 74,
    hair: 'bun',
    wear: 'dress',
    glasses: true,
    cane: true,
    stoop: 3,
    right: [66, 60],
  }),
  grandfather: figure({
    cx: 44,
    h: 76,
    hair: 'bald',
    wear: 'shirt',
    glasses: true,
    mustache: true,
    cane: true,
    stoop: 3,
    right: [66, 60],
  }),
};

export default people;
