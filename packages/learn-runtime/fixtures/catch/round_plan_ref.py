#!/usr/bin/env python3
"""Незалежна референсна реалізація catch-round-order-v1 (GAME-01 Catch Spec v1.5 §3, §3.1).

PCG32 береться з ../prng/generate_kat.py (незалежна від TypeScript реалізація pcg_basic).
Запуск із packages/learn-runtime:
  python3 fixtures/catch/round_plan_ref.py 0123456789abcdef a1b2c3d4e5f60718
Результат має збігатися з еталонами в test/catch-round-plan.test.ts.
"""
import hashlib
import pathlib
import sys

_kat = (pathlib.Path(__file__).parent.parent / "prng" / "generate_kat.py").read_text(encoding="utf-8")
_ns = {}
exec(_kat.split("DOMAINS = {")[0], _ns)  # лише клас Pcg32, без генерації фікстури
Pcg32 = _ns["Pcg32"]


def domain_rng(seed, label):
    digest = hashlib.sha256(f"catch:v1:{seed}:{label}".encode("utf-8")).digest()
    return Pcg32(int.from_bytes(digest[0:8], "little"), int.from_bytes(digest[8:16], "little"))


def valid(order):
    for i in range(1, len(order)):
        if order[i][0] == order[i - 1][0]:
            return False
        if i >= 2 and order[i][1] == order[i - 1][1] == order[i - 2][1]:
            return False
    return True


def plan(seed, item_ids=("li-1", "li-2", "li-3", "li-4", "li-5")):
    # Канонічний порядок: item за learning_item_id, у кожного спершу UA_TO_EN (U), потім EN_TO_UA (E).
    pairs = [(item, d) for item in sorted(item_ids) for d in ("U", "E")]
    rng = domain_rng(seed, "round_order")
    for attempt in range(1, 10001):
        order = list(pairs)
        for i in range(len(order) - 1, 0, -1):
            j = rng.bounded(i + 1)
            order[i], order[j] = order[j], order[i]
        if valid(order):
            return attempt, " ".join(f"{a}:{b}" for a, b in order)
    raise RuntimeError("no valid permutation")


if __name__ == "__main__":
    for s in sys.argv[1:]:
        print(s, *plan(s))
