/**
 * Pen-піктограми слів у мові Design System v1.3 §8–9A: «синя кулькова ручка», один колір (currentColor),
 * прозорий фон, простий силует, штрихування тіні (PenHatch ≈45°), детермінований джиттер (без Math.random).
 * Еталон — яблуко на затвердженому PNG 02_LEARN_WORDS (D-16). Рендер — чистий TS без браузера: той самий spec +
 * та сама назва → байт-у-байт той самий SVG (Dictionary §11: відтворюваність; DS §8: seeded jitter).
 *
 * Spec — масив шарів у полотні 96×96; шляхи лише з абсолютними командами M L H V C Q Z (кола — через `circle()`).
 *   { role: 'outline', d, inner? }  — жирний контур у 3 проходи; inner = масштаб тонкої внутрішньої лінії (0.85–0.92)
 *   { role: 'line' | 'thin', d, w? } — деталь / дрібна деталь
 *   { hatch: d, spacing?, angle?, op? } — штрихування, обрізане по області d (evenodd: «кільце» з двох підшляхів)
 *   { fill: d }                       — суцільна дрібна деталь (зіниця)
 */

export type PenLayer =
  | { readonly role: 'outline'; readonly d: string; readonly inner?: number; readonly w?: number }
  | { readonly role?: 'line' | 'thin'; readonly d: string; readonly w?: number }
  | {
      readonly hatch: string;
      readonly spacing?: number;
      readonly angle?: number;
      readonly op?: number;
    }
  | { readonly fill: string };

export const PEN_RENDERER_VERSION = 'pen-pictogram-v1';
const SIZE = 96;
type Pt = readonly [number, number];

// ---------- детермінований шум ----------

export function hashSeed(s: string): number {
  let h = 2166136261;
  for (const ch of s) {
    h ^= ch.codePointAt(0)!;
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

function smoothNoise(r: () => number, n: number): (t: number) => number {
  const k = Array.from({ length: n }, () => r() * 2 - 1);
  return (t) => {
    const x = Math.min(Math.max(t, 0), 1) * (n - 1);
    const i = Math.floor(x);
    const f = x - i;
    const a = k[Math.min(i, n - 1)]!;
    const b = k[Math.min(i + 1, n - 1)]!;
    const u = f * f * (3 - 2 * f);
    return a + (b - a) * u;
  };
}

// ---------- геометрія шляху ----------

interface Polyline {
  readonly pts: Pt[];
  readonly closed: boolean;
}

/** Розбиває d на підшляхи й дискретизує кривими з кроком ~step. Підтримує абсолютні M L H V C Q Z. */
export function flatten(d: string, step = 1.2): Polyline[] {
  const tokens = d.match(/[MLHVCQZ]|-?\d*\.?\d+(?:e-?\d+)?/gi) ?? [];
  const out: Polyline[] = [];
  let cur: Pt[] = [];
  let cmd = '';
  let i = 0;
  let p: Pt = [0, 0];
  let start: Pt = [0, 0];
  const num = () => Number(tokens[i++]);
  const push = (q: Pt) => cur.push(q);
  const seg = (f: (t: number) => Pt, approxLen: number) => {
    const n = Math.max(2, Math.ceil(approxLen / step));
    for (let k = 1; k <= n; k++) push(f(k / n));
  };
  const finish = (closed: boolean) => {
    if (cur.length > 1) out.push({ pts: cur, closed });
    cur = [];
  };
  while (i < tokens.length) {
    const t = tokens[i]!;
    if (/^[A-Za-z]$/.test(t)) {
      cmd = t;
      i++;
      if (cmd !== cmd.toUpperCase())
        throw new Error(`relative path command "${cmd}" not supported`);
      if (cmd === 'Z') {
        if (cur.length) {
          seg(
            (u) => [p[0] + (start[0] - p[0]) * u, p[1] + (start[1] - p[1]) * u],
            Math.hypot(start[0] - p[0], start[1] - p[1]),
          );
          p = start;
        }
        finish(true);
      }
      continue;
    }
    const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (cmd === 'M') {
      finish(false);
      p = start = [num(), num()];
      push(p);
      cmd = 'L';
    } else if (cmd === 'L' || cmd === 'H' || cmd === 'V') {
      const q: Pt = cmd === 'L' ? [num(), num()] : cmd === 'H' ? [num(), p[1]] : [p[0], num()];
      const a = p;
      seg((u) => [a[0] + (q[0] - a[0]) * u, a[1] + (q[1] - a[1]) * u], dist(a, q));
      p = q;
    } else if (cmd === 'C') {
      const a = p;
      const c1: Pt = [num(), num()];
      const c2: Pt = [num(), num()];
      const b: Pt = [num(), num()];
      seg(
        (u) => {
          const v = 1 - u;
          return [
            v * v * v * a[0] + 3 * v * v * u * c1[0] + 3 * v * u * u * c2[0] + u * u * u * b[0],
            v * v * v * a[1] + 3 * v * v * u * c1[1] + 3 * v * u * u * c2[1] + u * u * u * b[1],
          ];
        },
        dist(a, c1) + dist(c1, c2) + dist(c2, b),
      );
      p = b;
    } else if (cmd === 'Q') {
      const a = p;
      const c: Pt = [num(), num()];
      const b: Pt = [num(), num()];
      seg(
        (u) => {
          const v = 1 - u;
          return [
            v * v * a[0] + 2 * v * u * c[0] + u * u * b[0],
            v * v * a[1] + 2 * v * u * c[1] + u * u * b[1],
          ];
        },
        dist(a, c) + dist(c, b),
      );
      p = b;
    } else throw new Error(`unsupported path command "${cmd}"`);
  }
  finish(false);
  return out;
}

/** Дзеркало шляху відносно вертикальної осі x = 48 (лише пари координат: команди M L C Q Z). */
export function mirrorX(d: string): string {
  let axis = 0;
  return d.replace(/[A-Za-z]|-?\d*\.?\d+/g, (t) => {
    if (/[A-Za-z]/.test(t)) {
      if (/[HV]/.test(t)) throw new Error('mirrorX: H/V not supported');
      axis = 0;
      return t;
    }
    const v = Number(t);
    const r = axis === 0 ? 96 - v : v;
    axis ^= 1;
    return (+r.toFixed(2)).toString();
  });
}

const K = 0.5523;
/** Коло через 4 кубічні Безьє (лише абсолютні команди). */
export function circle(x: number, y: number, r: number, ry = r): string {
  const f = (n: number) => +n.toFixed(2);
  return `M${f(x - r)} ${f(y)} C${f(x - r)} ${f(y - K * ry)} ${f(x - K * r)} ${f(y - ry)} ${f(x)} ${f(y - ry)} C${f(x + K * r)} ${f(y - ry)} ${f(x + r)} ${f(y - K * ry)} ${f(x + r)} ${f(y)} C${f(x + r)} ${f(y + K * ry)} ${f(x + K * r)} ${f(y + ry)} ${f(x)} ${f(y + ry)} C${f(x - K * r)} ${f(y + ry)} ${f(x - r)} ${f(y + K * ry)} ${f(x - r)} ${f(y)} Z`;
}

/** Масштабує абсолютний шлях навколо центру його bbox (для внутрішньої лінії outline). */
export function scalePath(d: string, s: number): string {
  const pts = flatten(d).flatMap((p) => p.pts);
  const xs = pts.map((q) => q[0]);
  const ys = pts.map((q) => q[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  let axis = 0;
  return d.replace(/[A-Za-z]|-?\d*\.?\d+/g, (t) => {
    if (/[A-Za-z]/.test(t)) {
      axis = t === 'V' ? 1 : 0;
      return t;
    }
    const v = Number(t);
    const r = axis === 0 ? cx + (v - cx) * s : cy + (v - cy) * s;
    axis = axis === 0 ? 1 : 0;
    return (+r.toFixed(2)).toString();
  });
}

const fmt = (n: number) => (+n.toFixed(2)).toString();

function toD(pts: readonly Pt[]): string {
  let d = `M${fmt(pts[0]![0])} ${fmt(pts[0]![1])}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [x, y] = pts[i]!;
    const [x2, y2] = pts[i + 1]!;
    d += ` Q${fmt(x)} ${fmt(y)} ${fmt((x + x2) / 2)} ${fmt((y + y2) / 2)}`;
  }
  const l = pts[pts.length - 1]!;
  return d + ` L${fmt(l[0])} ${fmt(l[1])}`;
}

function pathLength(pts: readonly Pt[]): number {
  let L = 0;
  for (let i = 1; i < pts.length; i++)
    L += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
  return L;
}

function penStroke(
  d: string,
  seed: number,
  o: { w: number; op?: number; amp: number; freq: number; overshoot?: number },
): string {
  const r = rng(seed);
  return flatten(d)
    .map((poly) => {
      const L = pathLength(poly.pts);
      const n = Math.max(3, Math.round(L / o.freq));
      const nx = smoothNoise(r, n);
      const ny = smoothNoise(r, n);
      const m = poly.pts.length;
      let pts: Pt[] = poly.pts.map((q, i) => {
        const t = poly.closed && i === m - 1 ? 0 : i / (m - 1);
        return [q[0] + nx(t) * o.amp, q[1] + ny(t) * o.amp];
      });
      if (poly.closed && o.overshoot) {
        const k = Math.ceil(o.overshoot / 1.2);
        pts = pts.concat(
          pts.slice(1, k + 1).map((q): Pt => [q[0] + (r() - 0.5) * 0.6, q[1] + (r() - 0.5) * 0.6]),
        );
      }
      return `<path d="${toD(pts)}" stroke-width="${fmt(o.w)}"${o.op !== undefined && o.op < 1 ? ` stroke-opacity="${o.op}"` : ''}/>`;
    })
    .join('');
}

function penHatch(
  region: string,
  seed: number,
  id: string,
  o: { angle: number; spacing: number; op: number },
): string {
  const r = rng(seed);
  const pts = flatten(region).flatMap((p) => p.pts);
  const xs = pts.map((q) => q[0]);
  const ys = pts.map((q) => q[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const R =
    Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 2 + 2;
  const a = (o.angle * Math.PI) / 180;
  const dx = Math.cos(a);
  const dy = Math.sin(a);
  let lines = '';
  for (let off = -R; off <= R; off += o.spacing * 0.62 * (0.85 + r() * 0.3)) {
    const ox = cx - dy * off;
    const oy = cy + dx * off;
    const t1 = -R * (0.9 + r() * 0.1);
    const t2 = R * (0.9 + r() * 0.1);
    const x1 = ox + dx * t1;
    const y1 = oy + dy * t1;
    const x2 = ox + dx * t2;
    const y2 = oy + dy * t2;
    lines += `<path d="M${fmt(x1)} ${fmt(y1)} Q${fmt((x1 + x2) / 2 + (r() - 0.5) * 0.8)} ${fmt((y1 + y2) / 2 + (r() - 0.5) * 0.8)} ${fmt(x2)} ${fmt(y2)}"/>`;
  }
  return `<clipPath id="${id}"><path d="${region}" clip-rule="evenodd"/></clipPath><g clip-path="url(#${id})" stroke-width="0.7" stroke-opacity="${o.op}">${lines}</g>`;
}

/** Рендер піктограми. `name` задає seed і префікс id (унікальні id — щоб кілька SVG на сторінці не конфліктували). */
export function renderPen(name: string, layers: readonly PenLayer[]): string {
  const seed = hashSeed(name);
  const idp = `p${seed.toString(36)}`;
  let hatches = '';
  let body = '';
  layers.forEach((l, k) => {
    const sd = seed + (k + 1) * 7919;
    if ('hatch' in l) {
      hatches += penHatch(l.hatch, sd, `${idp}-${k}`, {
        angle: l.angle ?? -45,
        spacing: l.spacing ?? 3,
        op: l.op ?? 0.8,
      });
    } else if ('fill' in l) {
      body += `<path d="${l.fill}" fill="currentColor" stroke="none"/>`;
    } else if (l.role === 'outline') {
      body += penStroke(l.d, sd, { w: l.w ?? 2.8, amp: 0.55, freq: 16, overshoot: 3 });
      body += penStroke(l.d, sd + 1, { w: 1.3, op: 0.6, amp: 1.3, freq: 11 });
      body += penStroke(l.d, sd + 2, { w: 0.9, op: 0.35, amp: 1.6, freq: 9 });
      if (l.inner)
        body += penStroke(scalePath(l.d, l.inner), sd + 3, {
          w: 1.3,
          op: 0.75,
          amp: 0.45,
          freq: 12,
        });
    } else if (l.role === 'thin') {
      body += penStroke(l.d, sd, { w: l.w ?? 1.2, op: 0.8, amp: 0.35, freq: 10 });
    } else {
      body += penStroke(l.d, sd, { w: (l.w ?? 2.6) * 0.8, amp: 0.45, freq: 14 });
      body += penStroke(l.d, sd + 1, { w: 1, op: 0.45, amp: 0.8, freq: 10 });
    }
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">${hatches}${body}</svg>\n`;
}

/** Інваріанти DS §9A для готового SVG: один колір, без фону, растру, скриптів, тексту. */
export function checkPenSvg(svg: string): string[] {
  const p: string[] = [];
  if (!/viewBox="0 0 96 96"/.test(svg)) p.push('viewBox is not 0 0 96 96');
  if (/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i.test(svg)) p.push('hard-coded colour');
  if (/<(image|script|text|foreignObject|style)\b/i.test(svg)) p.push('forbidden element');
  if (/fill="(?!none|currentColor)/.test(svg)) p.push('non-ink fill');
  if (/NaN|Infinity/.test(svg)) p.push('invalid number');
  return p;
}
