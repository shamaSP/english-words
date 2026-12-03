"""Шари сцени HOME з затверджених PNG 01_HOME_DESKTOP_APPROVED / 01_HOME_MOBILE_REFERENCE.

python3 scripts/ui-art/extract_home.py <тека з PNG> <тека виходу>
Сцена (дерево + пейзаж) без хмар і вивіски; хмари окремо (для вітру); дошка вивіски з порожнім полем
(зміст — HTML: клас і викладач з даних); місця для листя — кінці тонких гілок (скелет крони).
"""
from __future__ import annotations

import json
import sys

import cv2
import numpy as np
from scipy import ndimage
from skimage.morphology import skeletonize

from artlib import crop, load, save, to_alpha

SPECS = {
    'desktop': {
        'src': '01_HOME_DESKTOP_APPROVED.png',
        'scene': (0, 60, 1536, 805),
        'header': [(70, 20, 340, 112), (1025, 15, 1510, 112)],
        'clouds': [(112, 180, 408, 306), (38, 366, 234, 454), (1214, 236, 1468, 340), (1306, 406, 1482, 486)],
        'sign': (1118, 478, 1400, 805),
        'board': (1134, 506, 1399, 696),
        'inner': [(1151, 528), (1373, 531), (1369, 677), (1147, 669)],
        'post': (1224, 1280),
        'crown': (300, 70, 1250, 590),
    },
    'mobile': {
        'src': '01_HOME_MOBILE_REFERENCE.png',
        'scene': (0, 180, 1024, 1045),
        'header': [],
        'clouds': [(56, 190, 336, 320), (30, 404, 196, 484), (760, 252, 986, 356), (876, 466, 1012, 536)],
        'sign': (690, 690, 966, 1015),
        'board': (691, 714, 962, 912),
        'inner': [(711, 737), (936, 744), (931, 897), (705, 894)],
        'post': (808, 856),
        'crown': (60, 255, 965, 705),
    },
}


def leaf_slots(alpha: np.ndarray, crown: tuple[int, int, int, int], n: int = 64) -> list[list[float]]:
    """Кінці гілок у кроні: точки скелета з одним сусідом, вибрані «найдальшою точкою» для рівномірності."""
    x0, y0, x1, y1 = crown
    ink = alpha[y0:y1, x0:x1] > 0.45
    lab, k = ndimage.label(ink, structure=np.ones((3, 3)))
    sizes = ndimage.sum(ink, lab, range(1, k + 1))
    # дерево — великі зв'язні штрихи в кроні (половини крони можуть не торкатися)
    ink = np.isin(lab, 1 + np.nonzero(sizes > 0.15 * sizes.max())[0])
    sk = skeletonize(ink)
    nb = ndimage.convolve(sk.astype(int), np.ones((3, 3), int), mode='constant') - 1
    ys, xs = np.nonzero(sk & (nb == 1))
    pts = np.stack([xs + x0, ys + y0], 1).astype(float)
    if len(pts) == 0:
        return []
    # детермінований farthest-point sampling від найвищої точки
    chosen = [int(np.argmin(pts[:, 1]))]
    d = np.linalg.norm(pts - pts[chosen[0]], axis=1)
    while len(chosen) < min(n, len(pts)):
        i = int(np.argmax(d))
        chosen.append(i)
        d = np.minimum(d, np.linalg.norm(pts - pts[i], axis=1))
    return [[round(float(pts[i, 0]), 1), round(float(pts[i, 1]), 1)] for i in chosen]


def run(src_dir: str, out_dir: str) -> dict:
    meta: dict = {}
    for name, s in SPECS.items():
        rgb = load(f'{src_dir}/{s["src"]}')
        full = to_alpha(rgb)
        sx0, sy0, sx1, sy1 = s['scene']
        work = full.copy()
        for b in s['header']:
            work[b[1]:b[3], b[0]:b[2], 3] = 0
        clouds = []
        for i, b in enumerate(s['clouds']):
            save(crop(full, b), f'{out_dir}/home-{name}-cloud-{i + 1}.webp')
            work[b[1]:b[3], b[0]:b[2], 3] = 0
            clouds.append({'file': f'home-{name}-cloud-{i + 1}.webp', 'box': b})
        # вивіска: окремий спрайт — лише дошка й стовпчик, поле дошки порожнє (зміст — HTML з даних)
        gx0, gy0, gx1, gy1 = s['sign']
        sign = crop(full, s['sign'])
        a = sign[..., 3]
        solid = ndimage.binary_fill_holes(ndimage.binary_closing(a > 0.5, iterations=3))
        bx0, by0, bx1, by1 = (v - o for v, o in zip(s['board'], (gx0, gy0, gx0, gy0)))
        box = np.zeros_like(solid)
        box[by0:by1, bx0:bx1] = True
        board = solid & box
        lab, k = ndimage.label(board)
        sizes = ndimage.sum(board, lab, range(1, k + 1))
        board = lab == (1 + int(np.argmax(sizes)))
        post = np.zeros_like(solid)
        post[:, s['post'][0] - gx0:s['post'][1] - gx0] = True
        post &= ~box
        keep = ndimage.binary_dilation(board | post, iterations=3)
        sign[..., 3] *= keep
        # дошка й стовпчик непрозорі (чорнило на папері), щоб пейзаж позаду не просвічував
        body = ndimage.binary_erosion(board | (post & solid), iterations=1)
        ink = sign[body]
        ink[:, :3] = ink[:, :3] * ink[:, 3:4] + (1 - ink[:, 3:4])
        ink[:, 3] = 1.0
        sign[body] = ink
        # поле дошки — чотирикутник усередині намальованої рамки (кути виміряно на макеті)
        quad = np.array([[x - gx0, y - gy0] for x, y in s['inner']], np.int32)
        inner_u8 = np.zeros(board.shape, np.uint8)
        cv2.fillPoly(inner_u8, [quad], 1)
        inner = inner_u8.astype(bool)
        sign[inner] = [1.0, 1.0, 1.0, 1.0]
        save(sign, f'{out_dir}/home-{name}-sign.webp')
        ys, xs = np.nonzero(inner)
        meta_sign = {
            'box': s['sign'],
            'inner': [int(xs.min()) + gx0, int(ys.min()) + gy0, int(xs.max()) + gx0, int(ys.max()) + gy0],
        }
        # під вивіскою — дзеркальна ділянка з лівого боку; м'які краї лежать поза контуром вивіски
        m = 28
        rx0, ry0, rx1, ry1 = gx0 - m, gy0 - m, min(gx1 + m, rgb.shape[1]), min(gy1 + m // 2, sy1)
        w = rx1 - rx0
        mx = rgb.shape[1] - rx1
        patch = full[ry0:ry1, mx:mx + w][:, ::-1].copy()
        hh = ry1 - ry0
        fy = np.minimum(np.arange(hh), np.arange(hh)[::-1])
        fx = np.minimum(np.arange(w), np.arange(w)[::-1])
        f = np.clip(np.minimum.outer(fy, fx) / float(m), 0, 1)[..., None]
        region = work[ry0:ry1, rx0:rx1]
        base = region.copy()
        base[..., 3] *= (1 - f[..., 0])
        pa = patch[..., 3:4] * f
        out_a = pa + base[..., 3:4] * (1 - pa)
        out_c = (patch[..., :3] * pa + base[..., :3] * base[..., 3:4] * (1 - pa)) / np.maximum(out_a, 1e-6)
        work[ry0:ry1, rx0:rx1] = np.dstack([out_c, out_a])
        scene = work[sy0:sy1, sx0:sx1]
        save(scene, f'{out_dir}/home-{name}-scene.webp', quality=88)
        slots = leaf_slots(work[..., 3], s['crown'])
        W, H = sx1 - sx0, sy1 - sy0
        rel = lambda b: [round((b[0] - sx0) / W * 100, 3), round((b[1] - sy0) / H * 100, 3),
                         round((b[2] - b[0]) / W * 100, 3), round((b[3] - b[1]) / H * 100, 3)]
        meta[name] = {
            'scene': {'file': f'home-{name}-scene.webp', 'width': W, 'height': H},
            'clouds': [{'file': c['file'], 'rect': rel(c['box'])} for c in clouds],
            'sign': {'file': f'home-{name}-sign.webp', 'rect': rel(meta_sign['box']),
                     # поле дошки у відсотках від спрайта вивіски
                     'inner': [round((meta_sign['inner'][0] - gx0) / (gx1 - gx0) * 100, 2),
                               round((meta_sign['inner'][1] - gy0) / (gy1 - gy0) * 100, 2),
                               round((meta_sign['inner'][2] - meta_sign['inner'][0]) / (gx1 - gx0) * 100, 2),
                               round((meta_sign['inner'][3] - meta_sign['inner'][1]) / (gy1 - gy0) * 100, 2)]},
            'leafSlots': [[round((x - sx0) / W * 100, 3), round((y - sy0) / H * 100, 3)] for x, y in slots],
        }
    with open(f'{out_dir}/home-scene.json', 'w') as fh:
        json.dump(meta, fh, ensure_ascii=False, indent=1)
    return meta


if __name__ == '__main__':
    m = run(sys.argv[1], sys.argv[2])
    for k, v in m.items():
        print(k, v['scene'], v['sign'], len(v['leafSlots']))
