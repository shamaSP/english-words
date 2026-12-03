/**
 * A02 UI icons — одна рукописна родина (§11 A02, §9A): ті самі Pen-штрихи, без сторонніх бібліотек іконок.
 * Це службові гліфи інтерфейсу (статус, стрілки, дії оболонки), а не піктограми слів чи ілюстрації:
 * ті приходять лише із затверджених ассетів (§9A). Геометрія 16 LU, масштаб — через viewBox.
 */
import { arcPoints, type Point } from '../pen.ts';
import { PenCircle, PenCurve, PenLine, PenPath } from './pen.tsx';
import { color } from '../tokens.ts';

export type IconName =
  | 'check'
  | 'cross'
  | 'warning'
  | 'arrow-left'
  | 'arrow-right'
  | 'back'
  | 'forward'
  | 'user'
  | 'settings'
  | 'help'
  | 'play'
  | 'repeat'
  | 'lock'
  | 'speaker';

/** Гліф 16 LU: рука дрібніша, ніж на контурах карток — інакше форма не читається. */
const GLYPH = { lateral: 0.5, bend: 0.4, segment: 4 } as const;
const rad = (deg: number) => (deg * Math.PI) / 180;
const p = (x: number, y: number): Point => ({ x, y });

export function Icon({
  name,
  size = 16,
  tone = color.ink,
  seed = 1,
  label,
}: {
  name: IconName;
  size?: number;
  tone?: string;
  seed?: number;
  /** Якщо задано — іконка інформативна (role=img); інакше декоративна. */
  label?: string;
}) {
  const w = 1.8;
  const line = (x1: number, y1: number, x2: number, y2: number, k: number) => (
    <PenLine x1={x1} y1={y1} x2={x2} y2={y2} seed={seed + k} color={tone} weight={w} ink={GLYPH} />
  );
  const path = (points: Point[], k = 0, closed = false) => (
    <PenPath points={points} closed={closed} seed={seed + k} color={tone} weight={w} ink={GLYPH} />
  );
  const curve = (points: Point[], k = 0, closed = false) => (
    <PenCurve
      points={points}
      closed={closed}
      seed={seed + k}
      color={tone}
      weight={1.5}
      wobble={0.35}
    />
  );
  const body = {
    check: path([p(2.5, 8.5), p(6.5, 12.5), p(13.5, 3.5)]),
    cross: (
      <>
        {line(3, 3, 13, 13, 0)}
        {line(13, 3, 3, 13, 7)}
      </>
    ),
    warning: (
      <>
        <PenCircle cx={8} cy={8} r={6.6} seed={seed} color={tone} weight={1.3} wobble={0.5} />
        {line(8, 4.2, 8, 9.2, 3)}
        <PenLine x1={8} y1={11.2} x2={8.1} y2={11.9} seed={seed + 5} color={tone} weight={2} />
      </>
    ),
    'arrow-left': path([p(9, 3), p(4, 8), p(9, 13)]),
    'arrow-right': path([p(7, 3), p(12, 8), p(7, 13)]),
    back: (
      <>
        {line(2.5, 8, 14, 8, 0)}
        {path([p(7, 3.5), p(2.5, 8), p(7, 12.5)], 5)}
      </>
    ),
    forward: (
      <>
        {line(2, 8, 13.5, 8, 0)}
        {path([p(9, 3.5), p(13.5, 8), p(9, 12.5)], 5)}
      </>
    ),
    user: (
      <>
        <PenCircle cx={8} cy={5.4} r={2.9} seed={seed} color={tone} weight={1.5} wobble={0.4} />
        {curve(arcPoints(8, 14.6, 5.6, rad(200), rad(340), 8), 9)}
      </>
    ),
    settings: (
      <>
        <PenCircle cx={8} cy={8} r={2} seed={seed} color={tone} weight={1.4} wobble={0.3} />
        <PenCircle cx={8} cy={8} r={5} seed={seed + 3} color={tone} weight={1.4} wobble={0.4} />
        {[0, 60, 120, 180, 240, 300].map((d, i) => (
          <PenLine
            key={d}
            x1={8 + Math.cos(rad(d)) * 5.2}
            y1={8 + Math.sin(rad(d)) * 5.2}
            x2={8 + Math.cos(rad(d)) * 7.2}
            y2={8 + Math.sin(rad(d)) * 7.2}
            seed={seed + 11 + i}
            color={tone}
            weight={2}
            ink={GLYPH}
          />
        ))}
      </>
    ),
    help: (
      <>
        {curve([...arcPoints(8, 5.6, 3, rad(190), rad(400), 8), p(8, 9.4), p(8, 10.6)], 0)}
        <PenLine x1={8} y1={13.2} x2={8.1} y2={13.9} seed={seed + 5} color={tone} weight={2.1} />
      </>
    ),
    play: path([p(4.5, 2.8), p(13, 8), p(4.5, 13.2)], 0, true),
    repeat: (
      <>
        {curve(arcPoints(8, 8, 5.4, rad(-50), rad(250), 12), 0)}
        {path([p(11.2, 0.9), p(11.6, 4.2), p(8.3, 4.4)], 7)}
      </>
    ),
    lock: (
      <>
        {path([p(3.2, 7.4), p(12.8, 7.4), p(12.8, 14), p(3.2, 14)], 0, true)}
        {curve([p(5.2, 7.4), ...arcPoints(8, 5, 2.8, rad(180), rad(360), 6), p(10.8, 7.4)], 9)}
      </>
    ),
    speaker: (
      <>
        {path([p(2, 6), p(5, 6), p(8.6, 2.8), p(8.6, 13.2), p(5, 10), p(2, 10)], 0, true)}
        {curve(arcPoints(9, 8, 2.6, rad(-50), rad(50), 5), 9)}
        {curve(arcPoints(9, 8, 5.2, rad(-45), rad(45), 6), 13)}
      </>
    ),
  }[name];
  return (
    <svg
      width={size}
      height={size}
      viewBox="-1 -1 18 18"
      style={{ overflow: 'visible', flex: 'none' }}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      {body}
    </svg>
  );
}
