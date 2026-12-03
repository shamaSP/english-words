/**
 * PenFrame — спільна «рукописна» рамка для атомів (§8: одна система, фічі не малюють лінії самі).
 * Нативний елемент лишається нативним (§5A.1); його CSS-рамку прибрано, а видиму межу малює SVG-накладка
 * за фактичним розміром елемента (ResizeObserver). Накладка не перехоплює подій.
 */
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { type Tint, tint as tintColors } from '../tokens.ts';
import { type MarkerKind, PenMarker } from './fx.tsx';

function markerFor(fill: string): MarkerKind | null {
  const hit = (Object.keys(tintColors) as Tint[]).find(
    (t) => tintColors[t].toLowerCase() === fill.toLowerCase(),
  );
  return hit ?? null;
}
import { SketchChrome } from './chrome.tsx';
import { PenFocusRing, PenHatch, PenRect, PenRoundRect } from './pen.tsx';

export interface Size {
  readonly width: number;
  readonly height: number;
}

export function useElementSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      // Округлення: стабільна геометрія, без перерахунку від субпіксельних змін.
      setSize((s) => {
        const next = { width: Math.round(r.width), height: Math.round(r.height) };
        return s.width === next.width && s.height === next.height ? s : next;
      });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

export interface FrameProps {
  readonly size: Size;
  readonly seed: number;
  readonly color?: string;
  readonly weight?: number;
  /** Штрихування всередині (вибраний стан, §9). */
  readonly hatch?: boolean;
  /** Рукописне кільце фокусу (A14); видимість керує CSS через :focus-visible. */
  readonly focusRing?: boolean;
  /** DS v1.4 §2.3: радіус кута (LU). Без нього — прямокутник із чотирьох штрихів (§8.4). */
  readonly radius?: number;
  /** Суцільна заливка під контуром: папір або тінт (DS v1.4 §2.2). Потребує `radius`. */
  readonly fill?: string;
  /** Подвійний контур тонованої картки/кнопки як на PNG (замість одного штриха). Потребує `radius`. */
  readonly chrome?: Tint;
  readonly children?: ReactNode;
}

/** SVG-накладка поверх батьківського елемента з `position: relative`. */
export function PenFrame({
  size,
  seed,
  color,
  weight,
  hatch,
  focusRing,
  radius,
  fill,
  chrome,
  children,
}: FrameProps) {
  if (!size.width || !size.height) return null;
  const pad = 6; // місце для перехлесту штрихів і кільця фокусу
  const w = size.width;
  const h = size.height;
  return (
    <svg
      aria-hidden="true"
      className="ew-frame"
      width={w + pad * 2}
      height={h + pad * 2}
      viewBox={`${-pad} ${-pad} ${w + pad * 2} ${h + pad * 2}`}
      style={{
        position: 'absolute',
        left: -pad,
        top: -pad,
        pointerEvents: 'none',
        overflow: 'visible',
      }}
    >
      {chrome && radius ? (
        <SketchChrome width={w} height={h} radius={radius} tint={chrome} seed={seed} />
      ) : null}
      {/* DS-08: під текстом немає білих плашок; тінт — мазками маркера, не суцільною заливкою. */}
      {!chrome && radius && fill && markerFor(fill) ? (
        <PenMarker
          x={1}
          y={1}
          width={w - 2}
          height={h - 2}
          seed={seed + 5}
          kind={markerFor(fill)!}
        />
      ) : null}
      {hatch && (
        <PenHatch
          shape={{ kind: 'rect', x: 1, y: 1, width: w - 2, height: h - 2 }}
          seed={seed + 40}
          color={color}
          opacity={0.22}
        />
      )}
      {!chrome && (
        <g className="ew-frame-ink">
          {radius ? (
            <PenRoundRect
              x={0.5}
              y={0.5}
              width={w - 1}
              height={h - 1}
              radius={radius}
              seed={seed}
              color={color}
              weight={weight}
            />
          ) : (
            <PenRect
              x={0.5}
              y={0.5}
              width={w - 1}
              height={h - 1}
              seed={seed}
              color={color}
              weight={weight}
            />
          )}
        </g>
      )}
      {focusRing && (
        <g className="ew-focus-ring">
          <PenFocusRing x={0} y={0} width={w} height={h} seed={seed + 90} />
        </g>
      )}
      {children}
    </svg>
  );
}
