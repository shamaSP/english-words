/**
 * O10 Tree — Design System v1.3 §14.5: дерево будується процедурно з BranchSegment / Leaf, а не з однієї
 * статичної картинки чи скінченної карти слотів. Геометрія детермінована за `seed` (§8.2): та сама форма
 * в кожному рендері й на кожному розмірі.
 *
 * Це спрощена перша версія для HOME (Changeset 9): гілки й листя. Листок — лише відображення підтвердженого
 * стану з сервера (PROJECT_BRIEF §4.6): компонент малює рівно `leaves` листків і сам їх не «вирощує».
 * Затверджені шари сцени (хмари, пагорби, фактура кори) — окремі ассети (CONFLICTS C-07), тут їх немає.
 */
import { hash, type Point } from '../pen.ts';
import { color } from '../tokens.ts';
import { PenCurve, PenLine } from './pen.tsx';

export interface BranchSegment {
  readonly from: Point;
  readonly to: Point;
  readonly depth: number;
}

const MAX_DEPTH = 5;

/** Гілки дерева в системі 320 × 300 LU; стовбур росте з (160, 296). */
export function treeBranches(seed: number): BranchSegment[] {
  const out: BranchSegment[] = [];
  const grow = (from: Point, angle: number, length: number, depth: number, k: number) => {
    const to = { x: from.x + Math.cos(angle) * length, y: from.y + Math.sin(angle) * length };
    out.push({ from, to, depth });
    if (depth === MAX_DEPTH) return;
    const forks = depth === 0 ? 3 : 2;
    for (let i = 0; i < forks; i++) {
      const spread = forks === 3 ? (i - 1) * 0.72 : i === 0 ? -0.5 : 0.46;
      const turn = spread + (hash(seed + k * 7 + i * 13 + depth) - 0.5) * 0.36;
      const shrink = 0.66 + hash(seed + k * 3 + i * 17) * 0.14;
      grow(to, angle + turn, length * shrink, depth + 1, k * forks + i + 1);
    }
  };
  grow({ x: 160, y: 296 }, -Math.PI / 2, 78, 0, 1);
  return out;
}

/** Місця для листя: кінці найтонших гілок, у стабільному порядку. */
export function leafSlots(branches: readonly BranchSegment[]): Point[] {
  const tips = branches.filter((b) => b.depth >= MAX_DEPTH - 1).map((b) => b.to);
  // Обхід із кроком, взаємно простим із кількістю: перші листки розходяться по всій кроні, а не з одного боку.
  let step = Math.max(1, Math.round(tips.length * 0.382));
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  while (gcd(step, tips.length) !== 1) step++;
  return tips.map((_, i) => tips[(i * step) % tips.length]);
}

function leafShape(at: Point, angle: number): Point[] {
  const len = 11;
  const wide = 4;
  const pts: Point[] = [];
  for (let i = 0; i <= 10; i++) {
    const t = (i / 10) * Math.PI * 2;
    const lx = (1 - Math.cos(t)) * (len / 2);
    const ly = Math.sin(t) * wide * Math.sin(t / 2);
    pts.push({
      x: at.x + Math.cos(angle) * lx - Math.sin(angle) * ly,
      y: at.y + Math.sin(angle) * lx + Math.cos(angle) * ly,
    });
  }
  return pts;
}

export function Tree({
  leaves,
  seed = 42,
  label,
  className,
}: {
  /** Скільки слів підтверджено (GREEN) — стільки листків. Значення надходить із сервера. */
  leaves: number;
  seed?: number;
  /** Текстовий опис для екранних читачів, напр. «На дереві 12 листків». */
  label: string;
  className?: string;
}) {
  const branches = treeBranches(seed);
  const slots = leafSlots(branches);
  const shown = Math.max(0, Math.min(leaves, slots.length));
  return (
    <svg
      className={className}
      role="img"
      aria-label={label}
      viewBox="0 0 320 304"
      preserveAspectRatio="xMidYMax meet"
    >
      <PenLine x1={36} y1={298} x2={284} y2={298} seed={seed + 900} weight={1.2} opacity={0.7} />
      {branches.map((b, i) => (
        <PenLine
          key={i}
          x1={b.from.x}
          y1={b.from.y}
          x2={b.to.x}
          y2={b.to.y}
          seed={seed + i * 5}
          weight={[7, 4.6, 3, 2, 1.4, 1.1][b.depth]}
        />
      ))}
      {slots.slice(0, shown).map((at, i) => (
        <g
          key={i}
          className="ew-motion-grow"
          style={{
            ['--ew-motion-index' as string]: i % 7,
            ['--ew-motion-origin' as string]: '0% 50%',
          }}
        >
          <PenCurve
            points={leafShape(at, -Math.PI / 2 + (hash(seed + i * 11) - 0.5) * 2.2)}
            closed
            seed={seed + 300 + i}
            color={color.success}
            fill={color.success}
            weight={1}
            wobble={0.3}
          />
        </g>
      ))}
    </svg>
  );
}
