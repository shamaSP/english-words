/**
 * Seed спроби (attempt) і похідні доменні потоки.
 *
 * Джерела: GAME-01 Catch Spec v1.5 §3.1 (канонічне виведення), Shared Contract v1.0 §7;
 * формат рядка домену для всіх ігор — ADR-0009 §7 / ERRATA E-13: `<game_code>:v1:<rng_seed_hex>:<domain_label>`.
 */
import { Pcg32 } from './pcg32';
import { sha256 } from './sha256';

export type GameCode = 'catch' | 'pop_rush' | 'lane_runner' | 'platform_jump' | 'word_wheels';

/**
 * Дозволені мітки доменів. Catch — GAME-01 Spec §3.1; решта — ADR-0009 §7.
 * Зміна мітки або порядку draw = bump версії специфікації гри (Shared §17).
 */
export const RNG_DOMAINS = {
  catch: ['round_order', 'spawn_scheduler', 'spawn_geometry', 'modality'],
  pop_rush: ['target_order', 'spawn_scheduler', 'spawn_geometry', 'modality'],
  lane_runner: ['target_order', 'lane_placement', 'distractor_selection'],
  platform_jump: ['content_order', 'side_assignment'],
  word_wheels: ['layout', 'mirror', 'pairs', 'language_side', 'initial_rotations'],
} as const satisfies Record<GameCode, readonly string[]>;

export type DomainLabel<G extends GameCode> = (typeof RNG_DOMAINS)[G][number];

const SEED_HEX = /^[0-9a-f]{16}$/;
const encoder = new TextEncoder();

/** 64-бітний seed як 16-символьний lowercase hex (Catch §3.1). */
export function isRngSeedHex(value: string): boolean {
  return SEED_HEX.test(value);
}

/**
 * Створює seed з джерела випадкових байтів. Джерело передається ззовні (у браузері й Worker'і —
 * `crypto.getRandomValues`): сам модуль не звертається до глобальної випадковості.
 */
export function createRngSeedHex(fillRandom: (bytes: Uint8Array) => void): string {
  const bytes = new Uint8Array(8);
  fillRandom(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function domainString<G extends GameCode>(
  game: G,
  rngSeedHex: string,
  label: DomainLabel<G>,
): string {
  if (!isRngSeedHex(rngSeedHex)) {
    throw new RangeError('rng_seed must be a 16-character lowercase hex string');
  }
  if (!(RNG_DOMAINS[game] as readonly string[]).includes(label)) {
    throw new RangeError(`unknown RNG domain "${label}" for ${game}`);
  }
  return `${game}:v1:${rngSeedHex}:${label}`;
}

const readUint64LE = (bytes: Uint8Array, offset: number): bigint => {
  let value = 0n;
  for (let i = 7; i >= 0; i--) value = (value << 8n) | BigInt(bytes[offset + i]!);
  return value;
};

/** SHA-256 домену: bytes[0..7] → initstate, bytes[8..15] → initseq, обидва unsigned little-endian uint64. */
export function deriveDomainState(
  game: GameCode,
  rngSeedHex: string,
  label: string,
): { initstate: bigint; initseq: bigint } {
  const digest = sha256(encoder.encode(domainString(game, rngSeedHex, label as never)));
  return { initstate: readUint64LE(digest, 0), initseq: readUint64LE(digest, 8) };
}

export function createDomainRng<G extends GameCode>(
  game: G,
  rngSeedHex: string,
  label: DomainLabel<G>,
): Pcg32 {
  const { initstate, initseq } = deriveDomainState(game, rngSeedHex, label);
  return new Pcg32(initstate, initseq);
}
