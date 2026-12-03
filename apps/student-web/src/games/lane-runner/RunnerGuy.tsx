/**
 * Персонаж Lane Runner — той самий чоловічок, що в Platform Jump (м'ятна футболка, чубчик), але **спиною до гравця**:
 * він біжить уперед, у глибину доріжки (власник 24.11.2026: «персонаж має бути спиною до гравця, він же вперед
 * біжить»; раніше — «перероби по новій», «як у стрибках»). Власний персонаж у ручному стилі DS — не копія відомого.
 *
 * Поза — чиста функція активного часу гри (пауза зупиняє рух); логіку й хітбокс гри не зачіпає:
 * - біжить: ноги по черзі підлітають назад (видно підошву), руки махають, тіло підстрибує;
 * - перебіжка на іншу смугу — стрибок по дузі з нахилом у бік руху, руки вгору; тінь лишається на доріжці;
 *   приземлення — присідання;
 * - ≥ 1,5 с без зміни смуги — раз на 4 с піднімає голову й махає рукою на бігу (власник 19.11);
 * - після забігу — стоїть, дихає й махає;
 * - правильна відповідь — обидві руки вгору;
 * - `prefers-reduced-motion` — статична поза без бігу, стрибка по дузі й махання.
 */
import { PenCircle, PenCurve, color, tint } from '@ew/design-system';

export interface RunnerGuyState {
  /** Активний час гри, мс. */
  readonly t: number;
  /** Чи біжить (ACTIVE і не пауза). */
  readonly running: boolean;
  /** Остання зміна смуги (активний час), мс. */
  readonly laneChangeAt: number;
  /** Перебіжка: напрямок (0 — у смузі) і пройдена частина шляху 0…1. */
  readonly moveDir: -1 | 0 | 1;
  readonly moveP: number;
  /** Кінець останньої перебіжки (приземлення), мс. */
  readonly landAt: number;
  /** Остання правильна відповідь, мс. */
  readonly cheerAt: number;
  readonly reducedMotion?: boolean;
}

type P = readonly [number, number];

export type BackMode = 'run' | 'jump' | 'stand';

export interface BackPose {
  readonly mode: BackMode;
  /** Висота над доріжкою, LU. */
  readonly lift: number;
  /** Нахил у бік стрибка, градуси. */
  readonly lean: number;
  readonly sx: number;
  readonly sy: number;
  /** Підстрибування тіла на бігу / дихання (LU, мінус — угору). */
  readonly bob: number;
  /** Голова піднята (махає). */
  readonly headUp: boolean;
  /**
   * Наскільки піднята голова, 0…1: піднімається й опускається плавно, а не стрибком (власник 24.11: «в грі біг не
   * правильна анімація голови»).
   */
  readonly headLift: number;
  /** Кивок голови в ритмі кроку, LU. */
  readonly headNod: number;
  readonly leftFoot: P;
  readonly rightFoot: P;
  /** Наскільки видно підошву (нога підлетіла назад), 0…1. */
  readonly leftSole: number;
  readonly rightSole: number;
  readonly leftHand: P;
  readonly rightHand: P;
  readonly waving: boolean;
  readonly cheering: boolean;
}

export const RUNNER_IDLE_AFTER_MS = 1500;
/** Висота стрибка між смугами, LU. */
export const RUNNER_HOP_LU = 22;
const WAVE_EVERY_MS = 4000;
const WAVE_MS = 1300;
const CHEER_MS = 800;
const LAND_MS = 170;
const STRIDE_MS = 330;
/** Тривалість підйому / опускання голови. */
const HEAD_LIFT_MS = 260;
/** Малюнок ≈ 50 LU заввишки; бігун у грі — коло 52 LU. */
const SCALE = 1.1;

/** Поза: стопи в (0, 0), угору — мінус. */
export function backPose(s: RunnerGuyState): BackPose {
  const rm = s.reducedMotion ?? false;
  const moving = s.moveDir !== 0 && s.moveP < 1;
  const jumping = moving && !rm;
  const mode: BackMode = jumping ? 'jump' : s.running ? 'run' : 'stand';
  const arc = jumping ? Math.sin(Math.PI * s.moveP) : 0;
  const cheering = s.t - s.cheerAt >= 0 && s.t - s.cheerAt < CHEER_MS;

  const sinceLane = s.t - s.laneChangeAt;
  const idleT = s.running ? sinceLane - RUNNER_IDLE_AFTER_MS : s.t;
  const waving =
    !rm && !cheering && mode !== 'jump' && idleT >= 0 && idleT % WAVE_EVERY_MS < WAVE_MS;

  // Біг: ноги по черзі підлітають назад (до гравця) — видно підошву.
  const k = mode === 'run' && !rm ? Math.sin((s.t / STRIDE_MS) * 2 * Math.PI) : 0;
  const upL = Math.max(0, k);
  const upR = Math.max(0, -k);
  let leftFoot: P = [-4.5, -8 * upL];
  let rightFoot: P = [4.5, -8 * upR];
  let leftSole = upL;
  let rightSole = upR;
  let leftHand: P = [-11, -17 + 4 * k];
  let rightHand: P = [11, -17 - 4 * k];
  let bob = mode === 'run' && !rm ? -1.6 * Math.abs(k) : 0;
  if (mode === 'stand' && !rm) bob = Math.sin((s.t / 1600) * 2 * Math.PI) * 0.8;

  if (mode === 'jump') {
    // Ноги підібрані, руки вгору.
    leftFoot = [-5, -5];
    rightFoot = [5, -5];
    leftSole = rightSole = 0.6;
    leftHand = [-14, -42];
    rightHand = [14, -42];
  }
  if (waving) {
    const w = Math.sin((idleT / 160) * Math.PI) * 4;
    rightHand = [15 + w, -45];
  }
  if (cheering && mode !== 'jump') {
    const w = rm ? 0 : Math.sin(((s.t - s.cheerAt) / 120) * Math.PI) * 3;
    leftHand = [-13 - w, -44];
    rightHand = [13 + w, -44];
  }

  // Плавний підйом голови на початку махання й опускання наприкінці (smoothstep).
  let headLift = 0;
  if (waving) {
    const ph = idleT % WAVE_EVERY_MS;
    const u = Math.max(0, Math.min(1, Math.min(ph, WAVE_MS - ph) / HEAD_LIFT_MS));
    headLift = u * u * (3 - 2 * u);
  }

  const sinceLand = s.t - s.landAt;
  const landing = mode !== 'jump' && !rm && sinceLand >= 0 && sinceLand < LAND_MS;
  const squash = landing ? 0.17 * Math.sin((Math.PI * sinceLand) / LAND_MS) : 0;
  const stretch = 0.07 * arc;
  return {
    mode,
    lift: RUNNER_HOP_LU * arc,
    lean: jumping ? 12 * s.moveDir * arc : 0,
    sx: 1 + squash - stretch,
    sy: 1 - squash + stretch,
    bob,
    headUp: headLift > 0.5,
    headLift,
    headNod: mode === 'run' && !rm ? 0.7 * Math.abs(k) : 0,
    leftFoot,
    rightFoot,
    leftSole,
    rightSole,
    leftHand,
    rightHand,
    waving,
    cheering,
  };
}

function Limb({ from, to, seed }: { from: P; to: P; seed: number }) {
  const mid: P = [(from[0] + to[0]) / 2 + (from[0] < 0 ? -1 : 1), (from[1] + to[1]) / 2];
  return (
    <PenCurve
      points={[
        { x: from[0], y: from[1] },
        { x: mid[0], y: mid[1] },
        { x: to[0], y: to[1] },
      ]}
      wobble={0.2}
      seed={seed}
      weight={2.2}
      color={color.ink}
    />
  );
}

/** Підошва — видно, коли нога підлетіла назад. */
function Foot({ at, sole }: { at: P; sole: number }) {
  return (
    <ellipse cx={at[0]} cy={at[1]} rx={2.8} ry={1.2 + 1.6 * sole} fill={color.ink} opacity={0.85} />
  );
}

/** Персонаж на сцені: (x, y) — стопи на доріжці, LU сцени. */
export function RunnerGuy({ x, y, state }: { x: number; y: number; state: RunnerGuyState }) {
  const p = backPose(state);
  const k = p.lift / RUNNER_HOP_LU;
  // Голова підводиться плавно; задираючи голову, потилиця «вкорочується» (видно згори менше волосся).
  const headY = -38.5 - 2.5 * p.headLift + p.headNod;
  const headTilt = 1 - 0.1 * p.headLift;
  return (
    <g
      aria-hidden="true"
      className="lr-guy"
      data-mode={p.mode}
      transform={`translate(${x} ${y}) scale(${SCALE})`}
    >
      {/* Тінь лишається на доріжці й меншає, коли він у стрибку. */}
      <ellipse
        cx={0}
        cy={0}
        rx={12 * (1 - 0.35 * k)}
        ry={3 * (1 - 0.35 * k)}
        fill={color.ink}
        opacity={0.12 * (1 - 0.4 * k)}
      />
      <g transform={`translate(0 ${-p.lift}) rotate(${p.lean}) scale(${p.sx} ${p.sy})`}>
        {/* Ноги: стегна → стопи. */}
        <Limb from={[-4, -13]} to={p.leftFoot} seed={151} />
        <Limb from={[4, -13]} to={p.rightFoot} seed={152} />
        <Foot at={p.leftFoot} sole={p.leftSole} />
        <Foot at={p.rightFoot} sole={p.rightSole} />
        <g transform={`translate(0 ${p.bob})`}>
          {/* Спина — м'ятна футболка, шов посередині. */}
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
            seed={154}
            weight={1.7}
            color={color.ink}
          />
          <PenCurve
            points={[
              { x: -3.5, y: -29.5 },
              { x: 0, y: -27.5 },
              { x: 3.5, y: -29.5 },
            ]}
            seed={156}
            weight={1.1}
            color={color.ink}
          />
          {/* Руки поверх спини. */}
          <Limb from={[-7, -27]} to={p.leftHand} seed={153} />
          <Limb from={[7, -27]} to={p.rightHand} seed={155} />
          {[p.leftHand, p.rightHand].map(([hx, hy], i) => (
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
          {/* Голова ззаду: вушка, потилиця з волоссям, чубчик стирчить угору. */}
          <g transform={`translate(0 ${headY}) scale(1 ${headTilt})`}>
            <PenCircle cx={-8.6} cy={0.5} r={2.2} fill={color.paper} seed={157} weight={1.3} />
            <PenCircle cx={8.6} cy={0.5} r={2.2} fill={color.paper} seed={158} weight={1.3} />
            <PenCircle
              cx={0}
              cy={0}
              r={8.8}
              wobble={0.12}
              fill={color.paper}
              seed={159}
              weight={1.8}
            />
            {/* Волосся вкриває потилицю до шиї. */}
            <PenCurve
              points={[
                { x: -8.4, y: 1 },
                { x: -7, y: -5 },
                { x: 0, y: -8.6 },
                { x: 7, y: -5 },
                { x: 8.4, y: 1 },
                { x: 6.5, y: 5.5 },
                { x: 3, y: 7.4 },
                { x: 0, y: 6.6 },
                { x: -3, y: 7.4 },
                { x: -6.5, y: 5.5 },
              ]}
              closed
              wobble={0.18}
              fill={color.ink}
              seed={160}
              weight={1.2}
              color={color.ink}
            />
            <PenCurve
              points={[
                { x: -4, y: -7 },
                { x: -1, y: -10.5 },
                { x: 1, y: -7.5 },
                { x: 4, y: -11 },
              ]}
              seed={161}
              weight={1.6}
              color={color.ink}
            />
          </g>
        </g>
      </g>
    </g>
  );
}
