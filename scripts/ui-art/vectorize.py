"""Векторизація графіки екранів учня (DS v1.4 §9C, рішення власника 13.11.2026 «роби»).

python3 scripts/ui-art/vectorize.py <тека з .webp> <тека виходу .svg> [назва ...]

Вхід — ілюстрації, вирізані з затверджених PNG (`extract_home.py`, `extract_icons.py`). Кожну перетворюємо на векторні
контури, не вигадуючи нових штрихів:
- пікселі ділимо на класи чорнила за відтінком (темно-синє, блакитне, тепле, зелене) — як на PNG;
- у кожному класі — 3 рівні щільності чорнила; рівень = контури (vtracer), залиті середнім кольором рівня;
- рівні лягають один на одний від блідого до насиченого, тож тонкі й густі штрихи читаються як на PNG.
Сцену HOME додатково розділено на шари: крона дерева (гойдається), решта пейзажу (нерухома).
"""
from __future__ import annotations

import json
import os
import re
import sys
import tempfile

import cv2
import numpy as np
import vtracer
from PIL import Image
from scipy import ndimage

LEVELS = (0.12, 0.34, 0.62)


def load_rgba(path: str) -> np.ndarray:
    return np.asarray(Image.open(path).convert('RGBA')).astype(np.float32) / 255


def ink_classes(rgba: np.ndarray) -> dict[str, np.ndarray]:
    c, a = rgba[..., :3], rgba[..., 3]
    r, g, b = c[..., 0], c[..., 1], c[..., 2]
    raw = {
        'warm': (r > b + 0.06) & (r >= g - 0.02),
        'green': (g > b + 0.04) & (g > r + 0.04),
    }
    raw['light'] = ~raw['warm'] & ~raw['green'] & (g > 0.24)
    raw['dark'] = ~raw['warm'] & ~raw['green'] & ~raw['light']
    # згладжуємо карту класів, щоб один штрих не «рябів» між класами
    soft = {k: cv2.GaussianBlur((v & (a > 0.05)).astype(np.float32), (0, 0), 1.0) for k, v in raw.items()}
    keys = list(soft)
    best = np.argmax(np.stack([soft[k] for k in keys]), axis=0)
    return {k: (best == i) & (a > 0.05) for i, k in enumerate(keys) if ((best == i) & (a > 0.05)).sum() > 12}


def trace_mask(mask: np.ndarray, speckle: int) -> list[tuple[str, float, float]]:
    with tempfile.TemporaryDirectory() as d:
        src, out = os.path.join(d, 'm.png'), os.path.join(d, 'm.svg')
        Image.fromarray(np.where(mask, 0, 255).astype(np.uint8)).save(src)
        vtracer.convert_image_to_svg_py(src, out, colormode='binary', mode='spline', filter_speckle=speckle,
                                        corner_threshold=60, length_threshold=3.0, max_iterations=10,
                                        splice_threshold=45, path_precision=1)
        s = open(out).read()
    return [(p, float(x), float(y)) for p, x, y in
            re.findall(r'<path d="([^"]+)"[^>]*transform="translate\(([-\d.]+),([-\d.]+)\)"', s)]


def shift_path(d: str, dx: float, dy: float) -> str:
    """Шлях vtracer (абсолютні M/L/C) → відносні цілі координати (m/l/c) зі зсувом; удвічі-втричі менший файл."""
    toks = re.findall(r'[MLCZ]|-?\d+(?:\.\d+)?', d)
    out: list[str] = []
    cx = cy = 0
    sx = sy = 0
    cmd = ''
    nums: list[float] = []

    def flush() -> None:
        nonlocal cx, cy, sx, sy
        if not cmd or cmd == 'Z':
            return
        step = {'M': 2, 'L': 2, 'C': 6}[cmd]
        for k in range(0, len(nums) - step + 1, step):
            pts = [(round(nums[k + j] + dx), round(nums[k + j + 1] + dy)) for j in range(0, step, 2)]
            rel = [f'{x - cx} {y - cy}' for x, y in pts]
            letter = cmd.lower()
            out.append(letter + ' '.join(rel).replace(' -', '-'))
            cx, cy = pts[-1]
            if cmd == 'M':
                sx, sy = cx, cy

    for t in toks:
        if t in 'MLCZ':
            flush()
            cmd, nums = t, []
            if t == 'Z':
                out.append('z')
                cx, cy = sx, sy
        else:
            nums.append(float(t))
    flush()
    return ''.join(out)


def layer_groups(rgba: np.ndarray, scale: int, speckle: int, keep: np.ndarray | None = None) -> list[str]:
    a = rgba[..., 3] * (keep if keep is not None else 1.0)
    comp = rgba[..., :3] * rgba[..., 3:4] + (1 - rgba[..., 3:4])
    groups = []
    for _name, cls in ink_classes(rgba).items():
        sel = cls & (a > 0.02)
        if keep is not None:
            sel &= keep.astype(bool)
        big = cv2.resize(np.where(sel, a, 0).astype(np.float32), None, fx=scale, fy=scale,
                         interpolation=cv2.INTER_CUBIC)
        for i, thr in enumerate(LEVELS):
            hi = LEVELS[i + 1] if i + 1 < len(LEVELS) else 2
            band = sel & (a >= thr) & (a < hi)
            if band.sum() < 4:
                band = sel & (a >= thr)
            if band.sum() < 4:
                continue
            col = np.median(comp[band], axis=0)
            paths = trace_mask(big >= thr, speckle)
            if not paths:
                continue
            # кожен контур vtracer — окремий path: так його дірки й вкладені фігури не гасять одна одну
            body = ''.join(f'<path d="{shift_path(p, x, y)}"/>' for p, x, y in paths)
            groups.append(f'<g fill="#{int(col[0]*255):02x}{int(col[1]*255):02x}{int(col[2]*255):02x}">{body}</g>')
    return groups


def svg(w: int, h: int, scale: int, groups: list[str]) -> str:
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w * scale} {h * scale}" '
            f'width="{w}" height="{h}">' + ''.join(groups) + '</svg>\n')


def scene_layers(rgba: np.ndarray, cut: float) -> tuple[np.ndarray, dict]:
    """Крона = найбільший зв'язний малюнок (дерево) вище лінії `cut` (частка висоти). Повертає маску і точку опори."""
    a = rgba[..., 3]
    h, w = a.shape
    ink = ndimage.binary_dilation(a > 0.3, iterations=2)
    lab, n = ndimage.label(ink)
    sizes = ndimage.sum(ink, lab, range(1, n + 1))
    tree = lab == (1 + int(np.argmax(sizes)))
    yc = int(h * cut)
    crown = tree.copy()
    crown[yc:] = False
    # лишаємо тільки те, що тримається на стовбурі: лінії пагорбів і верхівки гаю, які торкаються дерева, — нерухомі
    lab2, n2 = ndimage.label(crown)
    if n2:
        crown = lab2 == (1 + int(np.argmax(ndimage.sum(crown, lab2, range(1, n2 + 1)))))
    crown = ndimage.binary_dilation(crown, iterations=2) & (np.arange(h)[:, None] < yc)
    # опора — середина стовбура на лінії зрізу
    xs = np.nonzero(tree[yc - 1])[0]
    xs = xs[np.abs(xs - w / 2) < w * 0.12]
    px = float(xs.mean()) if xs.size else w / 2
    return crown, {'pivot': [round(px / w * 100, 2), round(cut * 100, 2)]}


SCENE_CUT = {'desktop': 0.66, 'mobile': 0.60}
ICON_SCALE = 3
SCENE_SCALE = 2


def run(src: str, out: str, names: list[str]) -> None:
    os.makedirs(out, exist_ok=True)
    meta_path = os.path.join(out, 'home-scene-vector.json')
    meta = json.load(open(meta_path)) if os.path.exists(meta_path) else {}
    for name in names:
        rgba = load_rgba(os.path.join(src, f'{name}.webp'))
        h, w = rgba.shape[:2]
        m = re.fullmatch(r'home-(desktop|mobile)-scene', name)
        if m:
            crown, info = scene_layers(rgba, SCENE_CUT[m.group(1)])
            # пейзаж заходить під крону на 3 px — без шва на лінії зрізу
            land = ~ndimage.binary_erosion(crown, iterations=3)
            for part, keep in (('crown', crown), ('land', land)):
                g = layer_groups(rgba, SCENE_SCALE, 3, keep.astype(np.float32))
                s = svg(w, h, SCENE_SCALE, g)
                open(os.path.join(out, f'{name}-{part}.svg'), 'w').write(s)
                print(name, part, len(s) // 1024, 'KB')
            meta[m.group(1)] = info
            continue
        scale = SCENE_SCALE if max(w, h) > 400 else ICON_SCALE
        s = svg(w, h, scale, layer_groups(rgba, scale, 2))
        open(os.path.join(out, f'{name}.svg'), 'w').write(s)
        print(name, w, h, len(s) // 1024, 'KB')
    json.dump(meta, open(meta_path, 'w'), indent=2)


if __name__ == '__main__':
    run(sys.argv[1], sys.argv[2], sys.argv[3:])
