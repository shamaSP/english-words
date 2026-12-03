/**
 * Вивіска класу на HOME (01_HOME, D-16), намальована ручкою з коду за вивіскою затвердженого PNG:
 * дошка з об'ємом (фаска зверху, торці праворуч і знизу заштриховані), густі волокна дерева біля країв,
 * два цвяхи-кільця, стовпчик із гранню й скошеною верхівкою, листя трави біля основи.
 * Штрихи — спільний Pen-рендерер (DS v1.3 §8, детермінований jitter), без растру й Math.random.
 * Колір ліній — чорнило ілюстрацій, виміряне на PNG (`#0B2594`, DS v1.4 §7.4).
 * Текст (клас, викладач) лежить поверх HTML-ом — він приходить із даних і лишається чистим Inter (DS §2).
 */
import { color, PenCircle, PenCurve, PenLine, PenPath, PenRoundRect } from '@ew/design-system';

type P = { x: number; y: number };

/** Чорнило штрихів ілюстрацій на затверджених PNG (DS v1.4 §7.4: «штрихи ілюстрацій #0B2594»). */
const ART_INK = '#0B2594';
/** Короткі штрихи (волокна, штрихування) — рівна рука: без «хвилі», як риски на PNG. */
const STRAIGHT = { lateral: 0.15, bend: 0.5, segment: 80 } as const;

/** Детермінований «шум» 0…1 (без Math.random у рендері). */
function noise(i: number, salt: number): number {
  const v = Math.sin(i * 91.7 + salt * 47.3) * 43758.5453;
  return v - Math.floor(v);
}

function poly(pts: readonly P[]) {
  return `M${pts.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('L')}Z`;
}

/** Штрихування чотирикутника: відрізки між точками на сторонах a→d і b→c з кроком `step`. */
function hatchQuad(a: P, b: P, c: P, d: P, step: number): [P, P][] {
  const len = Math.hypot(d.x - a.x, d.y - a.y);
  const n = Math.max(2, Math.floor(len / step));
  const out: [P, P][] = [];
  for (let i = 1; i < n; i++) {
    const t = i / n;
    out.push([
      { x: a.x + (d.x - a.x) * t, y: a.y + (d.y - a.y) * t },
      { x: b.x + (c.x - b.x) * t, y: b.y + (c.y - b.y) * t },
    ]);
  }
  return out;
}

function Hatch({
  lines,
  seed,
  opacity,
  weight = 1.05,
}: {
  lines: [P, P][];
  seed: number;
  opacity: number;
  weight?: number;
}) {
  return (
    <>
      {lines.map(([a, b], k) => (
        <PenLine
          key={k}
          x1={a.x}
          y1={a.y}
          x2={b.x}
          y2={b.y}
          seed={seed + k}
          weight={weight}
          color={ART_INK}
          opacity={opacity}
          ink={STRAIGHT}
        />
      ))}
    </>
  );
}

/** Листок трави: вигнута замкнена форма від основи до кінчика з прожилкою (як листя біля стовпчика на PNG). */
function Blade({
  base,
  tip,
  width,
  bend,
  seed,
}: {
  base: P;
  tip: P;
  width: number;
  /** Вигин середньої лінії, частка довжини (знак — у який бік). */
  bend: number;
  seed: number;
}) {
  const dx = tip.x - base.x;
  const dy = tip.y - base.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  // середня лінія — квадратична крива з вигином
  const ctrl = { x: base.x + dx * 0.5 + nx * bend * len, y: base.y + dy * 0.5 + ny * bend * len };
  const at = (t: number) => ({
    x: (1 - t) * (1 - t) * base.x + 2 * (1 - t) * t * ctrl.x + t * t * tip.x,
    y: (1 - t) * (1 - t) * base.y + 2 * (1 - t) * t * ctrl.y + t * t * tip.y,
  });
  const half = (t: number) => width * Math.sin(Math.PI * Math.min(1, t * 1.15)) * (1 - t * 0.35);
  const ts = [0.08, 0.3, 0.55, 0.8];
  const left = ts.map((t) => {
    const c = at(t);
    return { x: c.x + nx * half(t), y: c.y + ny * half(t) };
  });
  const right = ts
    .map((t) => {
      const c = at(t);
      return { x: c.x - nx * half(t), y: c.y - ny * half(t) };
    })
    .reverse();
  const mid = [at(0.05), at(0.35), at(0.65)];
  return (
    <>
      <PenCurve
        points={[base, ...left, tip, ...right]}
        closed
        wobble={0.3}
        fill={color.paper}
        seed={seed}
        weight={1.5}
        color={ART_INK}
      />
      <PenCurve
        points={mid}
        wobble={0.2}
        seed={seed + 1}
        weight={0.9}
        color={ART_INK}
        opacity={0.6}
      />
    </>
  );
}

export function SignBoard({
  width,
  height,
  inner,
  seed = 301,
}: {
  /** Розмір вивіски в пікселях сцени (рамка з PNG). */
  width: number;
  height: number;
  /** Поле тексту, % від рамки вивіски: [x, y, w, h]. */
  inner: readonly number[];
  seed?: number;
}) {
  const [ix = 10, iy = 15, iw = 80, ih = 45] = inner;
  const X = (p: number) => (p / 100) * width;
  const Y = (p: number) => (p / 100) * height;
  // Лицьова площина дошки трохи ширша за поле тексту — як на PNG.
  const L = X(Math.max(2, ix - 6));
  const T = Y(Math.max(4, iy - 5));
  const R = X(Math.min(95, ix + iw + 5));
  const B = Y(iy + ih + 5);
  const bw = R - L;
  const bh = B - T;
  const d = width * 0.035; // глибина дошки
  const r = width * 0.03;
  const ink = ART_INK;
  const W_OUT = 3.4; // контур дошки — найтемніша й найтовща лінія сцени, як на PNG

  // ---- стовпчик: лицьова грань + бічна грань (заштрихована), верх скошений ----
  const pf = width * 0.085;
  const ps = width * 0.04;
  const lean = width * 0.01;
  const topX = L + bw * 0.5 - (pf + ps) / 2;
  const topY = height * 0.015;
  // верх стовпчика: пласка верхівка зі зрізаними кутами й тонкою верхньою гранню (як на PNG)
  const capFront: P[] = [
    { x: topX, y: T + 4 },
    { x: topX, y: topY + 5 },
    { x: topX + 3, y: topY + 2 },
    { x: topX + pf - 3, y: topY + 2 },
    { x: topX + pf, y: topY + 5 },
    { x: topX + pf, y: T + 4 },
  ];
  const capSide: P[] = [
    { x: topX + pf, y: topY + 5 },
    { x: topX + pf + ps, y: topY + 3 },
    { x: topX + pf + ps, y: T + 4 },
    { x: topX + pf, y: T + 4 },
  ];
  const capTop: P[] = [
    { x: topX + 3, y: topY + 2 },
    { x: topX + 3 + ps * 0.8, y: topY - 1 },
    { x: topX + pf + ps - 1, y: topY },
    { x: topX + pf + ps, y: topY + 3 },
  ];
  const lowX = L + bw * 0.47 - (pf + ps) / 2;
  const lowTop = B;
  const lowBottom = height * 0.94;
  const postFront: P[] = [
    { x: lowX, y: lowTop },
    { x: lowX + pf, y: lowTop },
    { x: lowX + pf - lean, y: lowBottom },
    { x: lowX - lean, y: lowBottom + 1 },
  ];
  const postSide: P[] = [
    { x: lowX + pf, y: lowTop },
    { x: lowX + pf + ps, y: lowTop },
    { x: lowX + pf + ps - lean, y: lowBottom - 3 },
    { x: lowX + pf - lean, y: lowBottom },
  ];

  // ---- торці дошки праворуч і знизу ----
  const sideRight: P[] = [
    { x: R - 1, y: T + r * 0.6 },
    { x: R + d, y: T + d * 0.55 + r * 0.6 },
    { x: R + d, y: B + d * 0.55 - r * 0.4 },
    { x: R - 1, y: B - r * 0.4 },
  ];
  const sideBottom: P[] = [
    { x: L + r * 0.6, y: B - 1 },
    { x: R - r * 0.4, y: B - 1 },
    { x: R + d - r * 0.4, y: B + d * 0.55 },
    { x: L + r * 0.6 + d, y: B + d * 0.55 },
  ];

  // ---- волокна: густо біля лівого й правого країв, рідше вгорі й унизу; під текст не заходять ----
  const fieldL = X(ix) + 2;
  const fieldR = X(ix + iw) - 2;
  const grain: { a: P; b: P; w: number; o: number }[] = [];
  const rows = 30;
  for (let k = 0; k < rows; k++) {
    const y = T + 7 + ((bh - 14) * k) / (rows - 1) + (noise(k, 40) - 0.5) * 3;
    let x = L + 3 + noise(k, 1) * 6;
    for (let j = 0; j < 3 && x < fieldL - 4; j++) {
      const x2 = Math.min(x + 4 + noise(k * 3 + j, 2) ** 2 * 40, fieldL);
      if (noise(k * 5 + j, 3) > 0.22)
        grain.push({
          a: { x, y: y + noise(k, 9) },
          b: { x: x2, y: y + noise(k, 10) * 1.2 },
          w: 1 + noise(k * 7 + j, 4) * 1.1,
          o: 0.45 + noise(k * 11 + j, 5) * 0.4,
        });
      x = x2 + 3 + noise(k + j, 6) * 10;
    }
    let xr = R - 3 - noise(k, 7) * 6;
    for (let j = 0; j < 3 && xr > fieldR + 4; j++) {
      const x1 = Math.max(xr - 4 - noise(k * 3 + j, 12) ** 2 * 40, fieldR);
      if (noise(k * 5 + j, 13) > 0.22)
        grain.push({
          a: { x: x1, y: y + 1 + noise(k, 14) },
          b: { x: xr, y: y + 1 + noise(k, 15) * 1.2 },
          w: 1 + noise(k * 7 + j, 16) * 1.1,
          o: 0.45 + noise(k * 11 + j, 17) * 0.4,
        });
      xr = x1 - 3 - noise(k + j, 18) * 10;
    }
  }
  for (let k = 0; k < 12; k++) {
    const x = fieldL + ((fieldR - fieldL) * (k + noise(k, 20) * 0.6)) / 12;
    const len = 5 + noise(k, 21) * 14;
    if (noise(k, 22) > 0.35)
      grain.push({
        a: { x, y: T + 9 + noise(k, 23) * 3 },
        b: { x: x + len, y: T + 9 + noise(k, 24) * 3 },
        w: 1,
        o: 0.4,
      });
    if (noise(k, 25) > 0.35)
      grain.push({
        a: { x, y: B - 6 - noise(k, 26) * 3 },
        b: { x: x + len, y: B - 6 - noise(k, 27) * 3 },
        w: 1,
        o: 0.4,
      });
  }

  // ---- листя трави біля основи стовпчика ----
  const gy = lowBottom + 1;
  const px = lowX + pf + ps;
  const blades: { base: P; tip: P; w: number; bend: number }[] = [
    { base: { x: lowX - 2, y: gy }, tip: { x: lowX - 26, y: gy - 22 }, w: 4.6, bend: -0.18 },
    { base: { x: lowX, y: gy }, tip: { x: lowX - 6, y: gy - 32 }, w: 3.8, bend: -0.12 },
    { base: { x: lowX + 2, y: gy + 1 }, tip: { x: lowX - 34, y: gy - 6 }, w: 3.8, bend: -0.2 },
    { base: { x: px - 2, y: gy - 2 }, tip: { x: px + 26, y: gy - 24 }, w: 4.6, bend: 0.18 },
    { base: { x: px - 1, y: gy - 1 }, tip: { x: px + 6, y: gy - 34 }, w: 3.8, bend: 0.12 },
    { base: { x: px - 3, y: gy }, tip: { x: px + 36, y: gy - 5 }, w: 3.6, bend: 0.2 },
  ];

  const nailX = L + bw * 0.5;
  const nails = [T + (Y(iy) - T) * 0.5, B - (B - Y(iy + ih)) * 0.5];

  return (
    <svg
      className="st-sign__board"
      viewBox={`0 0 ${width.toFixed(1)} ${height.toFixed(1)}`}
      aria-hidden="true"
      overflow="visible"
    >
      {/* стовпчик над дошкою: скошена верхівка, бічна грань заштрихована */}
      <path
        d={poly([...capFront.slice(1, 4), capSide[1]!, capSide[2]!, capFront[0]!])}
        fill={color.paper}
      />
      <Hatch
        lines={hatchQuad(capSide[0]!, capSide[1]!, capSide[2]!, capSide[3]!, 3.2)}
        seed={seed + 200}
        opacity={0.55}
      />
      <PenPath points={capFront} seed={seed} weight={2.6} color={ink} />
      <PenPath points={capSide.slice(0, 3)} seed={seed + 2} weight={2.6} color={ink} />
      <PenPath points={capTop} seed={seed + 3} weight={2.2} color={ink} />
      <PenLine
        x1={topX + pf * 0.45}
        y1={topY + 13}
        x2={topX + pf * 0.42}
        y2={T - 2}
        seed={seed + 4}
        weight={1}
        color={ink}
        opacity={0.5}
      />

      {/* стовпчик під дошкою */}
      <path
        d={poly([postFront[0]!, postSide[1]!, postSide[2]!, postFront[3]!])}
        fill={color.paper}
      />
      <Hatch
        lines={hatchQuad(postSide[0]!, postSide[1]!, postSide[2]!, postSide[3]!, 3.4)}
        seed={seed + 240}
        opacity={0.55}
      />
      <PenPath points={postFront} closed seed={seed + 6} weight={2.8} color={ink} />
      <PenPath points={postSide.slice(1)} seed={seed + 8} weight={2.6} color={ink} />
      {[0.3, 0.68].map((t, i) => (
        <PenLine
          key={`pg${i}`}
          x1={lowX + pf * t}
          y1={lowTop + d + 6 + i * 10}
          x2={lowX + pf * t - lean * 0.9}
          y2={lowBottom - 8 - i * 12}
          seed={seed + 10 + i}
          weight={1.1}
          color={ink}
          opacity={0.55}
        />
      ))}

      {/* торці дошки: заштриховані, під лицьовою площиною */}
      <path d={poly(sideRight)} fill={color.paper} />
      <path d={poly(sideBottom)} fill={color.paper} />
      <Hatch
        lines={hatchQuad(sideRight[0]!, sideRight[1]!, sideRight[2]!, sideRight[3]!, 3)}
        seed={seed + 300}
        opacity={0.7}
        weight={1.1}
      />
      <Hatch
        lines={hatchQuad(sideBottom[0]!, sideBottom[3]!, sideBottom[2]!, sideBottom[1]!, 3.2)}
        seed={seed + 400}
        opacity={0.7}
        weight={1.1}
      />
      <PenPath
        points={[
          sideRight[0]!,
          sideRight[1]!,
          sideRight[2]!,
          sideBottom[2]!,
          sideBottom[3]!,
          sideBottom[0]!,
        ]}
        seed={seed + 20}
        weight={W_OUT}
        color={ink}
      />

      {/* лицьова площина з фаскою вгорі й волокнами; папір під нею непрозорий, щоб фон сцени не просвічував крізь дошку */}
      <rect x={L} y={T} width={bw} height={bh} rx={r} fill={color.paper} />
      <PenRoundRect
        x={L}
        y={T}
        width={bw}
        height={bh}
        radius={r}
        fill={color.paper}
        seed={seed + 41}
        weight={W_OUT}
        color={ink}
      />
      <PenLine
        x1={L + r}
        y1={T + 4.5}
        x2={R - r}
        y2={T + 4}
        seed={seed + 43}
        weight={1.3}
        color={ink}
        opacity={0.7}
      />
      {/* волокна — одиночні злегка вигнуті риски змінної товщини (текстура дерева, як на PNG; не контур) */}
      <g fill="none" stroke={ink} strokeLinecap="round" aria-hidden="true">
        {grain.map((g, k) => {
          const mx = (g.a.x + g.b.x) / 2;
          const my = (g.a.y + g.b.y) / 2 + (noise(k, 31) - 0.5) * 1.6;
          return (
            <path
              key={`g${k}`}
              d={`M${g.a.x.toFixed(1)} ${g.a.y.toFixed(1)}Q${mx.toFixed(1)} ${my.toFixed(1)} ${g.b.x.toFixed(1)} ${g.b.y.toFixed(1)}`}
              strokeWidth={g.w}
              strokeOpacity={g.o}
            />
          );
        })}
      </g>

      {/* два цвяхи-кільця: над і під полем тексту */}
      {nails.map((cy, k) => (
        <g key={`n${k}`}>
          <PenCircle cx={nailX} cy={cy} r={3.4} seed={seed + 90 + k} weight={1.3} color={ink} />
          <PenCircle
            cx={nailX}
            cy={cy}
            r={1.3}
            fill={ink}
            seed={seed + 95 + k}
            weight={0.8}
            color={ink}
          />
        </g>
      ))}

      {/* листя трави біля основи стовпчика */}
      {blades.map((b, k) => (
        <Blade
          key={`b${k}`}
          base={b.base}
          tip={b.tip}
          width={b.w}
          bend={b.bend}
          seed={seed + 500 + k * 7}
        />
      ))}
    </svg>
  );
}
