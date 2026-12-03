/**
 * Стимули capability check (ТЗ v1.2 §7.6.1): нейтральні латинські рядки, не англійська лексика.
 * Step A — 3 visual matching: знайти рядок, ідентичний зразку. Step B — 3 controlled reproduction: 3–5 символів.
 * Фіксований детермінований набір (без Math.random()); версія — разом із `literacy-check-v1` домену.
 */
export interface MatchTrial {
  readonly stimulus: string;
  readonly options: readonly string[];
}

export const STEP_A: readonly MatchTrial[] = [
  { stimulus: 'bdq', options: ['bqd', 'bdq', 'dbq'] },
  { stimulus: 'kxv', options: ['kxv', 'kvx', 'xkv'] },
  { stimulus: 'plm', options: ['pml', 'lpm', 'plm'] },
];

export const STEP_B: readonly string[] = ['rbk', 'tvmp', 'gzwnf'];

/** «Exact після normalization» (§7.6.1): регістр і пробіли по краях не мають значення. */
export const reproductionCorrect = (expected: string, typed: string) =>
  typed.trim().toLowerCase() === expected;
