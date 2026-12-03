/**
 * Known-answer тести PRNG (Shared Contract v1.0 §7.2: «CI known-answer tests: seed/domain → initstate/initseq/next_uint32/bounded/u01»).
 * Вектори — fixtures/prng/pcg32_kat_v1.json, згенеровані незалежною Python-реалізацією й звірені з еталонним C (pcg_basic).
 */
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  Pcg32,
  PRNG_ALGORITHM_VERSION,
  RNG_DOMAINS,
  createDomainRng,
  createRngSeedHex,
  deriveDomainState,
  domainString,
  isRngSeedHex,
  sha256,
  type GameCode,
} from '../src/index';

interface Kat {
  prng_algorithm_version: string;
  raw: { initstate: string; initseq: string; uint32: number[] }[];
  bounded: { initstate: string; initseq: string; bound: number; values: number[] }[];
  u01: { initstate: string; initseq: string; values: number[] }[];
  domains: {
    game: GameCode;
    label: string;
    rng_seed: string;
    domain_string: string;
    sha256: string;
    initstate: string;
    initseq: string;
    uint32: number[];
  }[];
}

const kat = JSON.parse(
  readFileSync(new URL('../fixtures/prng/pcg32_kat_v1.json', import.meta.url), 'utf8'),
) as Kat;

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');
const text = (s: string): Uint8Array => new TextEncoder().encode(s);

describe('SHA-256', () => {
  it('збігається з векторами FIPS 180-4', () => {
    expect(hex(sha256(text('')))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(hex(sha256(text('abc')))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(hex(sha256(text('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')))).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
  });

  it('збігається з node:crypto для довжин 0…300 байтів (межі блоків 55/56/64)', () => {
    for (let n = 0; n <= 300; n++) {
      const data = new Uint8Array(randomBytes(n));
      expect(hex(sha256(data))).toBe(createHash('sha256').update(data).digest('hex'));
    }
  });
});

describe(`Pcg32 (${PRNG_ALGORITHM_VERSION})`, () => {
  it('версія алгоритму збігається з фікстурою й специфікацією', () => {
    expect(PRNG_ALGORITHM_VERSION).toBe('pcg32-xsh-rr-64-32-v1');
    expect(kat.prng_algorithm_version).toBe(PRNG_ALGORITHM_VERSION);
  });

  it('офіційний демонстраційний вектор pcg32 (initstate 42, initseq 54)', () => {
    const rng = new Pcg32(42n, 54n);
    const first = Array.from({ length: 6 }, () => rng.nextUint32());
    expect(first).toEqual([0xa15c02b7, 0x7b47f409, 0xba1d3330, 0x83d2f293, 0xbfa4784b, 0xcbed606e]);
  });

  it.each(kat.raw.map((v) => [v.initstate, v.initseq, v] as const))(
    'сирий потік uint32: initstate %s, initseq %s',
    (_s, _q, v) => {
      const rng = new Pcg32(BigInt(v.initstate), BigInt(v.initseq));
      expect(v.uint32.map(() => rng.nextUint32())).toEqual(v.uint32);
    },
  );

  it.each(kat.bounded.map((v) => [v.bound, v] as const))(
    'boundedUint32(%i) — rejection sampling',
    (_b, v) => {
      const rng = new Pcg32(BigInt(v.initstate), BigInt(v.initseq));
      expect(v.values.map(() => rng.boundedUint32(v.bound))).toEqual(v.values);
    },
  );

  it('u01 = uint32 / 2^32 у [0, 1)', () => {
    const v = kat.u01[0]!;
    const rng = new Pcg32(BigInt(v.initstate), BigInt(v.initseq));
    expect(v.values.map(() => rng.u01())).toEqual(v.values);
    const many = new Pcg32(1n, 2n);
    for (let i = 0; i < 10_000; i++) {
      const x = many.u01();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });

  it('uniform(a, b) = a + u01 × (b − a)', () => {
    const a = new Pcg32(7n, 9n);
    const b = new Pcg32(7n, 9n);
    expect(a.uniform(10, 20)).toBe(10 + b.u01() * 10);
  });

  it('boundedUint32 не зміщує розподіл (bound = 6, 60 000 викидів)', () => {
    const rng = new Pcg32(123n, 456n);
    const counts = new Array<number>(6).fill(0);
    for (let i = 0; i < 60_000; i++) counts[rng.boundedUint32(6)]!++;
    for (const c of counts) expect(Math.abs(c - 10_000)).toBeLessThan(400);
  });

  it('відхиляє некоректні аргументи', () => {
    expect(() => new Pcg32(-1n, 0n)).toThrow(RangeError);
    expect(() => new Pcg32(0n, 1n << 64n)).toThrow(RangeError);
    const rng = new Pcg32(1n, 1n);
    for (const bad of [0, -3, 1.5, 2 ** 32, Number.NaN])
      expect(() => rng.boundedUint32(bad)).toThrow(RangeError);
  });

  it('однаковий seed → однакова послідовність; різний initseq → інша', () => {
    const a = new Pcg32(5n, 6n);
    const b = new Pcg32(5n, 6n);
    const c = new Pcg32(5n, 7n);
    const sa = Array.from({ length: 16 }, () => a.nextUint32());
    expect(Array.from({ length: 16 }, () => b.nextUint32())).toEqual(sa);
    expect(Array.from({ length: 16 }, () => c.nextUint32())).not.toEqual(sa);
  });
});

describe('домени seed (ADR-0009 §7, Catch §3.1)', () => {
  it('фікстура покриває всі домени всіх п’яти ігор', () => {
    const expected = Object.values(RNG_DOMAINS).reduce((n, labels) => n + labels.length, 0);
    const seeds = new Set(kat.domains.map((d) => d.rng_seed)).size;
    expect(kat.domains).toHaveLength(expected * seeds);
  });

  it.each(kat.domains.map((d) => [d.domain_string, d] as const))('%s', (_name, d) => {
    expect(domainString(d.game, d.rng_seed, d.label as never)).toBe(d.domain_string);
    expect(hex(sha256(text(d.domain_string)))).toBe(d.sha256);
    const { initstate, initseq } = deriveDomainState(d.game, d.rng_seed, d.label);
    expect(initstate.toString()).toBe(d.initstate);
    expect(initseq.toString()).toBe(d.initseq);
    const rng = createDomainRng(d.game, d.rng_seed, d.label as never);
    expect(d.uint32.map(() => rng.nextUint32())).toEqual(d.uint32);
  });

  it('Catch зберігає префікс catch:v1:', () => {
    expect(domainString('catch', '0123456789abcdef', 'round_order')).toBe(
      'catch:v1:0123456789abcdef:round_order',
    );
  });

  it('домени незалежні: різні мітки дають різні потоки', () => {
    const a = createDomainRng('catch', '0123456789abcdef', 'round_order');
    const b = createDomainRng('catch', '0123456789abcdef', 'modality');
    expect(a.nextUint32()).not.toBe(b.nextUint32());
  });

  it('відхиляє некоректний seed і чужу мітку', () => {
    for (const bad of [
      '',
      '0123456789ABCDEF',
      '0123456789abcde',
      '0123456789abcdeg',
      '0123456789abcdef0',
    ]) {
      expect(isRngSeedHex(bad)).toBe(false);
      expect(() => domainString('catch', bad, 'round_order')).toThrow(RangeError);
    }
    expect(() => domainString('catch', '0123456789abcdef', 'layout' as never)).toThrow(RangeError);
    expect(() => domainString('word_wheels', '0123456789abcdef', 'round_order' as never)).toThrow(
      RangeError,
    );
  });

  it('createRngSeedHex: 16 символів lowercase hex із переданого джерела', () => {
    const seed = createRngSeedHex((bytes) => bytes.set([0, 1, 15, 16, 171, 205, 239, 255]));
    expect(seed).toBe('00010f10abcdefff');
    expect(isRngSeedHex(seed)).toBe(true);
  });
});
