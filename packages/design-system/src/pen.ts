/**
 * Ballpoint rendering contract — Design System v1.3 §8 (одна спільна система; фічі не малюють «рукописні» лінії самі).
 * Чиста детермінована геометрія: однакове `seed` → однакова лінія в кожному кадрі (§8.2: shimmer заборонено).
 * Візуальна мова — за еталоном Lane Runner Mobile v6_7: поперечне тремтіння вздовж лінії + легкий вигин,
 * три проходи ручки (§8.1), прямокутник = чотири окремі штрихи (§8.4), коло з нерівним радіусом (§8.5).
 * Рендерери (SVG/React тут, canvas — у грі) лише малюють ці дані.
 */

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** Детермінований псевдовипадковий шум [0, 1) за числовим зерном (без Math.random — §8.2). */
export function hash(v: number): number {
  const x = Math.sin(v * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/** Зсув у межах ±amp/2. */
export function jitter(seed: number, amp: number): number {
  return (hash(seed) - 0.5) * amp;
}

export interface InkOptions {
  /** Поперечне тремтіння, повний розмах LU (2.2 = повна сила; менше — пропорційно спокійніша рука). */
  readonly lateral?: number;
  /** Вигин усієї лінії, повний розмах LU (масштабує прогин L2). */
  readonly bend?: number;
  /** Довжина сегмента LU. */
  readonly segment?: number;
  /** Рівень рукописності (D-38: 2.5). */
  readonly level?: number;
  /** Точна фігура (платформи, колеса, бігун, іконки): спокійна рука, без гачків і виходу за кінці. */
  readonly precise?: boolean;
}

/**
 * D-38 / DS-08: параметри «руки». Рівень штриха 2.5 — вибір власника 18.11.2026;
 * ролі живих ліній — стенд v4, погоджено 19.11.2026 («супер, тепер застосуй ці правила»).
 */
export const HAND = {
  level: 2.5,
  /** Швидкість появи, LU/мс; амплітуда «дихання», LU; утримання одного варіанта, мс [min, max]. */
  roles: {
    frame: { speed: 1.1, boil: 0.6, hold: [600, 1100] },
    card: { speed: 0.7, boil: 0.8, hold: [260, 600] },
    plaque: { speed: 0.6, boil: 0.8, hold: [240, 620] },
    hud: { speed: 0.55, boil: 0.6, hold: [300, 700] },
    bar: { speed: 0.7, boil: 0.7, hold: [200, 450] },
    precise: { speed: 0.8, boil: 0.3, hold: [500, 1000] },
    still: { speed: 1.4, boil: 0, hold: [0, 0] },
  },
} as const;

export type PenRole = keyof typeof HAND.roles;

/** Детермінована послідовність [0, 1) від зерна (без Math.random — §8.2). */
export function seededRandom(seed: number): () => number {
  let k = 0;
  return () => hash(seed * 1.618 + k++ * 7.31 + 0.5);
}

/** Плавний шум уздовж лінії: три синусоїди з фазами від зерна (L1). */
export function smoothNoise(rand: () => number): (t: number) => number {
  const a = [rand() * 6.28, rand() * 6.28, rand() * 6.28];
  const f = [0.8 + rand(), 2.2 + rand() * 2, 5 + rand() * 3];
  return (t) =>
    Math.sin(t * f[0] * 6.28 + a[0]) * 0.6 +
    Math.sin(t * f[1] * 6.28 + a[1]) * 0.28 +
    Math.sin(t * f[2] * 6.28 + a[2]) * 0.12;
}

/**
 * Точки «рукописного» відрізка (DS-08 L1–L3): хвиля вздовж лінії, прогин, вихід за кінці, гачки, легкий поворот.
 * Короткі відрізки (іконки) масштабуються вниз, щоб форма не ламалась.
 */
export function inkPoints(a: Point, b: Point, seed: number, o: InkOptions = {}): Point[] {
  const level = o.level ?? HAND.level;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.max(1, Math.hypot(dx, dy));
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const precise = o.precise === true;
  const amp = ((o.lateral ?? 2.2) / 2.2) * Math.min(1, len / 60) * (precise ? 0.35 : 1);
  const bendK = (o.bend ?? 1.8) / 1.8;
  const R = seededRandom(seed);
  const n = smoothNoise(R);
  // Еталон — плашка «cat» (власник 19.11 10:46): прогин не росте з довжиною, ±1,2 LU максимум.
  const bow = (R() - 0.5) * 2.4 * amp * bendK;
  const A = level * 0.65 * amp;
  const s0 = precise ? -0.5 : -(R() * level * 1.4 * amp);
  const s1 = len + (precise ? 0.6 : (R() * level * 2.2 + level * 0.5) * amp);
  const steps = Math.max(4, Math.round(len / Math.min(o.segment ?? 8, 8)));
  const rot = (R() - 0.5) * 0.006 * level * amp;
  const pts: Point[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const s = s0 + (s1 - s0) * t;
    const off = bow * Math.sin(Math.PI * t) + A * n((t * len) / 110) + rot * (s - len / 2);
    pts.push({ x: a.x + ux * s + nx * off, y: a.y + uy * s + ny * off });
  }
  if (!precise && amp > 0.3 && R() < 0.55) {
    const h = (R() < 0.5 ? -1 : 1) * level * 1.2 * amp;
    pts.unshift({ x: pts[0].x - ux * 1.5 + nx * h, y: pts[0].y - uy * 1.5 + ny * h });
  }
  if (!precise && amp > 0.3 && R() < 0.35) {
    const q = pts[pts.length - 1];
    const h = (R() < 0.5 ? -1 : 1) * level * amp;
    pts.push({ x: q.x + ux + nx * h, y: q.y + uy + ny * h });
  }
  return pts;
}

/** «Дихання» (DS-08 F8): та сама лінія з плавним зсувом точок і малим загальним прогином. */
export function breathePoints(points: readonly Point[], seed: number, amp: number): Point[] {
  if (amp <= 0) return points.slice();
  const R = seededRandom(seed);
  const n1 = smoothNoise(R);
  const n2 = smoothNoise(R);
  const bw = (R() - 0.5) * amp * 0.8;
  const last = Math.max(1, points.length - 1);
  return points.map((p, i) => {
    const b = bw * Math.sin((Math.PI * i) / last);
    return { x: p.x + amp * n1(i * 0.11) + b, y: p.y + amp * n2(i * 0.11 + 0.5) + b };
  });
}

/** Довжина ламаної, LU. */
export function polylineLength(points: readonly Point[]): number {
  let l = 0;
  for (let i = 1; i < points.length; i++)
    l += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  return l;
}

export interface InkChunk {
  readonly d: string;
  readonly width: number;
  readonly length: number;
}

/**
 * Натиск (L4) і пропуск чорнила (L5). Штрих ділиться на 3 частини: кінці тонші (≈0.72), середина товща (≈1.05)
 * плюс шум. З `gap` середина вкорочується з обох боків — коротка ділянка без чорнила, як у кулькової ручки.
 * Мало елементів на штрих — продуктивність на слабких телефонах.
 */
export function inkChunks(
  points: readonly Point[],
  seed: number,
  width: number,
  gap = false,
  pressure = true,
): InkChunk[] {
  const n = points.length;
  if (n < 2) return [];
  const R = seededRandom(seed + 999);
  const out: InkChunk[] = [];
  // Точки щільні (~8 LU) і вже плавні — ламана читається як крива; короткий d і без копій масивів — легший DOM.
  const push = (from: number, to: number, k: number) => {
    if (to - from < 1) return;
    let d = `M${Math.round(points[from].x * 10) / 10} ${Math.round(points[from].y * 10) / 10}`;
    let length = 0;
    for (let i = from + 1; i <= to; i++) {
      const p = points[i];
      const q = points[i - 1];
      d += `L${Math.round(p.x * 10) / 10} ${Math.round(p.y * 10) / 10}`;
      length += Math.hypot(p.x - q.x, p.y - q.y);
    }
    const w = Math.max(0.2, Math.round(width * (k + (R() - 0.5) * 0.16) * 10) / 10);
    out.push({ d, width: w, length });
  };
  if (n < 7 || (!pressure && !gap)) {
    push(0, n - 1, 0.95);
    return out;
  }
  if (!pressure) {
    // Лише пропуск чорнила: дві частини з короткою щілиною посередині.
    const mid = Math.round(n * (0.35 + R() * 0.3));
    push(0, mid - 1, 0.9);
    push(mid + 1, n - 1, 0.9);
    return out;
  }
  const i1 = Math.max(1, Math.round(n * (0.18 + R() * 0.08)));
  const i2 = Math.min(n - 2, Math.round(n * (0.74 + R() * 0.08)));
  push(0, i1, 0.72);
  if (gap && i2 - i1 > 4 && R() < 0.6) {
    const mid = Math.round((i1 + i2) / 2);
    push(i1, mid - 1, 1.05);
    push(mid + 1, i2, 1.05);
  } else push(i1, i2, 1.05);
  push(i2, n - 1, 0.7);
  return out;
}

/** Один прохід ручки (§8.1): та сама траєкторія, інша ширина/непрозорість і крихітний зсув. */
export interface PenPass {
  readonly widthFactor: number;
  readonly opacity: number;
  readonly dx: number;
  readonly dy: number;
}

/** §8.1: A — 1.0× / ~72 %; B — ~0.58× / ~22 %; C (ghost) — ~0.40× / ~12 %, протилежний зсув. */
export const PEN_PASSES: readonly PenPass[] = [
  { widthFactor: 1, opacity: 0.72, dx: 0, dy: 0 },
  { widthFactor: 0.58, opacity: 0.22, dx: 0.55, dy: -0.35 },
  { widthFactor: 0.4, opacity: 0.12, dx: -0.45, dy: 0.4 },
];

/** Коло: два проходи (§8.5 «repeated outline pass»). */
export const CIRCLE_PASSES: readonly PenPass[] = [
  { widthFactor: 1, opacity: 0.75, dx: 0, dy: 0 },
  { widthFactor: 0.57, opacity: 0.18, dx: 0.45, dy: -0.25 },
];

export interface Stroke {
  readonly points: readonly Point[];
  readonly closed?: boolean;
}

/** SVG path data для штриха зі зсувом проходу. Округлення до 0.01 LU — стабільний DOM між рендерами. */
export function toPathData(s: Stroke, dx = 0, dy = 0): string {
  const r = (n: number) => Math.round(n * 100) / 100;
  const d = s.points.map((p, i) => `${i ? 'L' : 'M'}${r(p.x + dx)} ${r(p.y + dy)}`).join('');
  return s.closed ? `${d}Z` : d;
}

export function lineStroke(a: Point, b: Point, seed: number, o?: InkOptions): Stroke {
  return { points: inkPoints(a, b, seed, o) };
}

/** §8.4: чотири пов'язані людські штрихи з крихітним перехлестом на кутах. */
export function rectStrokes(
  x: number,
  y: number,
  w: number,
  h: number,
  seed: number,
  o?: InkOptions,
): Stroke[] {
  const over = 0.9; // overshoot LU
  return [
    lineStroke({ x: x - over, y }, { x: x + w + over, y }, seed + 1, o),
    lineStroke({ x: x + w, y: y - over }, { x: x + w, y: y + h + over }, seed + 2, o),
    lineStroke({ x: x + w + over, y: y + h }, { x: x - over, y: y + h }, seed + 3, o),
    lineStroke({ x, y: y + h + over }, { x, y: y - over }, seed + 4, o),
  ];
}

/** Точки дуги (кут у радіанах, вісь Y вниз). */
export function arcPoints(
  cx: number,
  cy: number,
  r: number,
  from: number,
  to: number,
  n = 8,
): Point[] {
  const pts: Point[] = [];
  for (let i = 0; i <= n; i++) {
    const a = from + ((to - from) * i) / n;
    pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
  }
  return pts;
}

/** Плавна крива через задані точки з дрібним детермінованим тремтінням (іконки, дуги, листя). */
export function curveStroke(
  points: readonly Point[],
  seed: number,
  wobble = 0.5,
  closed = false,
): Stroke {
  return {
    points: points.map((p, i) => ({
      x: p.x + jitter(seed + i * 3.7, wobble),
      y: p.y + jitter(seed + i * 5.3 + 17, wobble),
    })),
    closed,
  };
}

/**
 * DS v1.4 §2.3 (D-16): скруглений прямокутник. Як і §8.4 — чотири людські штрихи; кожен веде сторону
 * і наступний кут. Радіус кута «гуляє» на ±0.4 LU — ідеальної математичної дуги немає.
 */
export function roundRectStrokes(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  seed: number,
  o?: InkOptions,
): Stroke[] {
  const rr = Math.min(r, w / 2, h / 2);
  // Еталон — плашка «cat» (19.11 10:46): кути з перехльостом, а не дуга; радіус лишається для заливки й фокусу.
  if (rr < 1 || (o?.level ?? HAND.level) > 0) return rectStrokes(x, y, w, h, seed, o);
  const q = Math.PI / 2;
  const side = (a: Point, b: Point, k: number, cx: number, cy: number, from: number): Stroke => {
    const corner = arcPoints(cx, cy, rr + jitter(seed + k * 31, 0.8), from, from + q, 5);
    return { points: [...inkPoints(a, b, seed + k, o), ...corner.slice(1)] };
  };
  return [
    side({ x: x + rr, y }, { x: x + w - rr, y }, 1, x + w - rr, y + rr, -q),
    side({ x: x + w, y: y + rr }, { x: x + w, y: y + h - rr }, 2, x + w - rr, y + h - rr, 0),
    side({ x: x + w - rr, y: y + h }, { x: x + rr, y: y + h }, 3, x + rr, y + h - rr, q),
    side({ x, y: y + h - rr }, { x, y: y + rr }, 4, x + rr, y + rr, 2 * q),
  ];
}

/** Контур заливки скругленого прямокутника (лише для fill під рукописним контуром, не як видима лінія). */
export function roundRectFillPath(x: number, y: number, w: number, h: number, r: number): string {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  return (
    `M${x + rr} ${y}H${x + w - rr}Q${x + w} ${y} ${x + w} ${y + rr}V${y + h - rr}` +
    `Q${x + w} ${y + h} ${x + w - rr} ${y + h}H${x + rr}Q${x} ${y + h} ${x} ${y + h - rr}V${y + rr}` +
    `Q${x} ${y} ${x + rr} ${y}Z`
  );
}

/** §8.5 + DS-08 L7: коло з нерівним радіусом, трохи яйцеподібне, з перехльостом кінця. */
export function circleStroke(
  cx: number,
  cy: number,
  r: number,
  seed: number,
  wobble = 1.2,
): Stroke {
  const n = 32;
  const R = seededRandom(seed + 41);
  const big = Math.min(1, Math.max(0, (r - 6) / 14));
  // Коло замкнене й рівне (точні ігрові фігури): ледь помітний перехльост, без «яйця».
  const turn = 1 + big * 0.03;
  const egg = 1 + (R() - 0.5) * 0.03 * big;
  const a0 = R() * Math.PI * 2;
  const points: Point[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = a0 + t * turn * Math.PI * 2;
    const rr = r + jitter(seed + i * 3.7, wobble) + t * big * 0.4;
    points.push({ x: cx + Math.cos(a) * rr * egg, y: cy + (Math.sin(a) * rr) / egg });
  }
  return { points };
}

export interface Bounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * §9 PenHatch: паралельні штрихи під ~45°, крок ~5–7 LU, з детермінованою варіацією.
 * Лінії покривають bounds із запасом; обрізання (clipPath) — на боці рендерера.
 */
export function hatchStrokes(b: Bounds, seed: number, angleDeg = 45, spacing = 6): Stroke[] {
  const a = (angleDeg * Math.PI) / 180;
  const dir = { x: Math.cos(a), y: -Math.sin(a) };
  const nrm = { x: -dir.y, y: dir.x };
  const cx = b.x + b.width / 2;
  const cy = b.y + b.height / 2;
  const half = Math.hypot(b.width, b.height) / 2 + 2;
  const strokes: Stroke[] = [];
  let k = 0;
  for (let off = -half; off <= half; off += spacing) {
    const o = off + jitter(seed + k * 5.3, spacing * 0.25);
    const px = cx + nrm.x * o;
    const py = cy + nrm.y * o;
    strokes.push(
      lineStroke(
        { x: px - dir.x * half, y: py - dir.y * half },
        { x: px + dir.x * half, y: py + dir.y * half },
        seed + 100 + k,
        {
          lateral: 1.2,
          bend: 1,
        },
      ),
    );
    k++;
  }
  return strokes;
}

/**
 * §7.3: папір у клітинку, але не ідеальний CSS-градієнт — кожна лінія з ледь помітним зсувом і непрозорістю.
 * Повертає лінії для плитки width × height (рендерер повторює плитку).
 */
export function gridLines(
  width: number,
  height: number,
  step: number,
  seed: number,
  jitterAmp = 0.4,
) {
  const lines: { x1: number; y1: number; x2: number; y2: number; opacity: number }[] = [];
  let i = 0;
  for (let x = 0; x < width; x += step, i++) {
    const j = jitter(seed + i * 2.1, jitterAmp);
    lines.push({
      x1: x + j,
      y1: 0,
      x2: x - j,
      y2: height,
      opacity: 0.85 + jitter(seed + i * 7.7, 0.3),
    });
  }
  for (let y = 0; y < height; y += step, i++) {
    const j = jitter(seed + i * 2.1, jitterAmp);
    lines.push({
      x1: 0,
      y1: y + j,
      x2: width,
      y2: y - j,
      opacity: 0.85 + jitter(seed + i * 7.7, 0.3),
    });
  }
  return lines;
}

/** Стабільне числове зерно з рядка (id компонента) — щоб лінії не «стрибали» між рендерами. */
export function seedFrom(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0) % 100000;
}
