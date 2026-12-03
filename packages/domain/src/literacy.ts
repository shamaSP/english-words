/**
 * Deterministic literacy placement для Self Mode — ТЗ v1.2 §7.6.1, TV-28.
 * Step A — 3 visual matching trials: < 2/3 → pre_reader; інакше Step B.
 * Step B — 3 controlled reproduction trials: ≥ 2/3 → independent_reader; інакше emerging_reader.
 * Не мутує LearningItem/Progress: повертає лише режим і evidence summary (TV-28).
 */
import type { LiteracyMode } from './vocabulary-queue';

export const LITERACY_CHECK_V1 = {
  method: 'capability_check',
  version: 'literacy-check-v1',
  trials: 3,
  pass: 2,
} as const;

export type LiteracyPlacement =
  | { readonly kind: 'need_step_b' }
  | {
      readonly kind: 'placed';
      readonly literacyMode: LiteracyMode;
      readonly method: string;
      readonly version: string;
      readonly evidence: { readonly stepACorrect: number; readonly stepBCorrect: number | null };
    };

export function placeLiteracy(
  stepA: readonly boolean[],
  stepB?: readonly boolean[],
): LiteracyPlacement {
  const { trials, pass, method, version } = LITERACY_CHECK_V1;
  if (stepA.length !== trials) throw new RangeError(`Step A needs exactly ${trials} trials`);
  const a = stepA.filter(Boolean).length;
  const placed = (literacyMode: LiteracyMode, b: number | null): LiteracyPlacement => ({
    kind: 'placed',
    literacyMode,
    method,
    version,
    evidence: { stepACorrect: a, stepBCorrect: b },
  });
  if (a < pass) return placed('pre_reader', null);
  if (stepB === undefined) return { kind: 'need_step_b' };
  if (stepB.length !== trials) throw new RangeError(`Step B needs exactly ${trials} trials`);
  const b = stepB.filter(Boolean).length;
  return placed(b >= pass ? 'independent_reader' : 'emerging_reader', b);
}
