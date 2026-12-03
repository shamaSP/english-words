// Спільний конструктор фігури людини на весь зріст для pen-піктограм (DS v1.3 §9A).
// Узагальнена фігура без рис конкретної людини: голова, волосся, тулуб, руки, ноги.
// Еталон пропорцій — піктограма `child` (схвалена власником 06.11).
import { circle, type PenLayer } from '../../../../packages/content-tools/src/media/pen.ts';

const f = (n: number) => +n.toFixed(1);

/** Дуга кола полілінією (кути в градусах, SVG: y вниз). Повертає «L x y …» без M. */
export function arcL(cx: number, cy: number, r: number, a0: number, a1: number, n = 16): string {
  let d = '';
  for (let i = 0; i <= n; i++) {
    const a = ((a0 + ((a1 - a0) * i) / n) * Math.PI) / 180;
    d += ` L${f(cx + r * Math.cos(a))} ${f(cy + r * Math.sin(a))}`;
  }
  return d;
}

export type Hair = 'short' | 'spiky' | 'long' | 'pigtails' | 'bun' | 'bald' | 'none';
export type Pt = readonly [number, number];

export interface Figure {
  cx: number;
  /** Зріст у LU (ноги стоять на y = foot). Дорослий ≈ 78, дитина ≈ 50. */
  h: number;
  foot?: number;
  kid?: boolean;
  hair: Hair;
  /** 'shirt' — сорочка + штани; 'dress' — сукня-трапеція; 'coat' — довгий відкритий халат. */
  wear: 'shirt' | 'dress' | 'coat';
  /** Кінці рук (кисті). За замовчуванням — опущені вздовж тулуба. */
  left?: Pt;
  right?: Pt;
  glasses?: boolean;
  mustache?: boolean;
  tie?: boolean;
  /** Ціпок у правій руці. */
  cane?: boolean;
  /** Сорочку/сукню не штрихувати (для «білого» халата чи виділення). */
  plain?: boolean;
  /** Сутулість: зсув голови вперед (вправо) у LU. */
  stoop?: number;
}

export interface FigureGeom {
  hy: number;
  r: number;
  sy: number;
  hipY: number;
  sw: number;
  leftShoulder: Pt;
  rightShoulder: Pt;
  left: Pt;
  right: Pt;
}

export function geom(p: Figure): FigureGeom {
  const foot = p.foot ?? 88;
  const r = f(p.h * (p.kid ? 0.19 : 0.135));
  const hy = f(foot - p.h + r);
  const sy = f(hy + r + p.h * 0.05);
  const hipY = f(sy + p.h * (p.kid ? 0.3 : 0.36));
  const sw = f(p.h * (p.kid ? 0.2 : 0.16));
  const armLen = p.h * (p.kid ? 0.34 : 0.38);
  const leftShoulder: Pt = [f(p.cx - sw), f(sy + 2)];
  const rightShoulder: Pt = [f(p.cx + sw), f(sy + 2)];
  return {
    hy,
    r,
    sy,
    hipY,
    sw,
    leftShoulder,
    rightShoulder,
    left: p.left ?? [f(p.cx - sw - p.h * 0.08), f(sy + 2 + armLen)],
    right: p.right ?? [f(p.cx + sw + p.h * 0.08), f(sy + 2 + armLen)],
  };
}

export function figure(p: Figure): PenLayer[] {
  const g = geom(p);
  const { cx } = p;
  const foot = p.foot ?? 88;
  const { r, sy, hipY, sw } = g;
  const hx = cx + (p.stoop ?? 0);
  const hy = g.hy + (p.stoop ? Math.abs(p.stoop) * 0.4 : 0);
  const out: PenLayer[] = [];
  const hw = f(sw * 0.72);

  // ноги (під одягом)
  const legGap = f(p.h * (p.kid ? 0.07 : 0.06));
  const legTop =
    p.wear === 'dress' ? f(hipY + p.h * 0.08) : p.wear === 'coat' ? f(hipY + p.h * 0.1) : hipY;
  out.push({ role: 'outline', d: `M${f(cx - legGap)} ${legTop} L${f(cx - legGap - 1)} ${foot}` });
  out.push({ role: 'outline', d: `M${f(cx + legGap)} ${legTop} L${f(cx + legGap + 1)} ${foot}` });
  out.push({ d: `M${f(cx - legGap - 1)} ${foot} L${f(cx - legGap - 6)} ${foot}`, w: 2.6 });
  out.push({ d: `M${f(cx + legGap + 1)} ${foot} L${f(cx + legGap + 6)} ${foot}`, w: 2.6 });

  // руки (під тулубом, щоб плече сховалося під одягом)
  out.push({
    role: 'outline',
    d: `M${g.leftShoulder[0]} ${g.leftShoulder[1]} L${g.left[0]} ${g.left[1]}`,
  });
  out.push({
    role: 'outline',
    d: `M${g.rightShoulder[0]} ${g.rightShoulder[1]} L${g.right[0]} ${g.right[1]}`,
  });
  out.push({ d: circle(g.left[0], g.left[1], 1.6), w: 2 });
  out.push({ d: circle(g.right[0], g.right[1], 1.6), w: 2 });

  // тулуб
  const shoulders = `M${f(cx - sw)} ${f(sy + 6)} C${f(cx - sw)} ${f(sy + 1)} ${f(cx - sw + 3)} ${sy} ${f(cx - sw + 6)} ${sy} L${f(cx + sw - 6)} ${sy} C${f(cx + sw - 3)} ${sy} ${f(cx + sw)} ${f(sy + 1)} ${f(cx + sw)} ${f(sy + 6)}`;
  let torso: string;
  if (p.wear === 'dress') {
    const hemY = f(hipY + p.h * 0.08);
    const hemW = f(sw * 1.45);
    torso = `${shoulders} L${f(cx + sw - 2)} ${f(sy + p.h * 0.16)} L${f(cx + hemW)} ${hemY} L${f(cx - hemW)} ${hemY} L${f(cx - sw + 2)} ${f(sy + p.h * 0.16)} Z`;
  } else if (p.wear === 'coat') {
    const hemY = f(hipY + p.h * 0.1);
    torso = `${shoulders} L${f(cx + sw + 2)} ${hemY} L${f(cx - sw - 2)} ${hemY} Z`;
  } else {
    torso = `${shoulders} L${f(cx + hw)} ${hipY} L${f(cx - hw)} ${hipY} Z`;
  }
  if (!p.plain) out.push({ hatch: torso, spacing: p.wear === 'dress' ? 2.2 : 2.4 });
  out.push({ role: 'outline', d: torso });
  if (p.wear === 'coat') {
    const hemY = f(hipY + p.h * 0.1);
    // відкриті поли й лацкани
    out.push({ d: `M${f(cx - 4)} ${sy} L${cx} ${f(sy + 10)} L${f(cx + 4)} ${sy}`, w: 2 });
    out.push({ d: `M${cx} ${f(sy + 10)} L${cx} ${hemY}`, w: 1.8 });
  }
  if (p.tie) {
    const t = `M${f(cx - 2.5)} ${f(sy + 1)} L${f(cx + 2.5)} ${f(sy + 1)} L${f(cx + 3.5)} ${f(sy + 14)} L${cx} ${f(sy + 18)} L${f(cx - 3.5)} ${f(sy + 14)} Z`;
    out.push({ fill: t });
  }
  if (p.cane) {
    const [x, y] = g.right;
    out.push({
      d: `M${f(x)} ${f(y - 4)} C${f(x)} ${f(y - 9)} ${f(x + 7)} ${f(y - 9)} ${f(x + 7)} ${f(y - 4)}`,
      w: 2.6,
    });
    out.push({ d: `M${f(x)} ${f(y - 4)} L${f(x + 1)} ${foot}`, w: 2.6 });
  }

  // шия
  out.push({ d: `M${f(hx)} ${f(hy + r)} L${f(cx)} ${sy}`, w: 2.4 });

  // волосся позаду голови
  if (p.hair === 'long') {
    const outer = `M${f(hx - r - 1)} ${f(hy + r + 5)} C${f(hx - r - 5)} ${f(hy - r * 0.6)} ${f(hx - r * 0.7)} ${f(hy - r * 1.3)} ${f(hx)} ${f(hy - r * 1.25)} C${f(hx + r * 0.7)} ${f(hy - r * 1.3)} ${f(hx + r + 5)} ${f(hy - r * 0.6)} ${f(hx + r + 1)} ${f(hy + r + 5)}`;
    // область між зовнішнім контуром волосся і верхньою частиною голови
    const region = `${outer}${arcL(hx, hy, r, 50, -230, 24)} Z`;
    out.push({ hatch: region, spacing: 1.6 });
    out.push({ d: outer, w: 2.2 });
    out.push({
      d: `M${f(hx - r - 1)} ${f(hy + r + 5)} L${f(hx - r * 0.64)} ${f(hy + r * 0.77)}`,
      w: 2,
    });
    out.push({
      d: `M${f(hx + r + 1)} ${f(hy + r + 5)} L${f(hx + r * 0.64)} ${f(hy + r * 0.77)}`,
      w: 2,
    });
  }
  if (p.hair === 'pigtails') {
    for (const s of [-1, 1]) {
      const tail = `M${f(hx + s * r * 0.95)} ${f(hy - r * 0.3)} C${f(hx + s * (r + 7))} ${f(hy - r * 0.6)} ${f(hx + s * (r + 8))} ${f(hy + r * 0.6)} ${f(hx + s * (r + 3))} ${f(hy + r * 0.9)} C${f(hx + s * (r + 4))} ${f(hy + r * 0.3)} ${f(hx + s * (r + 1))} ${f(hy)} ${f(hx + s * r)} ${f(hy + r * 0.05)} Z`;
      out.push({ hatch: tail, spacing: 1.4 });
      out.push({ d: tail, w: 2 });
    }
  }
  if (p.hair === 'bun') {
    out.push({ hatch: circle(hx, hy - r - 2, r * 0.42), spacing: 1.4 });
    out.push({ d: circle(hx, hy - r - 2, r * 0.42), w: 2 });
  }

  // голова (біла — прикриває штрихування волосся позаду)
  out.push({ role: 'outline', d: circle(hx, hy, r) });

  // волосся на голові
  const cap = `M${f(hx - r)} ${f(hy - 1)} C${f(hx - r)} ${f(hy - r * 1.4)} ${f(hx + r)} ${f(hy - r * 1.4)} ${f(hx + r)} ${f(hy - 1)} C${f(hx + r * 0.6)} ${f(hy - r * 0.5)} ${f(hx - r * 0.2)} ${f(hy - r * 0.75)} ${f(hx - r)} ${f(hy - 1)} Z`;
  if (p.hair === 'short' || p.hair === 'long' || p.hair === 'pigtails' || p.hair === 'bun') {
    out.push({ hatch: cap, spacing: 1.4 });
    out.push({ d: cap, w: 2 });
  }
  if (p.hair === 'spiky') {
    const sp = `M${f(hx - r)} ${f(hy - 1)} L${f(hx - r * 0.85)} ${f(hy - r * 1.3)} L${f(hx - r * 0.4)} ${f(hy - r * 0.95)} L${f(hx - r * 0.1)} ${f(hy - r * 1.45)} L${f(hx + r * 0.25)} ${f(hy - r * 0.95)} L${f(hx + r * 0.7)} ${f(hy - r * 1.35)} L${f(hx + r * 0.75)} ${f(hy - r * 0.75)} L${f(hx + r)} ${f(hy - 1)} C${f(hx + r * 0.5)} ${f(hy - r * 0.55)} ${f(hx - r * 0.5)} ${f(hy - r * 0.55)} ${f(hx - r)} ${f(hy - 1)} Z`;
    out.push({ hatch: sp, spacing: 1.4 });
    out.push({ d: sp, w: 2 });
  }
  if (p.hair === 'bald') {
    for (const s of [-1, 1]) {
      out.push({
        d: `M${f(hx + s * (r - 1))} ${f(hy - r * 0.45)} C${f(hx + s * (r + 3))} ${f(hy - r * 0.2)} ${f(hx + s * (r + 3))} ${f(hy + r * 0.25)} ${f(hx + s * (r - 1))} ${f(hy + r * 0.4)}`,
        w: 2.4,
      });
    }
    out.push({
      role: 'thin',
      d: `M${f(hx - r * 0.4)} ${f(hy - r * 0.6)} C${f(hx - r * 0.2)} ${f(hy - r * 0.75)} ${f(hx)} ${f(hy - r * 0.78)} ${f(hx + r * 0.2)} ${f(hy - r * 0.75)}`,
    });
  }

  // обличчя
  const ey = hy + r * 0.1;
  const ex = r * 0.38;
  out.push({ fill: circle(hx - ex, ey, Math.max(1.1, r * 0.11)) });
  out.push({ fill: circle(hx + ex, ey, Math.max(1.1, r * 0.11)) });
  if (p.glasses) {
    out.push({ role: 'thin', d: circle(hx - ex, ey, r * 0.28) });
    out.push({ role: 'thin', d: circle(hx + ex, ey, r * 0.28) });
    out.push({
      role: 'thin',
      d: `M${f(hx - ex + r * 0.28)} ${f(ey)} L${f(hx + ex - r * 0.28)} ${f(ey)}`,
    });
  }
  if (p.mustache) {
    out.push({
      fill: `M${f(hx - r * 0.5)} ${f(hy + r * 0.62)} C${f(hx - r * 0.3)} ${f(hy + r * 0.36)} ${f(hx - r * 0.05)} ${f(hy + r * 0.36)} ${f(hx)} ${f(hy + r * 0.46)} C${f(hx + r * 0.05)} ${f(hy + r * 0.36)} ${f(hx + r * 0.3)} ${f(hy + r * 0.36)} ${f(hx + r * 0.5)} ${f(hy + r * 0.62)} C${f(hx + r * 0.3)} ${f(hy + r * 0.52)} ${f(hx - r * 0.3)} ${f(hy + r * 0.52)} ${f(hx - r * 0.5)} ${f(hy + r * 0.62)} Z`,
    });
  } else {
    out.push({
      role: 'thin',
      d: `M${f(hx - r * 0.3)} ${f(hy + r * 0.48)} C${f(hx - r * 0.1)} ${f(hy + r * 0.66)} ${f(hx + r * 0.1)} ${f(hy + r * 0.66)} ${f(hx + r * 0.3)} ${f(hy + r * 0.48)}`,
    });
  }
  return out;
}
