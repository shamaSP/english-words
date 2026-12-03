/**
 * Колода карток LEARN (02_LEARN, D-16), намальована ручкою з коду за колодою затвердженого PNG: віяло з чотирьох задніх
 * карток (по дві з кожного боку, штрихування лише вздовж країв), лицьова — біла з тонкою внутрішньою лінією,
 * легким штрихуванням уздовж країв,
 * під колодою — легка тінь-штрихування на папері. Штрихи — спільний Pen-рендерер (DS v1.3 §8), без растру.
 * Розмір — як у вирізаної колоди (778 × 896), тож поле слова (`learnStackArt.field`) лягає туди ж.
 * Лицьова картка має `key` слова: при зміні слова вона «підкладається» наново (motion.deal), задні — нерухомі.
 */
import {
  color,
  lineStroke,
  PenLine,
  PenPath,
  PenRoundRect,
  roundRectFillPath,
  tint,
  toPathData,
} from '@ew/design-system';
import { useId } from 'react';
import { learnStackArt } from './art';

const W = learnStackArt.width;
const H = learnStackArt.height;
const INK = '#0B2594'; // чорнило штрихів ілюстрацій на PNG (DS v1.4 §7.4)
const R = 30;
/** Колода малюється в координатах PNG (778 px) і стискається до ~300 px: товщини множимо, щоб на екрані лінія була як на макеті. */
const S = W / 300;

// лицьова картка — поле слова з PNG плюс поля картки
const [fx = 11, fy = 4, fw = 76, fh = 89] = learnStackArt.field;
const FRONT = {
  x: ((fx - 1.6) / 100) * W,
  y: ((fy - 2.5) / 100) * H,
  w: ((fw + 3.2) / 100) * W,
  h: ((fh + 5) / 100) * H,
};

function Hatch({
  x,
  y,
  w,
  h,
  step,
  seed,
  opacity,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  step: number;
  seed: number;
  opacity: number;
}) {
  // діагональні штрихи 60°, рівна рука
  const lines: [number, number, number, number][] = [];
  const k = 0.58; // ctg 60°
  for (let t = -h * k; t < w; t += step) lines.push([x + t, y + h, x + t + h * k, y]);
  // DS-08 продуктивність: усе штрихування — один шлях (раніше сотні окремих «живих» ліній гальмували LEARN).
  const ink = { lateral: 0.4 * S, bend: 1.2 * S, segment: 60 * S, precise: true };
  const d = lines
    .map(([x1, y1, x2, y2], i) =>
      toPathData(lineStroke({ x: x1, y: y1 }, { x: x2, y: y2 }, seed + i, ink)),
    )
    .join(' ');
  return (
    <path
      d={d}
      fill="none"
      stroke={INK}
      strokeWidth={0.75 * S}
      strokeLinecap="round"
      opacity={opacity * 0.72}
      aria-hidden="true"
    />
  );
}

/** Штрихування лише в смузі вздовж краю картки (як на PNG): кільце між контуром і вписаним прямокутником. */
function EdgeHatch({
  band,
  step,
  seed,
  opacity,
}: {
  band: number;
  step: number;
  seed: number;
  opacity: number;
}) {
  const clip = useId();
  const { x, y, w, h } = FRONT;
  return (
    <>
      <clipPath id={clip}>
        <path
          clipRule="evenodd"
          d={`${roundRectFillPath(x + 3, y + 3, w - 6, h - 6, R - 3)}${roundRectFillPath(x + band, y + band, w - 2 * band, h - 2 * band, R)}`}
        />
      </clipPath>
      <g clipPath={`url(#${clip})`}>
        <Hatch x={x} y={y} w={w} h={h} step={step} seed={seed} opacity={opacity} />
      </g>
    </>
  );
}

/** Задня картка віяла: та сама картка, повернута навколо низу й трохи зсунута — визирає з-за лицьової. */
function BackCard({
  angle,
  dx,
  dy,
  seed,
}: {
  angle: number;
  dx: number;
  dy: number;
  seed: number;
}) {
  const { x, y, w, h } = FRONT;
  return (
    <g transform={`translate(${dx} ${dy}) rotate(${angle} ${x + w / 2} ${y + h})`}>
      <PenRoundRect
        x={x}
        y={y}
        width={w}
        height={h}
        radius={R}
        fill={color.paper}
        occlude
        seed={seed}
        weight={2 * S}
        color={INK}
      />
      <EdgeHatch band={7 * S} step={2.4 * S} seed={seed + 10} opacity={0.3} />
    </g>
  );
}

/** Задні картки колоди й тінь — нерухомі; лицьову картку малює `LearnCardFace`. */
export function LearnDeck() {
  const { x, y, w, h } = FRONT;
  const shadow = useId();
  return (
    <div className="st-deck" aria-hidden="true">
      <svg className="st-deck__back" viewBox={`0 0 ${W} ${H}`} overflow="visible">
        {/* тінь колоди на папері — заштрихована пляма під нижнім краєм, ширша за колоду (як на PNG) */}
        <clipPath id={shadow}>
          <ellipse cx={x + w / 2} cy={y + h + 6 * S} rx={w * 0.66} ry={14 * S} />
        </clipPath>
        <g clipPath={`url(#${shadow})`}>
          <Hatch
            x={x - w * 0.3}
            y={y + h - 12 * S}
            w={w * 1.6}
            h={30 * S}
            step={2.4 * S}
            seed={701}
            opacity={0.3}
          />
        </g>
        {/* віяло з PNG: по дві картки з кожного боку, нижні краї складаються сходинкою */}
        <BackCard angle={-2.6} dx={-44} dy={16} seed={601} />
        <BackCard angle={2.5} dx={44} dy={16} seed={621} />
        <BackCard angle={-1.2} dx={-22} dy={8} seed={611} />
        <BackCard angle={1.2} dx={23} dy={8} seed={631} />
      </svg>
    </div>
  );
}

/** Рамка лицьової картки (у координатах колоди). Разом із вмістом — одна картка, що прилітає й відлітає. */
export function LearnCardFrame() {
  const { x, y, w, h } = FRONT;
  return (
    <svg className="st-card__frame" viewBox={`0 0 ${W} ${H}`} overflow="visible" aria-hidden="true">
      <PenRoundRect
        x={x}
        y={y}
        width={w}
        height={h}
        radius={R}
        fill={color.paper}
        occlude
        seed={651}
        weight={2.4 * S}
        color={INK}
      />
      <PenRoundRect
        x={x + 12}
        y={y + 12}
        width={w - 24}
        height={h - 24}
        radius={R - 8}
        seed={661}
        weight={0.7 * S}
        color={INK}
        opacity={0.35}
      />
      {/* легке штрихування вздовж країв лицьової картки — як на PNG */}
      <EdgeHatch band={9 * S} step={3 * S} seed={671} opacity={0.2} />
    </svg>
  );
}

/**
 * Шматочок скотчу на стікері, як на 02_LEARN (рішення власника 13.11.2026 22:32 — попри заборону DS v1.4 §5):
 * напівпрозора смужка, трохи повернута, з рукописним контуром і штрихуванням.
 */
export function Tape() {
  const pts = [
    { x: 4, y: 10 },
    { x: 96, y: 3 },
    { x: 98, y: 30 },
    { x: 6, y: 37 },
  ];
  const clip = useId();
  return (
    <svg className="st-tape" viewBox="0 0 100 40" aria-hidden="true" overflow="visible">
      <path d="M4 10L96 3L98 30L6 37Z" fill={tint.note} fillOpacity={0.88} />
      <clipPath id={clip}>
        <path d="M4 10L96 3L98 30L6 37Z" />
      </clipPath>
      <g clipPath={`url(#${clip})`}>
        {Array.from({ length: 16 }, (_, i) => (
          <PenLine
            key={i}
            x1={i * 7 - 10}
            y1={40}
            x2={i * 7 + 10}
            y2={0}
            seed={900 + i}
            weight={0.6}
            color={INK}
            opacity={0.35}
            ink={{ lateral: 0.2, bend: 0.4, segment: 40 }}
          />
        ))}
      </g>
      <PenPath points={pts} closed seed={911} weight={1} color={INK} opacity={0.75} />
    </svg>
  );
}
