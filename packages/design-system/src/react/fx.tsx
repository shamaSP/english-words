/**
 * DS-08 (D-38): «джус» ручкою і маркер-виділювач — спільні ефекти для екранів та ігор.
 * Усе малюється штрихом кулькової ручки або мазком маркера; світіння, тіней і градієнтів немає (DS v1.4 §5).
 * Геометрія детермінована від seed; рух — CSS (pen.css), з prefers-reduced-motion ефекти статичні.
 * Ефекти не володіють станом: гра монтує їх на час фідбеку й прибирає, логіка не чекає анімації.
 */
import { type CSSProperties, type ReactNode, useEffect, useRef } from 'react';
import { inkPoints, type Point, seededRandom, smoothNoise } from '../pen.ts';
import { color } from '../tokens.ts';

/** Маркер-виділювач (власник 19.11 10:53): колір і прозорість мазка. Не тінт стану — лише акцент і тон. */
export const MARKER = {
  green: { color: '#2FBF71', opacity: 0.26 },
  yellow: { color: '#F8C343', opacity: 0.42 },
  blue: { color: '#5AA9F5', opacity: 0.24 },
  mint: { color: '#3FCB8B', opacity: 0.3 },
  red: { color: '#EF4444', opacity: 0.2 },
} as const;
export type MarkerKind = keyof typeof MARKER;

const r1 = (v: number) => Math.round(v * 10) / 10;
const toD = (pts: readonly Point[]) => `M${pts.map((p) => `${r1(p.x)} ${r1(p.y)}`).join('L')}`;

function reducedMotion(): boolean {
  return (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function' ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** Штрих, що «проводиться» (pathLength=1 + CSS fx-draw). */
function Drawn({
  d,
  stroke,
  width,
  delay = 0,
  dur = 260,
  opacity = 0.85,
  cap = 'round',
  blend,
}: {
  d: string;
  stroke: string;
  width: number;
  delay?: number;
  dur?: number;
  opacity?: number;
  cap?: 'round' | 'butt';
  blend?: boolean;
}) {
  const style: CSSProperties = {
    animationDelay: `${delay}ms`,
    animationDuration: `${dur}ms`,
    ...(blend ? { mixBlendMode: 'multiply' } : null),
  };
  return (
    <path
      d={d}
      pathLength={1}
      className="fx-draw"
      fill="none"
      stroke={stroke}
      strokeWidth={width}
      strokeLinecap={cap}
      strokeLinejoin="round"
      opacity={opacity}
      style={style}
    />
  );
}

/** Мазки маркера: 1–5 широких горизонтальних смуг, кінці не збігаються з контуром, перекриття густіше. */
export function markerStrokes(
  x: number,
  y: number,
  w: number,
  h: number,
  seed: number,
  rowHeight = 22,
): { d: string; width: number }[] {
  const R = seededRandom(seed);
  const rows = Math.max(1, Math.round(h / rowHeight));
  const bw = (h / rows) * 1.3;
  const out: { d: string; width: number }[] = [];
  for (let i = 0; i < rows; i++) {
    const yy = y + ((i + 0.5) * h) / rows + (R() - 0.5) * 3;
    const x0 = x + 3 + (R() - 0.3) * Math.min(10, w * 0.08);
    const x1 = x + w - 3 + (R() - 0.6) * Math.min(10, w * 0.08);
    const n = smoothNoise(R);
    const tilt = (R() - 0.5) * 3;
    const pts: Point[] = [];
    for (let k = 0; k <= 10; k++) {
      const t = k / 10;
      pts.push({ x: x0 + (x1 - x0) * t, y: yy + n(t * 0.8) * 2.2 + (t - 0.5) * tilt });
    }
    out.push({ d: toD(pts), width: Math.round(bw * (0.9 + R() * 0.2) * 10) / 10 });
  }
  return out;
}

/**
 * «Вільний» маркер (власник 26.11: «художньо не дуже акуратно і трішки виходити за контур»; той самий, що на картках
 * HOME): широкі мазки навскіс із нерівними кінцями, місцями на 0–5 px за контур, шар трохи зсунутий, кілька мазків
 * пропущено, другий рідкий прохід під іншим кутом. Детерміновано від seed.
 */
export function looseMarkerStrokes(
  x: number,
  y: number,
  w: number,
  h: number,
  seed: number,
): { d: string; width: number }[] {
  const R = seededRandom(seed + 77);
  const out: { d: string; width: number }[] = [];
  // Ширина мазка — від висоти елемента: на низьких кнопках вужча, на великих картках до ~34 px.
  const base = Math.max(9, Math.min(22, h * 0.36));
  const span = base * 0.55;
  const shiftX = 1 + R() * 2;
  const shiftY = 1 + R() * 1.5;
  const sweep = (deg: number, gap: number, cover: number, wmin: number, wspan: number) => {
    // Пропуски мазків — керовані, а не «як випаде»: у першому проході пропускається не більше одного мазка.
    let skipped = cover >= 0.9 ? 0 : -1;
    const a = (deg * Math.PI) / 180;
    const ca = Math.cos(a),
      sa = Math.sin(a);
    const reach = Math.hypot(w, h);
    for (let k = -Math.ceil(reach / gap); k <= Math.ceil(reach / gap); k++) {
      const off = k * gap + (R() - 0.5) * gap * 0.25;
      const px = x + w / 2 - sa * off,
        py = y + h / 2 + ca * off;
      const sw = wmin + R() * wspan;
      const inset = sw * 0.5 - R() * Math.min(5, h * 0.08);
      const x0 = x + inset,
        x1 = x + w - inset,
        y0 = y + inset,
        y1 = y + h - inset;
      let t0 = -Infinity,
        t1 = Infinity;
      for (const [p, d, lo, hi] of [
        [px, ca, x0, x1],
        [py, sa, y0, y1],
      ] as const) {
        if (Math.abs(d) < 1e-6) {
          if (p < lo || p > hi) t0 = Infinity;
          continue;
        }
        const ta = (lo - p) / d,
          tb = (hi - p) / d;
        t0 = Math.max(t0, Math.min(ta, tb));
        t1 = Math.min(t1, Math.max(ta, tb));
      }
      if (!(t1 - t0 > sw * 0.15)) continue;
      const roll = R();
      if (skipped < 0 ? roll > cover : skipped === 0 && roll > cover) {
        if (skipped === 0) skipped = 1;
        continue;
      }
      t0 += (R() - 0.3) * sw * 0.3;
      t1 -= (R() - 0.3) * sw * 0.3;
      const n = smoothNoise(R);
      const pts: Point[] = [];
      for (let i = 0; i <= 6; i++) {
        const t = t0 + ((t1 - t0) * i) / 6;
        pts.push({
          x: px + ca * t + shiftX,
          y: py + sa * t + shiftY + n(i / 6) * Math.min(3, sw * 0.12),
        });
      }
      out.push({ d: toD(pts), width: r1(sw) });
    }
  };
  sweep(-34 + (R() - 0.5) * 8, base * 0.92, 0.92, base, span);
  sweep(-8 + (R() - 0.5) * 10, base * 2, 0.35, base * 0.6, span * 0.6);
  return out;
}

export function PenMarker({
  x,
  y,
  width,
  height,
  seed,
  kind,
}: {
  x: number;
  y: number;
  width: number;
  height: number;
  seed: number;
  kind: MarkerKind;
  /** Не використовується з 26.11 (вільний маркер навскіс); лишено для сумісності. */
  rowHeight?: number;
  /** Не використовується: анімацію появи прибрано (власник 25–26.11). */
  swipe?: boolean;
  delay?: number;
}) {
  const m = MARKER[kind];
  const strokes = looseMarkerStrokes(x, y, width, height, seed);
  return (
    <g
      aria-hidden="true"
      className="fx-marker"
      style={{ mixBlendMode: 'multiply' }}
      opacity={m.opacity * 1.05}
    >
      {strokes.map((s, i) => (
        <path
          key={i}
          d={s.d}
          fill="none"
          stroke={m.color}
          strokeWidth={s.width}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </g>
  );
}

function ellipsePoints(cx: number, cy: number, rx: number, ry: number, seed: number): Point[] {
  const R = seededRandom(seed);
  const n = smoothNoise(R);
  const a0 = R() * Math.PI * 2;
  const turn = 1.08 + R() * 0.1;
  const tilt = (R() - 0.5) * 0.3;
  const pts: Point[] = [];
  for (let i = 0; i <= 44; i++) {
    const t = i / 44;
    const a = a0 + t * turn * Math.PI * 2;
    const k = 1 + n(t * 1.6) * 0.05 + t * 0.08;
    const px = Math.cos(a) * rx * k;
    const py = Math.sin(a) * ry * k;
    pts.push({
      x: cx + px * Math.cos(tilt) - py * Math.sin(tilt),
      y: cy + px * Math.sin(tilt) + py * Math.cos(tilt),
    });
  }
  return pts;
}

/** Штрихи-промені навколо цілі (замість світіння, §5). */
export function FxBurst({
  cx,
  cy,
  rx,
  ry,
  seed,
  tone = color.ink,
  count = 9,
  delay = 0,
}: {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  seed: number;
  tone?: string;
  count?: number;
  delay?: number;
}) {
  return (
    <g aria-hidden="true" className="fx-motion">
      {Array.from({ length: count }, (_, k) => {
        const a = (k / count) * Math.PI * 2 + 0.2;
        const c = Math.cos(a);
        const s = Math.sin(a);
        const pts = inkPoints(
          { x: cx + c * rx, y: cy + s * ry },
          { x: cx + c * (rx + 14), y: cy + s * (ry + 10) },
          seed + k,
          { precise: true },
        );
        return (
          <Drawn key={k} d={toD(pts)} stroke={tone} width={1.6} delay={delay + k * 15} dur={120} />
        );
      })}
    </g>
  );
}

/** Правильно: зелений мазок маркера, обведення як учитель, галочка, промені (F2 + F5). */
export function FxCorrect({
  x,
  y,
  width,
  height,
  seed,
  marker = true,
  burst = true,
}: {
  x: number;
  y: number;
  width: number;
  height: number;
  seed: number;
  marker?: boolean;
  burst?: boolean;
}) {
  const cx = x + width / 2;
  const cy = y + height / 2;
  const rx = width / 2 + 14;
  const ry = height / 2 + 12;
  const tick = [
    ...inkPoints({ x: x + width - 26, y: y + 4 }, { x: x + width - 16, y: y + 16 }, seed + 3, {
      precise: true,
    }),
    ...inkPoints({ x: x + width - 16, y: y + 16 }, { x: x + width + 8, y: y - 16 }, seed + 4, {
      precise: true,
    }),
  ];
  return (
    <g aria-hidden="true">
      {marker && (
        <PenMarker
          x={x + 4}
          y={y + 6}
          width={width - 8}
          height={height - 12}
          seed={seed}
          kind="green"
        />
      )}
      <Drawn
        d={toD(ellipsePoints(cx, cy, rx, ry, seed + 1))}
        stroke={color.success}
        width={2.6}
        dur={300}
      />
      <Drawn d={toD(tick)} stroke={color.success} width={3.2} delay={220} dur={170} />
      {burst && <FxBurst cx={cx} cy={cy} rx={rx + 10} ry={ry + 8} seed={seed + 20} delay={240} />}
    </g>
  );
}

/** Помилка: блідий червоний мазок і червоний зигзаг-закреслення (F3). Коротко, без «драми» (DS §12A). */
export function FxWrong({
  x,
  y,
  width,
  height,
  seed,
}: {
  x: number;
  y: number;
  width: number;
  height: number;
  seed: number;
}) {
  const R = seededRandom(seed);
  const rows = Math.max(3, Math.round(height / 9));
  const pts: Point[] = [{ x: x + 8, y: y + 8 }];
  for (let k = 0; k < rows; k++) {
    const yy = y + 10 + ((height - 16) * k) / rows;
    pts.push({ x: x + width - 8 - R() * 6, y: yy + R() * 3 });
    pts.push({ x: x + 8 + R() * 6, y: yy + (height - 16) / rows / 2 + R() * 3 });
  }
  const d = toD(pts);
  return (
    <g aria-hidden="true">
      <PenMarker
        x={x + 4}
        y={y + 6}
        width={width - 8}
        height={height - 12}
        seed={seed + 9}
        kind="red"
      />
      <Drawn d={d} stroke={color.error} width={2.2} dur={280} />
      <Drawn d={d} stroke={color.error} width={1.1} dur={280} opacity={0.3} />
    </g>
  );
}

/**
 * Повна тривалість ефектів, мс: скільки гра має тримати ефект на сцені, щоб анімація дограла до кінця й плавно
 * згасла. Раніше ігри прибирали ефект раніше (350–600 мс) — галочка й промені обривались, напис зникав посеред
 * анімації (власник 19.11: «підтвердження не повна анімація, вона не зникає»).
 * correct: маркер ≤ 400 + галочка до 390 + промені до 480 → тримати й згаснути до 750.
 */
export const FX_TIMING = { correct: 750, wrong: 550, fly: 850 } as const;

/** Прозорість ефекту за віком (активний час гри): повністю видно, в останні `fadeMs` — плавно згасає до 0. */
export function fxFade(ageMs: number, totalMs: number, fadeMs = 200): number {
  if (ageMs < 0) return 1;
  return Math.max(0, Math.min(1, (totalMs - ageMs) / fadeMs));
}

/**
 * «+4 с», «−3 с», «+10»: число злітає й тане (F12). З `age` (мс активного часу гри) анімація рахується від часу гри:
 * пауза її зупиняє, і вона завжди доходить до кінця за `FX_TIMING.fly`. Без `age` — CSS-анімація, як раніше.
 */
export function FxFly({
  x,
  y,
  text,
  tone = color.ink,
  size = 16,
  age,
}: {
  x: number;
  y: number;
  text: string;
  tone?: string;
  size?: number;
  age?: number;
}) {
  let style: CSSProperties = {};
  if (age !== undefined) {
    const p = Math.max(0, Math.min(1, age / FX_TIMING.fly));
    const ease = 1 - (1 - p) * (1 - p);
    style = { ['--fx-fly-y' as string]: `${-24 * ease}px`, opacity: 1 - ease };
  }
  return (
    <text
      aria-hidden="true"
      className={age === undefined ? 'fx-fly' : 'fx-fly-js'}
      x={x}
      y={y}
      textAnchor="middle"
      fontSize={size}
      fontWeight={800}
      fill={tone}
      style={{ fontFamily: 'Inter, system-ui, sans-serif', pointerEvents: 'none', ...style }}
    >
      {text}
    </text>
  );
}

/** Розрив контуру (F4): прямокутник розлітається на 12 штрихів. */
export function FxShatter({
  x,
  y,
  width,
  height,
  seed,
  tone = color.ink,
}: {
  x: number;
  y: number;
  width: number;
  height: number;
  seed: number;
  tone?: string;
}) {
  const R = seededRandom(seed);
  const cx = x + width / 2;
  const cy = y + height / 2;
  const at = (t: number): Point =>
    t < 0.25
      ? { x: x + t * 4 * width, y }
      : t < 0.5
        ? { x: x + width, y: y + (t - 0.25) * 4 * height }
        : t < 0.75
          ? { x: x + width - (t - 0.5) * 4 * width, y: y + height }
          : { x, y: y + height - (t - 0.75) * 4 * height };
  return (
    <g aria-hidden="true" className="fx-motion">
      {Array.from({ length: 12 }, (_, k) => {
        const a = at(k / 12);
        const b = at((k + 0.6) / 12);
        const pts = inkPoints(a, b, seed + k, { precise: true });
        const style = {
          '--fx-dx': `${Math.round((a.x - cx) * 0.45 + (R() - 0.5) * 20)}px`,
          '--fx-dy': `${Math.round((a.y - cy) * 0.9 + (R() - 0.5) * 20)}px`,
          '--fx-rot': `${Math.round((R() - 0.5) * 50)}deg`,
        } as CSSProperties;
        return (
          <path
            key={k}
            className="fx-frag"
            d={toD(pts)}
            fill="none"
            stroke={tone}
            strokeWidth={2}
            strokeLinecap="round"
            style={style}
          />
        );
      })}
    </g>
  );
}

/** Палички комбо (F11): |||| і п'ята навскіс; остання паличка проводиться. */
export function PenTally({
  x,
  y,
  count,
  seed,
  height = 24,
}: {
  x: number;
  y: number;
  count: number;
  seed: number;
  height?: number;
}) {
  return (
    <g aria-hidden="true">
      {Array.from({ length: count }, (_, n) => {
        const grp = Math.floor(n / 5);
        const k = n % 5;
        const x0 = x + grp * 44;
        const pts =
          k < 4
            ? inkPoints({ x: x0 + k * 8, y }, { x: x0 + k * 8 + 1, y: y + height }, seed + n, {
                lateral: 0.8,
              })
            : inkPoints({ x: x0 - 4, y: y + height - 4 }, { x: x0 + 30, y: y + 2 }, seed + n, {
                lateral: 0.8,
              });
        return n === count - 1 ? (
          <Drawn key={n} d={toD(pts)} stroke={color.ink} width={2.2} dur={160} />
        ) : (
          <path
            key={n}
            d={toD(pts)}
            fill="none"
            stroke={color.ink}
            strokeWidth={2.2}
            strokeLinecap="round"
            opacity={0.85}
          />
        );
      })}
    </g>
  );
}

/**
 * Шашка динаміту (бомба Catch, власник 19.11 10:53): червона паличка з торцями, тон маркером, штрихування,
 * бандажі, кручений ґніт і іскра. (cx, cy) — центр, size — довжина палички.
 */
export function Dynamite({
  cx,
  cy,
  size = 44,
  seed,
}: {
  cx: number;
  cy: number;
  size?: number;
  seed: number;
}) {
  const len = size;
  const h = size * 0.34;
  const x0 = cx - len / 2;
  const x1 = cx + len / 2;
  const y0 = cy - h / 2;
  const y1 = cy + h / 2;
  const line = (a: Point, b: Point, s: number, w = 2) => (
    <path
      d={toD(inkPoints(a, b, seed + s, { precise: true }))}
      fill="none"
      stroke={color.error}
      strokeWidth={w}
      strokeLinecap="round"
    />
  );
  const cap = (x: number, from: number, s: number) => {
    const pts: Point[] = [];
    for (let i = 0; i <= 12; i++) {
      const a = from + (i / 12) * Math.PI;
      pts.push({ x: x + Math.cos(a) * h * 0.22, y: cy + Math.sin(a) * (h / 2) });
    }
    return <path d={toD(pts)} fill="none" stroke={color.error} strokeWidth={1.8} key={s} />;
  };
  const fuse: Point[] = [];
  for (let i = 0; i <= 18; i++) {
    const t = i / 18;
    fuse.push({
      x: x1 + 2 + t * len * 0.3 + Math.sin(t * 10) * 2.5,
      y: cy - t * h * 0.9 + Math.cos(t * 10) * 2,
    });
  }
  const sx = fuse[fuse.length - 1].x;
  const sy = fuse[fuse.length - 1].y;
  return (
    <g aria-hidden="true" transform={`rotate(-18 ${cx} ${cy})`}>
      <PenMarker
        x={x0 - 2}
        y={y0}
        width={len + 4}
        height={h}
        seed={seed + 50}
        kind="red"
        rowHeight={h}
        swipe={false}
      />
      {line({ x: x0, y: y0 }, { x: x1, y: y0 }, 1)}
      {line({ x: x1, y: y1 }, { x: x0, y: y1 }, 2)}
      {cap(x1, -Math.PI / 2, 3)}
      {cap(x0, Math.PI / 2, 4)}
      {Array.from({ length: Math.round(len / 7) }, (_, k) => (
        <g key={k}>
          {line(
            { x: x0 + 6 + k * 7, y: y1 },
            { x: x0 + 12 + k * 7, y: y1 - h * 0.35 },
            10 + k,
            0.9,
          )}
        </g>
      ))}
      {line({ x: x0 + len * 0.22, y: y0 - 1 }, { x: x0 + len * 0.22, y: y1 + 1 }, 30, 1.4)}
      {line({ x: x0 + len * 0.78, y: y0 - 1 }, { x: x0 + len * 0.78, y: y1 + 1 }, 31, 1.4)}
      <path d={toD(fuse)} fill="none" stroke={color.ink} strokeWidth={1.5} strokeLinecap="round" />
      <g className="fx-spark">
        {Array.from({ length: 6 }, (_, k) => {
          const a = (k / 6) * Math.PI * 2 + 0.3;
          return (
            <path
              key={k}
              d={`M${r1(sx + Math.cos(a) * 2.5)} ${r1(sy + Math.sin(a) * 2.5)}L${r1(sx + Math.cos(a) * 7)} ${r1(sy + Math.sin(a) * 7)}`}
              stroke={color.error}
              strokeWidth={1.4}
              strokeLinecap="round"
            />
          );
        })}
      </g>
    </g>
  );
}

/** Здригання поля на помилку (F3): ref на <g>/<div>; кожна зміна `trigger` трусить його 220 мс. */
export function useFxShake<T extends Element>(trigger: number) {
  const ref = useRef<T>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const el = ref.current as (T & { animate?: Element['animate'] }) | null;
    if (!el || !trigger || reducedMotion() || typeof el.animate !== 'function') return;
    el.animate(
      [
        { transform: 'translateX(0)' },
        { transform: 'translateX(-4px)' },
        { transform: 'translateX(4px)' },
        { transform: 'translateX(-2px)' },
        { transform: 'translateX(0)' },
      ],
      { duration: 220 },
    );
  }, [trigger]);
  return ref;
}

/** «Підстрибування» елемента при влучанні (рівномірний масштаб ≤ 1,07 — текст не деформується). */
export function FxPop({ cx, cy, children }: { cx: number; cy: number; children: ReactNode }) {
  return (
    <g className="fx-pop" style={{ transformOrigin: `${cx}px ${cy}px` }}>
      {children}
    </g>
  );
}
