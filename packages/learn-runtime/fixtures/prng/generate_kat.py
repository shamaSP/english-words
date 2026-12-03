#!/usr/bin/env python3
"""Генератор known-answer векторів PRNG (Shared Contract v1.0 §7.2).

Реалізація навмисно незалежна від TypeScript: Python-цілі + hashlib. Алгоритм — pcg_basic.c (M.E. O'Neill):
pcg32_srandom_r, pcg32_random_r, pcg32_boundedrand_r. Домен — Catch Spec v1.5 §3.1, формат — ADR-0009 §7.
Запуск: python3 generate_kat.py > pcg32_kat_v1.json
"""
import hashlib, json

M64 = (1 << 64) - 1
MULT = 6364136223846793005


class Pcg32:
    def __init__(self, initstate, initseq):
        self.state = 0
        self.inc = ((initseq << 1) | 1) & M64
        self._next()
        self.state = (self.state + initstate) & M64
        self._next()

    def _next(self):
        old = self.state
        self.state = (old * MULT + self.inc) & M64
        xorshifted = (((old >> 18) ^ old) >> 27) & 0xFFFFFFFF
        rot = old >> 59
        return ((xorshifted >> rot) | (xorshifted << ((-rot) & 31))) & 0xFFFFFFFF

    def next_u32(self):
        return self._next()

    def bounded(self, bound):
        threshold = ((1 << 32) - bound) % bound
        while True:
            r = self._next()
            if r >= threshold:
                return r % bound


DOMAINS = {
    "catch": ["round_order", "spawn_scheduler", "spawn_geometry", "modality"],
    "pop_rush": ["target_order", "spawn_scheduler", "spawn_geometry", "modality"],
    "lane_runner": ["target_order", "lane_placement", "distractor_selection"],
    "platform_jump": ["content_order", "side_assignment"],
    "word_wheels": ["layout", "mirror", "pairs", "language_side", "initial_rotations"],
}
RAW = [(42, 54), (0, 0), (M64, M64), (0x853C49E6748FEA9B, 0xDA3E39CB94B95BDB)]
BOUNDS = [1, 2, 3, 6, 7, 100, 4294967295]
SEEDS = ["0123456789abcdef", "ffffffffffffffff", "0000000000000000", "a1b2c3d4e5f60718"]

out = {
    "fixture": "pcg32_kat_v1",
    "prng_algorithm_version": "pcg32-xsh-rr-64-32-v1",
    "source": "Shared Contract v1.0 §7.2; Catch Spec v1.5 §3.1; ADR-0009 §7. Згенеровано generate_kat.py (незалежна реалізація).",
    "note": "initstate/initseq — десяткові рядки (uint64 не вміщається в JSON number).",
    "raw": [],
    "bounded": [],
    "u01": [],
    "domains": [],
}
for st, sq in RAW:
    r = Pcg32(st, sq)
    out["raw"].append({"initstate": str(st), "initseq": str(sq), "uint32": [r.next_u32() for _ in range(8)]})
for b in BOUNDS:
    r = Pcg32(42, 54)
    out["bounded"].append({"initstate": "42", "initseq": "54", "bound": b, "values": [r.bounded(b) for _ in range(12)]})
r = Pcg32(42, 54)
out["u01"].append({"initstate": "42", "initseq": "54", "values": [r.next_u32() / 4294967296 for _ in range(4)]})
for game, labels in DOMAINS.items():
    for label in labels:
        for seed in SEEDS:
            s = f"{game}:v1:{seed}:{label}"
            d = hashlib.sha256(s.encode("utf-8")).digest()
            st = int.from_bytes(d[0:8], "little")
            sq = int.from_bytes(d[8:16], "little")
            r = Pcg32(st, sq)
            out["domains"].append({
                "game": game, "label": label, "rng_seed": seed, "domain_string": s,
                "sha256": d.hex(), "initstate": str(st), "initseq": str(sq),
                "uint32": [r.next_u32() for _ in range(4)],
            })
print(json.dumps(out, ensure_ascii=False, indent=2))
