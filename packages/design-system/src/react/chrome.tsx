/**
 * Обведення тонованих карток і кнопок як на затверджених PNG (DS v1.4, D-16; виміри — `chrome` у tokens.ts):
 * темна зовнішня лінія кульковою ручкою (два проходи), тонка кольорова внутрішня лінія і кілька штрихів у куті.
 * Рука тут рівна (тремтіння ≈ ±0.3 LU): на PNG контури карток впевнені, а не «хвилясті».
 */
import { rectStrokes, toPathData } from '../pen.ts';
import { chrome as palette, type Tint } from '../tokens.ts';
import { type MarkerKind, PenMarker } from './fx.tsx';
import { PenRect } from './pen.tsx';

const MARKER_OF: Record<Tint, MarkerKind> = {
  green: 'green',
  yellow: 'yellow',
  blue: 'blue',
  mint: 'mint',
};

const INSET = 4;

export function SketchChrome({
  width: w,
  height: h,
  tint,
  seed,
  fill = true,
}: {
  width: number;
  height: number;
  radius: number;
  tint: Tint;
  seed: number;
  fill?: boolean;
}) {
  const c = palette[tint];
  // DS-08 (власник 19.11 10:46, 10:53): тон — мазки маркера-виділювача, контур — та сама рука, що й
  // плашка-еталон «cat» (перехльост на кутах, повторний штрих), внутрішня кольорова лінія — спокійна.
  const dashed = c.dashed
    ? rectStrokes(1, 1, w - 2, h - 2, seed, { precise: true })
        .map((s) => toPathData(s))
        .join(' ')
    : null;
  const k = 8;
  const hatch = Array.from({ length: 5 }, (_, i) => {
    const x = w - k - 26 + i * 6;
    return `M${x} ${h - k + 1}L${x + 9} ${h - k - 8}`;
  }).join(' ');
  return (
    <g className="ew-chrome">
      {fill && (
        <PenMarker
          x={1}
          y={1}
          width={w - 2}
          height={h - 2}
          seed={seed + 5}
          kind={MARKER_OF[tint]}
        />
      )}
      <PenRect
        x={1 + INSET}
        y={1 + INSET}
        width={w - 2 - 2 * INSET}
        height={h - 2 - 2 * INSET}
        seed={seed + 13}
        color={c.inner}
        weight={1.2}
        precise
      />
      <path
        d={hatch}
        stroke={c.outer}
        strokeWidth={0.9}
        strokeLinecap="round"
        opacity={0.6}
        fill="none"
      />
      <g className="ew-frame-ink">
        <PenRect
          x={1}
          y={1}
          width={w - 2}
          height={h - 2}
          seed={seed}
          color={c.outer}
          weight={2.3}
          role="card"
        />
        {dashed && (
          <path
            d={dashed}
            stroke={c.inner}
            strokeWidth={2.6}
            strokeDasharray="5 4"
            strokeLinecap="butt"
            fill="none"
          />
        )}
      </g>
    </g>
  );
}
