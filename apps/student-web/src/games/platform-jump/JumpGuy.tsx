/**
 * Персонаж Platform Jump (власник 19.11.2026: «намалювати прикольного анімованого дядечка, який і стрибає з анімацією,
 * і щось робить, наприклад махає рукою, а не те що є зараз»). Власний персонаж у ручному стилі DS — не копія відомого.
 *
 * Хітбокс гри не змінюється (34 × 40 LU, `PLATFORM_JUMP_V1`): малюнок вписаний у нього, y — стопи (§6.2).
 * Анімація — лише малювання: поза рахується з активного часу гри (пауза зупиняє рух) і стану гравця, логіку гри не
 * зачіпає. Пози: стоїть (дихає, кліпає, раз на 4 с махає рукою), біжить, летить угору, падає, присідає після
 * приземлення, радіє після правильної відповіді. З `prefers-reduced-motion` — без дихання, махання й бігу ногами.
 */
import { PenCircle, PenCurve, PenLine, color, tint } from '@ew/design-system';

export type GuyMode = 'idle' | 'run' | 'rise' | 'fall';

export interface GuyState {
  /** Активний час гри, мс. */
  readonly t: number;
  readonly vx: number;
  readonly vy: number;
  readonly grounded: boolean;
  /** Останнє приземлення (активний час), мс. */
  readonly landAt: number;
  /** Остання правильна відповідь (активний час), мс; −∞ — не було. */
  readonly cheerAt: number;
  /** 1 — дивиться праворуч, −1 — ліворуч. */
  readonly facing: 1 | -1;
  readonly reducedMotion?: boolean;
}

type P = readonly [number, number];

export interface GuyPose {
  readonly mode: GuyMode;
  /** Масштаб тіла від стоп (присідання / витягування). */
  readonly sx: number;
  readonly sy: number;
  /** Зсув тіла (дихання). */
  readonly bob: number;
  readonly leftLeg: readonly [P, P];
  readonly rightLeg: readonly [P, P];
  readonly leftArm: readonly [P, P];
  readonly rightArm: readonly [P, P];
  readonly blink: boolean;
  readonly waving: boolean;
  readonly cheering: boolean;
}

const LAND_MS = 160;
const CHEER_MS = 800;
const WAVE_EVERY_MS = 4000;
const WAVE_MS = 1300;

/** Поза персонажа в локальних координатах (стопи в (0, 0), угору — мінус). Чиста функція. */
export function guyPose(s: GuyState): GuyPose {
  const rm = s.reducedMotion ?? false;
  const mode: GuyMode = !s.grounded
    ? s.vy > 0
      ? 'rise'
      : 'fall'
    : Math.abs(s.vx) > 25
      ? 'run'
      : 'idle';
  const sinceLand = s.t - s.landAt;
  const cheering = s.t - s.cheerAt >= 0 && s.t - s.cheerAt < CHEER_MS;
  const landing = s.grounded && sinceLand >= 0 && sinceLand < LAND_MS;
  // Присідання після приземлення, витягування в польоті вгору.
  const squash = landing ? 1 - 0.18 * Math.sin((Math.PI * sinceLand) / LAND_MS) : 1;
  const sx = mode === 'rise' ? 0.94 : landing ? 2 - squash : 1;
  const sy = mode === 'rise' ? 1.08 : squash;
  const bob = mode === 'idle' && !rm ? Math.sin((s.t / 1600) * 2 * Math.PI) * 0.8 : 0;
  const blink = s.t % 3200 < 120;

  let leftLeg: readonly [P, P] = [
    [-4, -7],
    [-5, 0],
  ];
  let rightLeg: readonly [P, P] = [
    [4, -7],
    [5, 0],
  ];
  let leftArm: readonly [P, P] = [
    [-11, -21],
    [-12, -15],
  ];
  let rightArm: readonly [P, P] = [
    [11, -21],
    [12, -15],
  ];

  if (mode === 'run' && !rm) {
    const ph = (s.t / 330) * 2 * Math.PI;
    const k = Math.sin(ph);
    leftLeg = [
      [-3 + 3 * k, -7],
      [-3 + 7 * k, -Math.max(0, -k) * 3],
    ];
    rightLeg = [
      [3 - 3 * k, -7],
      [3 - 7 * k, -Math.max(0, k) * 3],
    ];
    leftArm = [
      [-10 - 3 * k, -21],
      [-9 - 6 * k, -16],
    ];
    rightArm = [
      [10 + 3 * k, -21],
      [9 + 6 * k, -16],
    ];
  } else if (mode === 'rise') {
    leftLeg = [
      [-6, -10],
      [-3, -5],
    ];
    rightLeg = [
      [6, -10],
      [3, -5],
    ];
    leftArm = [
      [-12, -33],
      [-14, -40],
    ];
    rightArm = [
      [12, -33],
      [14, -40],
    ];
  } else if (mode === 'fall') {
    leftLeg = [
      [-6, -6],
      [-8, -1],
    ];
    rightLeg = [
      [6, -6],
      [8, -1],
    ];
    leftArm = [
      [-13, -27],
      [-17, -30],
    ];
    rightArm = [
      [13, -27],
      [17, -30],
    ];
  }

  // Махання рукою: стоїть — раз на 4 с; радіє — обидві руки вгору.
  const waveT = s.t % WAVE_EVERY_MS;
  const waving = mode === 'idle' && !rm && !cheering && waveT > WAVE_EVERY_MS - WAVE_MS;
  if (waving) {
    const w = Math.sin((waveT / 160) * Math.PI) * 4;
    rightArm = [
      [12, -31],
      [14 + w, -40],
    ];
  }
  if (cheering && s.grounded) {
    const w = rm ? 0 : Math.sin(((s.t - s.cheerAt) / 120) * Math.PI) * 3;
    leftArm = [
      [-11, -33],
      [-13 - w, -41],
    ];
    rightArm = [
      [11, -33],
      [13 + w, -41],
    ];
  }

  return {
    mode,
    sx,
    sy,
    bob,
    leftLeg,
    rightLeg,
    leftArm,
    rightArm,
    blink,
    waving,
    cheering,
  };
}

/** Кінцівка ручкою: плече/стегно → лікоть/коліно → кисть/стопа. */
function Limb({ from, joint, end, seed }: { from: P; joint: P; end: P; seed: number }) {
  return (
    <PenCurve
      points={[
        { x: from[0], y: from[1] },
        { x: joint[0], y: joint[1] },
        { x: end[0], y: end[1] },
      ]}
      wobble={0.2}
      seed={seed}
      weight={2.2}
      color={color.ink}
    />
  );
}

/** Персонаж на сцені: (x, y) — центр стоп у LU сцени. */
export function JumpGuy({ x, y, state }: { x: number; y: number; state: GuyState }) {
  const p = guyPose(state);
  const happy = p.cheering;
  return (
    <g
      aria-hidden="true"
      className="pj-guy"
      data-mode={p.mode}
      transform={`translate(${x} ${y}) scale(${state.facing * p.sx} ${p.sy})`}
    >
      {/* Ноги — від стегон; тіло з головою дихає (bob). */}
      <Limb from={[-4, -13]} joint={p.leftLeg[0]} end={p.leftLeg[1]} seed={51} />
      <Limb from={[4, -13]} joint={p.rightLeg[0]} end={p.rightLeg[1]} seed={52} />
      <g transform={`translate(0 ${p.bob})`}>
        <Limb from={[-7, -27]} joint={p.leftArm[0]} end={p.leftArm[1]} seed={53} />
        {/* Тіло — м'ятний «біб» (футболка). */}
        <PenCurve
          points={[
            { x: -7, y: -30 },
            { x: 0, y: -31.5 },
            { x: 7, y: -30 },
            { x: 9.5, y: -21 },
            { x: 8, y: -13 },
            { x: 0, y: -11.5 },
            { x: -8, y: -13 },
            { x: -9.5, y: -21 },
          ]}
          closed
          wobble={0.15}
          fill={tint.mint}
          seed={54}
          weight={1.7}
          color={color.ink}
        />
        <Limb from={[7, -27]} joint={p.rightArm[0]} end={p.rightArm[1]} seed={55} />
        {/* Кисті — маленькі кружечки. */}
        {[p.rightArm[1], p.leftArm[1]].map(([hx, hy], i) => (
          <circle
            key={i}
            cx={hx}
            cy={hy}
            r={2.1}
            fill={color.paper}
            stroke={color.ink}
            strokeWidth={1.5}
          />
        ))}
        {/* Голова з чубчиком. */}
        <PenCircle
          cx={0}
          cy={-38.5}
          r={8.8}
          wobble={0.12}
          fill={color.paper}
          seed={58}
          weight={1.8}
        />
        <PenCurve
          points={[
            { x: -4, y: -45.5 },
            { x: -1, y: -49 },
            { x: 1, y: -46 },
            { x: 4, y: -49.5 },
          ]}
          seed={59}
          weight={1.6}
          color={color.ink}
        />
        {/* Очі: крапки або лінії, коли кліпає; радіє — дужки. */}
        {p.blink || happy ? (
          <>
            <PenLine x1={-4.5} y1={-39} x2={-1.8} y2={-39} seed={60} weight={1.3} />
            <PenLine x1={2.2} y1={-39} x2={4.9} y2={-39} seed={61} weight={1.3} />
          </>
        ) : (
          <>
            <circle cx={-3} cy={-39} r={1.3} fill={color.ink} />
            <circle cx={3.6} cy={-39} r={1.3} fill={color.ink} />
          </>
        )}
        {/* Усмішка; радіє — ширша. */}
        <PenCurve
          points={
            happy
              ? [
                  { x: -4, y: -35 },
                  { x: 0.5, y: -31.5 },
                  { x: 5, y: -35 },
                ]
              : [
                  { x: -2.5, y: -34.5 },
                  { x: 0.5, y: -33 },
                  { x: 3.5, y: -34.5 },
                ]
          }
          seed={62}
          weight={1.3}
          color={color.ink}
        />
      </g>
    </g>
  );
}
