"""Іконки й ілюстрації з затверджених PNG (DS v1.4, D-16) — без перемальовування.

python3 scripts/ui-art/extract_icons.py <тека з PNG> <тека виходу>
Папір і сітка → прозорість; штрихи картки довкола (штрихування кутів, тінт) відсікаються маскою
за опуклою оболонкою головного малюнка.
"""
from __future__ import annotations

import sys

import cv2
import numpy as np
from scipy import ndimage

from artlib import crop, load, save, to_alpha

HOME_M = '01_HOME_MOBILE_REFERENCE.png'
LEARN_M = '02_LEARN_WORDS_MOBILE_APPROVED.png'
TESTS_M = '03_TESTS_MOBILE_APPROVED.png'
TESTS_D = '03_TESTS_DESKTOP_APPROVED.png'
GAMES_D = '04_GAMES_DESKTOP_APPROVED.png'
GAMES_M = '04_GAMES_MOBILE_APPROVED.png'

# name: (файл, рамка, параметри). min_part — частка найбільшого компонента, з якої частини малюнка лишаються.
ICONS: dict[str, tuple[str, tuple[int, int, int, int], dict]] = {
    'icon-user': (HOME_M, (506, 50, 586, 130), {}),
    'icon-settings': (HOME_M, (822, 50, 902, 130), {}),
    'icon-help': (HOME_M, (910, 50, 990, 130), {}),
    'icon-chevron': (HOME_M, (870, 1128, 916, 1196), {}),
    'nav-learn': (HOME_M, (108, 1080, 278, 1250), {}),
    'nav-games': (HOME_M, (96, 1310, 238, 1434), {'drop_warm': True}),
    'nav-tests': (HOME_M, (558, 1304, 668, 1436), {}),
    # LEARN
    'icon-back': (LEARN_M, (50, 50, 110, 100), {}),
    'icon-prev': (LEARN_M, (30, 770, 140, 870), {}),
    'icon-next': (LEARN_M, (885, 770, 995, 870), {}),
    'icon-speaker': (LEARN_M, (445, 1120, 580, 1255), {}),
    'icon-arrow-right': (LEARN_M, (690, 1395, 745, 1445), {'drop_warm': True}),
    'word-apple': (LEARN_M, (395, 520, 650, 845), {}),
    # TESTS
    'test-find-english': (TESTS_M, (92, 200, 180, 268), {'hull': 'all'}),
    'test-find-translation': (TESTS_M, (566, 188, 646, 268), {}),
    'test-by-picture': (TESTS_M, (92, 496, 178, 588), {'hull': 'all'}),
    'test-no-mistake': (TESTS_M, (566, 500, 646, 596), {'hull': 'all'}),
    'test-listen-write': (TESTS_M, (92, 832, 184, 914), {'hull': 'all'}),
    'test-recall-english': (TESTS_M, (552, 826, 640, 920), {}),
    'icon-results': (TESTS_M, (110, 1146, 210, 1242), {'hull': 'all'}),
    'more-cards': (TESTS_M, (124, 1306, 390, 1472), {'hull': 'all', 'min_part': 0.01}),
    'icon-done': (TESTS_M, (436, 162, 494, 220), {}),
    'icon-repeat': (TESTS_M, (180, 368, 228, 418), {}),
    'icon-play': (TESTS_M, (570, 1404, 616, 1452), {}),
    'icon-lock': (TESTS_D, (1196, 888, 1242, 936), {'cut': 0.32}),
    # GAMES
    'games-intro': (GAMES_D, (62, 318, 476, 545), {'hull': 'all', 'min_part': 0.01}),
    'game-01': (GAMES_D, (552, 128, 985, 332), {'hull': 'all', 'min_part': 0.01}),
    'game-02': (GAMES_D, (1040, 128, 1462, 332), {'hull': 'all', 'min_part': 0.01}),
    'game-03': (GAMES_D, (72, 590, 505, 764), {'hull': 'all', 'min_part': 0.01}),
    'game-04': (GAMES_D, (560, 580, 985, 764), {'hull': 'all', 'min_part': 0.01}),
    'game-05': (GAMES_D, (1040, 570, 1462, 774), {'hull': 'all', 'min_part': 0.01}),
}


def isolate(
    rgba: np.ndarray, min_part: float = 0.02, drop_warm: bool = False, pad: int = 3, hull: str = 'main'
) -> np.ndarray:
    a = rgba[..., 3]
    if drop_warm:  # тінт/штрихування жовтої картки під синім малюнком
        warm = rgba[..., 0] > rgba[..., 2] + 0.08
        rgba[..., 3] = np.where(warm, 0, a)
        a = rgba[..., 3]
    ink = a > 0.35
    lab, k = ndimage.label(ink, structure=np.ones((3, 3)))
    if k == 0:
        return rgba
    sizes = ndimage.sum(ink, lab, range(1, k + 1))
    big = np.isin(lab, 1 + np.nonzero(sizes >= min_part * sizes.max())[0])
    main = big if hull == 'all' else lab == (1 + int(np.argmax(sizes)))
    ys, xs = np.nonzero(main)
    hull = cv2.convexHull(np.stack([xs, ys], 1).astype(np.int32))
    mask = np.zeros(a.shape, np.uint8)
    cv2.fillPoly(mask, [hull], 1)
    mask = ndimage.binary_dilation(mask.astype(bool), iterations=pad)
    rgba[..., 3] *= mask  # усе всередині оболонки — частина малюнка (написи в колах, кнопки геймпада)
    # обрізати до вмісту з полем pad
    ys, xs = np.nonzero(rgba[..., 3] > 0.03)
    y0, y1 = max(ys.min() - pad, 0), min(ys.max() + pad + 1, a.shape[0])
    x0, x1 = max(xs.min() - pad, 0), min(xs.max() + pad + 1, a.shape[1])
    return rgba[y0:y1, x0:x1]


def learn_stack(src_dir: str, out_dir: str) -> dict:
    """Колода карток LEARN (02_LEARN mobile): силует — папір, поле передньої картки очищене під HTML-зміст."""
    rgba = to_alpha(load(f'{src_dir}/{LEARN_M}'))
    yy, xx = np.mgrid[0 : rgba.shape[0], 0 : rgba.shape[1]]
    for cx, cy, r in ((85, 820, 56), (940, 820, 56)):  # кнопки «назад/далі» — окремі елементи
        rgba[..., 3][(xx - cx) ** 2 + (yy - cy) ** 2 < r * r] = 0
    box = (126, 418, 904, 1314)
    st = crop(rgba, box)
    a = st[..., 3]
    sil = ndimage.binary_fill_holes(ndimage.binary_closing(a > 0.4, iterations=4))
    lab, k = ndimage.label(sil)
    sizes = ndimage.sum(sil, lab, range(1, k + 1))
    sil = lab == (1 + int(np.argmax(sizes)))
    body = ndimage.binary_erosion(sil, iterations=2)
    ink = st[body]
    ink[:, :3] = ink[:, :3] * ink[:, 3:4] + (1 - ink[:, 3:4])
    ink[:, 3] = 1.0
    st[body] = ink
    keep = ndimage.binary_dilation(sil, iterations=2) | (a > 0.05) & ndimage.binary_dilation(sil, iterations=40)
    st[..., 3] *= keep
    field = (212 - box[0], 452 - box[1], 806 - box[0], 1250 - box[1])
    st[field[1] : field[3], field[0] : field[2]] = [1.0, 1.0, 1.0, 1.0]
    save(st, f'{out_dir}/learn-stack.webp', quality=90)
    W, H = box[2] - box[0], box[3] - box[1]
    return {
        'width': W,
        'height': H,
        'field': [round(field[0] / W * 100, 2), round(field[1] / H * 100, 2),
                  round((field[2] - field[0]) / W * 100, 2), round((field[3] - field[1]) / H * 100, 2)],
    }


def run(src_dir: str, out_dir: str) -> None:
    cache: dict[str, np.ndarray] = {}
    for name, (src, box, opt) in ICONS.items():
        if src not in cache:
            cache[src] = to_alpha(load(f'{src_dir}/{src}'))
        opt = dict(opt)
        cut = opt.pop('cut', None)
        base = to_alpha(load(f'{src_dir}/{src}'), cut) if cut else cache[src]
        icon = isolate(crop(base, box), **opt)
        save(icon, f'{out_dir}/{name}.webp')
        print(name, icon.shape[1], icon.shape[0])


if __name__ == '__main__':
    run(sys.argv[1], sys.argv[2])
    print('learn-stack', learn_stack(sys.argv[1], sys.argv[2]))
