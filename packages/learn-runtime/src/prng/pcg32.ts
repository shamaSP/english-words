/**
 * pcg32-xsh-rr-64-32-v1 — детермінований PRNG для LEARN-ігор.
 *
 * Джерела: Shared Runtime & Content Contract v1.0 §7; GAME-01 Catch Spec v1.5 §3.1 (set-sequence PCG XSH-RR,
 * 64-бітний стан, 32-бітний вихід, множник 6364136223846793005 mod 2^64, `pcg32_srandom_r(initstate, initseq)`).
 *
 * Чистий модуль: без DOM, React, Date.now і Math.random. Усі 64-бітні операції — BigInt за модулем 2^64.
 */

export const PRNG_ALGORITHM_VERSION = 'pcg32-xsh-rr-64-32-v1';

const MASK_64 = (1n << 64n) - 1n;
const MULTIPLIER = 6364136223846793005n;
const TWO_POW_32 = 0x1_0000_0000;

export class Pcg32 {
  private state = 0n;
  private readonly inc: bigint;

  /** Еквівалент `pcg32_srandom_r(&rng, initstate, initseq)` з еталонної реалізації. */
  constructor(initstate: bigint, initseq: bigint) {
    if (initstate < 0n || initstate > MASK_64 || initseq < 0n || initseq > MASK_64) {
      throw new RangeError('initstate and initseq must be unsigned 64-bit integers');
    }
    this.inc = ((initseq << 1n) | 1n) & MASK_64;
    this.step();
    this.state = (this.state + initstate) & MASK_64;
    this.step();
  }

  private step(): bigint {
    const old = this.state;
    this.state = (old * MULTIPLIER + this.inc) & MASK_64;
    return old;
  }

  /** Наступне рівномірне 32-бітне беззнакове число (XSH-RR). */
  nextUint32(): number {
    const old = this.step();
    const xorshifted = Number((((old >> 18n) ^ old) >> 27n) & 0xffff_ffffn);
    const rot = Number(old >> 59n);
    return ((xorshifted >>> rot) | (xorshifted << ((32 - rot) & 31))) >>> 0;
  }

  /** u01 = uint32 / 2^32, інтервал [0, 1) (Shared §7). */
  u01(): number {
    return this.nextUint32() / TWO_POW_32;
  }

  /** Неперервна рівномірна U[a; b) = a + u01 × (b − a) (Catch §3.1). */
  uniform(a: number, b: number): number {
    return a + this.u01() * (b - a);
  }

  /**
   * Ціле в [0, bound) без modulo-зміщення: rejection sampling за `pcg32_boundedrand_r`
   * (поріг = (2^32 − bound) mod bound; значення нижче порогу відкидаються).
   * Тлумачення: специфікації вимагають «unbiased rejection sampling», але не називають точний алгоритм;
   * взято еталонний, бо `pcg32_srandom_r` теж еталонний. Зміна алгоритму = нова `prng_algorithm_version`.
   */
  boundedUint32(bound: number): number {
    if (!Number.isInteger(bound) || bound < 1 || bound >= TWO_POW_32) {
      throw new RangeError('bound must be an integer in [1, 2^32 - 1]');
    }
    const threshold = (TWO_POW_32 - bound) % bound;
    for (;;) {
      const r = this.nextUint32();
      if (r >= threshold) return r % bound;
    }
  }
}
