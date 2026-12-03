"""Спільні функції вирізання UI-графіки з затверджених PNG (DS v1.4, D-16).

Графіку не перемальовуємо (CLAUDE.md): беремо пікселі затвердженого макета, прибираємо лише папір і сітку.
"""
from __future__ import annotations

import numpy as np
from PIL import Image

PAPER_CUT = 0.11  # сітка макета ≈ 0.07 «темряви»; усе світліше за поріг — папір


def load(path: str) -> np.ndarray:
    return np.asarray(Image.open(path).convert('RGB')).astype(np.float32) / 255.0


def to_alpha(rgb: np.ndarray, cut: float = PAPER_CUT) -> np.ndarray:
    """Color-to-alpha від білого: чорнило лишається тим самим кольором на білому, папір і сітка — прозорі."""
    dark = (1.0 - rgb).max(axis=2)
    a = np.clip((dark - cut) / (1.0 - cut), 0.0, 1.0)
    safe = np.maximum(dark, 1e-6)[..., None]
    col = 1.0 - (1.0 - rgb) / safe  # колір чорнила без паперу
    col = np.clip(col, 0.0, 1.0)
    return np.dstack([col, a])


def save(rgba: np.ndarray, path: str, quality: int = 90) -> Image.Image:
    im = Image.fromarray((np.clip(rgba, 0, 1) * 255 + 0.5).astype(np.uint8), 'RGBA')
    bbox = im.getchannel('A').point(lambda v: 255 if v > 8 else 0).getbbox()
    if path.endswith('.webp'):
        im.save(path, 'WEBP', quality=quality, alpha_quality=100, method=6)
    else:
        im.save(path, optimize=True)
    return im


def crop(arr: np.ndarray, box: tuple[int, int, int, int]) -> np.ndarray:
    x0, y0, x1, y1 = box
    return arr[y0:y1, x0:x1].copy()


def erase(rgba: np.ndarray, box: tuple[int, int, int, int], feather: int = 0) -> None:
    x0, y0, x1, y1 = box
    rgba[y0:y1, x0:x1, 3] = 0
EOF_GUARD=1
