# UI-графіка з затверджених PNG

Графіку екранів учня не перемальовуємо (CLAUDE.md, D-16): скрипти вирізають її з восьми затверджених PNG
(`02_ЗАТВЕРДЖЕНИЙ_ДИЗАЙН/01_МАКЕТИ_8_ЗАТВЕРДЖЕНИХ_PNG` на Drive власника) і прибирають лише папір і сітку.

```bash
pip install numpy scipy scikit-image opencv-python-headless pillow
python3 scripts/ui-art/extract_home.py  <тека з PNG> /tmp/art   # сцени HOME, хмари, вивіска, місця для листя
python3 scripts/ui-art/extract_icons.py <тека з PNG> /tmp/art   # іконки, ілюстрації, колода LEARN
```

Розкладка результату: службові іконки (`icon-*`) → `packages/design-system/src/art/`, решта →
`apps/student-web/src/art/`. Рамки вирізання й виміряні точки (поле вивіски, крона) — у самих скриптах.

## Вектор (з 13.11.2026)

Сцена HOME, хмари, вивіска, іконки розділів і службові іконки переведені у вектор тими самими штрихами й кольорами
(рішення власника 13.11.2026: «роби» на пропозицію перемалювати оболонку кодом):

```bash
pip install vtracer
python3 scripts/ui-art/vectorize.py /tmp/art apps/student-web/src/art home-desktop-scene home-mobile-scene \
  home-{desktop,mobile}-cloud-{1,2,3,4} home-{desktop,mobile}-sign nav-learn nav-games nav-tests
python3 scripts/ui-art/vectorize.py /tmp/art packages/design-system/src/art icon-arrow-right icon-back … icon-user
```

Сцена ділиться на `*-scene-land.svg` (нерухомий пейзаж і стовбур) і `*-scene-crown.svg` (крона, що гойдається);
точка опори — `home-scene-vector.json`. Решта ілюстрацій (TESTS, GAMES, колода LEARN) поки растрові — наступні кроки.
