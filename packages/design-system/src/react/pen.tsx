/**
 * Pen-примітиви як SVG-елементи (Design System v1.3 §8.6). Рендерять лише геометрію з `../pen.ts`;
 * жодна фіча не малює «рукописні» лінії сама (§8). Елементи — всередині батьківського <svg>.
 * Декоративні: `aria-hidden` — семантику несуть нативні контроли й текст (§5A.1).
 */
import { type CSSProperties, useEffect, useId, useMemo, useState } from 'react';
import {
  breathePoints,
  CIRCLE_PASSES,
  circleStroke,
  HAND,
  hash,
  inkChunks,
  polylineLength,
  type PenRole,
  curveStroke,
  hatchStrokes,
  type InkOptions,
  lineStroke,
  PEN_PASSES,
  type PenPass,
  type Point,
  rectStrokes,
  roundRectFillPath,
  roundRectStrokes,
  type Stroke,
  toPathData,
} from '../pen.ts';
import { color as palette } from '../tokens.ts';

export interface PenStyle {
  readonly seed: number;
  /** Товщина основного проходу, LU. */
  readonly weight?: number;
  readonly color?: string;
  readonly opacity?: number;
  /** DS-08: роль для появи й «дихання»; без ролі — за розміром. */
  readonly role?: PenRole;
  /** DS-08: точна фігура (платформа, колесо, бігун) — спокійна рука, без гачків; роль `precise`. */
  readonly precise?: boolean;
}

/**
 * Поява й «дихання» — лише там, де середовище вміє повідомити про reduced motion і воно вимкнене.
 * З reduced motion (і в середовищах без matchMedia) — статичний штрих без варіантів: менше DOM.
 */
function penMotionEnabled(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function roleFor(total: number): PenRole {
  if (total > 1100) return 'frame';
  if (total > 260) return 'plaque';
  return 'hud';
}

const PATTERNS = 3;
/** DS-08 F1 v2: тривалість вимальовування рамки/картки (усі сторони одночасно), мс. */
const SKETCH_MS = 280;
/** Через скільки мс після монтування вмикається «дихання». */
const BOIL_AFTER = 320;

interface Geo {
  readonly variants: ReturnType<typeof inkChunks>[][];
  readonly retrace: ReturnType<typeof inkChunks>[];
  /** Лише для рамок і карток (`sketch`): частка [початок, тривалість] кожної частини штриха в межах SKETCH_MS. */
  readonly timeline: [number, number][][] | null;
  readonly retraceTimeline: [number, number][][] | null;
  readonly holds: number[];
  readonly pattern: number;
}

function buildGeo(
  strokes: readonly Stroke[],
  weight: number,
  role: PenRole,
  retrace: boolean,
  live: boolean,
  lite = false,
): Geo {
  const r = HAND.roles[role];
  const seed0 = strokes.length
    ? Math.round(Math.abs(strokes[0].points[0].x * 13.7 + strokes[0].points[0].y * 7.1)) % 100000
    : 1;
  if (lite) {
    // Легкий режим (штрихування, тонкі й короткі лінії): один статичний шлях на весь набір —
    // без повторного штриха, натиску й «дихання». Сотні ліній штрихування = 1 елемент DOM.
    const parts = strokes
      .map((s, si) => inkChunks(s.points, seed0 + si * 97, weight, false, false)[0])
      .filter(Boolean);
    const one = parts.length
      ? [
          [
            {
              d: parts.map((c) => c.d).join(''),
              width: parts[0].width,
              length: parts.reduce((a, c) => a + c.length, 0),
            },
          ],
        ]
      : [];
    return {
      variants: [one],
      retrace: [],
      timeline: null,
      retraceTimeline: null,
      holds: [0, 0, 0],
      pattern: 0,
    };
  }
  // Без руху варіанти «дихання» не потрібні — не рахуємо їх.
  const variantCount = live && r.boil > 0 ? 3 : 1;
  const seedOf = (si: number) => seed0 + si * 97;
  // «Дихає» лише основна лінія; повторний штрих статичний (L6) — утричі менше елементів.
  const variants: Geo['variants'] = [];
  for (let v = 0; v < variantCount; v++)
    variants.push(
      strokes.map((s, si) =>
        inkChunks(
          v ? breathePoints(s.points, seedOf(si) + v * 131, r.boil) : s.points,
          seedOf(si),
          weight,
          false,
          // Натиск (3 частини) — разом із рухом; статичний штрих — одна частина (легший DOM).
          retrace && live,
        ),
      ),
    );
  const retraceChunks: Geo['retrace'] = retrace
    ? strokes.map((s, si) =>
        inkChunks(
          breathePoints(s.points, seedOf(si) + 5000, Math.min(1.1, HAND.level * 0.45)),
          seedOf(si) + 3,
          weight * 0.55,
          hash(seedOf(si) + 17) < 0.5,
          false,
        ),
      )
    : [];
  // DS-08 F1 v2: рамка й картка вимальовуються всіма сторонами одночасно (не по колу); інші елементи — проявляються.
  const R = (k: number) => hash(seed0 + k * 3.3);
  const sketch = live && (role === 'frame' || role === 'card');
  const frac = (rows: ReturnType<typeof inkChunks>[]) =>
    rows.map((chunks) => {
      const len = chunks.reduce((x, c) => x + c.length, 0) || 1;
      let acc = 0;
      return chunks.map((c): [number, number] => {
        const f: [number, number] = [acc / len, c.length / len];
        acc += c.length;
        return f;
      });
    });
  const timeline = sketch ? frac(variants[0]) : null;
  const retraceTimeline = sketch ? frac(retraceChunks) : null;
  const holds = [0, 1, 2].map((k) => r.hold[0] + R(100 + k) * (r.hold[1] - r.hold[0]));
  return {
    variants,
    retrace: retraceChunks,
    timeline,
    retraceTimeline,
    holds,
    pattern: Math.floor(R(200) * PATTERNS) % PATTERNS,
  };
}

/** Кеш геометрії: однакові штрихи (повторне монтування, перегортання карток) не рахуються вдруге. */
const GEO_CACHE = new Map<string, Geo>();
function cachedGeo(key: string, make: () => Geo): Geo {
  const hit = GEO_CACHE.get(key);
  if (hit) return hit;
  const g = make();
  if (GEO_CACHE.size > 3000) GEO_CACHE.delete(GEO_CACHE.keys().next().value as string);
  GEO_CACHE.set(key, g);
  return g;
}

function Strokes({
  strokes,
  passes,
  weight = 1.4,
  color = palette.ink,
  opacity = 1,
  role,
  precise,
}: {
  strokes: readonly Stroke[];
  passes: readonly PenPass[];
  weight?: number;
  color?: string;
  opacity?: number;
  role?: PenRole;
  precise?: boolean;
  seed?: number;
}) {
  let sig = '';
  for (const s of strokes) {
    const a = s.points[0];
    const b = s.points[s.points.length - 1];
    const m = s.points[s.points.length >> 1];
    sig += `${a.x},${a.y},${m.x},${m.y},${b.x},${b.y},${s.points.length};`;
  }
  const retrace = passes.length > 1;
  const preRole =
    role ??
    (precise ? 'precise' : undefined) ??
    roleFor(strokes.reduce((a, s) => a + polylineLength(s.points), 0));
  const [live] = useState(penMotionEnabled);
  // DS-08 продуктивність: штрихування й тонкі лінії (≤ 1,2 LU) — легкий статичний шлях.
  const lite = role === 'bar' || weight <= 1.2;
  const geo = useMemo(
    () =>
      cachedGeo(`${sig}|${weight}|${preRole}|${retrace}|${live}|${lite}`, () =>
        buildGeo(strokes, weight, preRole, retrace && !lite, live, lite),
      ),
    [sig, weight, preRole, retrace, live, lite],
  );
  // «Дихання» вмикається через BOIL_AFTER мс: v1/v2 монтуються пізніше — перший рендер легший.
  const [boil, setBoil] = useState(false);
  const multi = live && geo.variants.length > 1;
  useEffect(() => {
    if (!multi) return;
    const id = setTimeout(() => setBoil(true), BOIL_AFTER);
    return () => clearTimeout(id);
  }, [multi]);
  const mainOp = Math.min(1, opacity * passes[0].opacity * 1.1);
  const reOp = Math.min(1, opacity * 0.3);
  const cycle = geo.holds[0] + geo.holds[1] + geo.holds[2];
  // Анти-блимання: усі три варіанти отримують анімацію в одному коміті (boil) з однаковою затримкою 0 —
  // старт в одному кадрі, тож немає миті, коли жоден варіант не видно. До того v0 просто видимий.
  const boilVars = { '--pen-cycle': `${Math.round(cycle)}ms` } as CSSProperties;
  const sketchStyle = (f: [number, number] | undefined, lag: number): CSSProperties | undefined =>
    f
      ? {
          animationDelay: `${Math.round(lag + f[0] * SKETCH_MS)}ms`,
          animationDuration: `${Math.max(16, Math.round(f[1] * SKETCH_MS))}ms`,
        }
      : undefined;
  const sketching = geo.timeline !== null;
  return useMemo(
    () => (
      <g
        aria-hidden="true"
        fill="none"
        stroke={color}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={
          live && !sketching && !lite && preRole === 'plaque' ? 'pen-ink pen-in' : 'pen-ink'
        }
      >
        {geo.retrace.map((chunks, si) =>
          chunks.map((c, ci) => (
            <path
              key={`r${si}-${ci}`}
              d={c.d}
              strokeWidth={c.width}
              strokeOpacity={reOp}
              pathLength={sketching ? 1 : undefined}
              className={sketching ? 'pen-draw' : undefined}
              style={sketchStyle(geo.retraceTimeline?.[si]?.[ci], 40)}
            />
          )),
        )}
        {(boil ? geo.variants : geo.variants.slice(0, 1)).map((v, vi) => (
          <g
            key={vi}
            className={multi && boil ? `pen-v pen-v${vi} pen-p${geo.pattern}` : undefined}
            style={multi && boil ? boilVars : undefined}
          >
            {v.map((chunks, si) =>
              chunks.map((c, ci) => (
                <path
                  key={`m${si}-${ci}`}
                  d={c.d}
                  strokeWidth={c.width}
                  strokeOpacity={mainOp}
                  pathLength={sketching ? 1 : undefined}
                  className={sketching ? 'pen-draw' : undefined}
                  style={sketchStyle(geo.timeline?.[si]?.[ci], 0)}
                />
              )),
            )}
          </g>
        ))}
      </g>
    ),
    [geo, boil, live, color, mainOp, reOp],
  );
}

export function PenLine({
  x1,
  y1,
  x2,
  y2,
  ink,
  ...style
}: PenStyle & { x1: number; y1: number; x2: number; y2: number; ink?: InkOptions }) {
  const o = style.precise ? { ...ink, precise: true } : ink;
  return (
    <Strokes
      strokes={[lineStroke({ x: x1, y: y1 }, { x: x2, y: y2 }, style.seed, o)]}
      passes={PEN_PASSES}
      {...style}
    />
  );
}

export function PenPath({
  points,
  closed,
  ink,
  ...style
}: PenStyle & { points: readonly Point[]; closed?: boolean; ink?: InkOptions }) {
  // Кожен сегмент — окремий людський штрих (як у прямокутнику §8.4).
  const pts = closed ? [...points, points[0]] : points;
  const o = style.precise ? { ...ink, precise: true } : ink;
  const strokes = pts.slice(1).map((p, i) => lineStroke(pts[i], p, style.seed + i * 13, o));
  return <Strokes strokes={strokes} passes={PEN_PASSES} {...style} />;
}

export function PenRect({
  x,
  y,
  width,
  height,
  ...style
}: PenStyle & { x: number; y: number; width: number; height: number }) {
  return (
    <Strokes
      strokes={rectStrokes(
        x,
        y,
        width,
        height,
        style.seed,
        style.precise ? { precise: true } : undefined,
      )}
      passes={PEN_PASSES}
      {...style}
    />
  );
}

/** Контейнери (картки, кнопки) — та сама рука, що й плашка-еталон «cat» (DS-08, 19.11 10:46). */
const CONTAINER_INK: InkOptions = {};

/** DS v1.4 §2.3: скруглений прямокутник; `fill` — суцільна заливка (тінт або папір) під контуром. */
export function PenRoundRect({
  x,
  y,
  width,
  height,
  radius,
  fill,
  occlude,
  ...style
}: PenStyle & {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
  fill?: string;
  /** Непрозорий папір для фігур, що мають закривати інші (стос карток). Під текстом білих плашок немає. */
  occlude?: boolean;
}) {
  return (
    <>
      {/* DS-08: білих плашок під текстом немає — папір не заливається, лише тінт. */}
      {fill && (occlude || fill.toUpperCase() !== '#FFFFFF') && (
        <path aria-hidden="true" d={roundRectFillPath(x, y, width, height, radius)} fill={fill} />
      )}
      <Strokes
        strokes={roundRectStrokes(x, y, width, height, radius, style.seed, CONTAINER_INK)}
        passes={PEN_PASSES}
        role="card"
        {...style}
      />
    </>
  );
}

/** Плавна крива через точки (дуги іконок, листя). `fill` заливає ту саму рукописну форму. */
export function PenCurve({
  points,
  closed,
  wobble,
  fill,
  ...style
}: PenStyle & { points: readonly Point[]; closed?: boolean; wobble?: number; fill?: string }) {
  const stroke = curveStroke(points, style.seed, wobble, closed);
  return (
    <>
      {fill && <path aria-hidden="true" d={toPathData({ ...stroke, closed: true })} fill={fill} />}
      <Strokes strokes={[stroke]} passes={CIRCLE_PASSES} weight={style.weight ?? 1.3} {...style} />
    </>
  );
}

export function PenCircle({
  cx,
  cy,
  r,
  fill,
  wobble,
  ...style
}: PenStyle & { cx: number; cy: number; r: number; fill?: string; wobble?: number }) {
  const stroke = circleStroke(cx, cy, r, style.seed, wobble);
  return (
    <>
      {/* заливка тієї ж нерівної форми — без «ідеального» кола */}
      {fill && <path aria-hidden="true" d={toPathData({ ...stroke, closed: true })} fill={fill} />}
      <Strokes strokes={[stroke]} passes={CIRCLE_PASSES} weight={style.weight ?? 1.15} {...style} />
    </>
  );
}

/** §9: штрихування всередині прямокутника або кола (обрізається clipPath). */
export function PenHatch({
  shape,
  spacing = 6,
  angle = 45,
  seed,
  weight = 1.1,
  color = palette.ink,
  opacity = 0.28,
  role,
}: PenStyle & {
  shape:
    | { kind: 'rect'; x: number; y: number; width: number; height: number }
    | { kind: 'circle'; cx: number; cy: number; r: number };
  spacing?: number;
  angle?: number;
}) {
  const clip = useId();
  const b =
    shape.kind === 'rect'
      ? { x: shape.x, y: shape.y, width: shape.width, height: shape.height }
      : { x: shape.cx - shape.r, y: shape.cy - shape.r, width: shape.r * 2, height: shape.r * 2 };
  return (
    <g aria-hidden="true">
      <clipPath id={clip}>
        {shape.kind === 'rect' ? (
          <rect x={shape.x} y={shape.y} width={shape.width} height={shape.height} />
        ) : (
          <circle cx={shape.cx} cy={shape.cy} r={shape.r - 1} />
        )}
      </clipPath>
      <g clipPath={`url(#${clip})`}>
        {/* Штрихування — один прохід (щільність задає opacity), як у кульці гравця еталона. */}
        <Strokes
          strokes={hatchStrokes(b, seed, angle, spacing)}
          passes={[PEN_PASSES[0]]}
          weight={weight}
          color={color}
          opacity={opacity / PEN_PASSES[0].opacity}
          role={role ?? 'bar'}
        />
      </g>
    </g>
  );
}

/** Закреслення помилкового варіанта (еталон: червоний штрих поверх тексту). */
export function PenStrike({
  x,
  y,
  width,
  seed,
  color = palette.error,
}: {
  x: number;
  y: number;
  width: number;
  seed: number;
  color?: string;
}) {
  return (
    <Strokes
      strokes={[lineStroke({ x: x - 2, y: y + 1 }, { x: x + width + 3, y: y - 1 }, seed)]}
      passes={PEN_PASSES}
      weight={1.8}
      color={color}
      opacity={0.98 / 0.72}
      role="still"
    />
  );
}

/** Роздільник: ледь помітна лінія (opacity 0.08–0.12, §7.4). */
export function PenDivider({
  x1,
  x2,
  y,
  seed,
}: {
  x1: number;
  x2: number;
  y: number;
  seed: number;
}) {
  return (
    <Strokes
      strokes={[lineStroke({ x: x1, y }, { x: x2, y }, seed)]}
      passes={PEN_PASSES}
      weight={0.65}
      opacity={0.1 / 0.72}
    />
  );
}

/** Фокус (A14): рукописна рамка навколо елемента з відступом 3 LU. */
export function PenFocusRing({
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
  return (
    <PenRect
      x={x - 3}
      y={y - 3}
      width={width + 6}
      height={height + 6}
      seed={seed}
      weight={1.6}
      role="still"
    />
  );
}

/** Доріжка прогресу: контур + штрихована заповнена частина (§9 «occasional progress fill»). */
export function PenProgressTrack({
  x,
  y,
  width,
  height = 8,
  value,
  seed,
}: {
  x: number;
  y: number;
  width: number;
  height?: number;
  value: number;
  seed: number;
}) {
  const v = Math.max(0, Math.min(1, value));
  return (
    <g aria-hidden="true">
      {v > 0 && (
        <PenHatch
          shape={{ kind: 'rect', x, y, width: width * v, height }}
          seed={seed + 50}
          spacing={5}
          opacity={0.32}
        />
      )}
      <PenRect x={x} y={y} width={width} height={height} seed={seed} weight={1.2} />
    </g>
  );
}
