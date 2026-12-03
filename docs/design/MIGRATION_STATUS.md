# Design System v1.3 — статус міграції (§0A.3)

| Changeset | Зміст | Статус |
|---|---|---|
| 1 | Токени + Pen-примітиви (`packages/design-system`) | ✅ 05.11.2026 — токени §7/§10, геометрія ручки §8 (3 проходи, seeded jitter, rect = 4 штрихи, коло, hatch §9, сітка §7.3), SVG-компоненти, тести; візуальна перевірка проти Lane Runner Mobile v6_7 |
| 1b | Спільна система руху §10 (`motion.css`, `react/motion.tsx`) | ✅ 10.11.2026 — дев'ять патернів (press, success, errorShake, enter, exit, morph, grow, progress, levelTransition), каскад, `usePresence`, `PageTransition`; лише токени тривалості, reduced-motion для кожного патерну, рух не володіє станом; приклади на `/__ui-kit`; скриншот 390 px |
| 2 | Атоми A01–A14 + внутрішня UI-kit сторінка | 🟡 05.11.2026 — `PenFrame`, A01 Text, A02 іконки (✓ ✗ ! ← →), A04 Button, A05 TextField, A06 Checkbox/Radio/ChoiceOption, A07 StatusMarker, A10 Divider, A11 ProgressMarker, A14 рукописне кільце фокусу; UI-kit `/__ui-kit`; Inter локально; скриншот 320/390 px. Лишаються A03, A08, A09, A12, A13 — разом з екранами, що їх потребують |
| 1c | Токени DS v1.4 (D-16, DS-07) + скруглений Pen-контур | ✅ 11.11.2026 — `--paper-note`, `--tint-*`, `--radius-*` виміряно з PNG (`DS_v1.4_AMENDMENT.md` §5); `roundRectStrokes` (чотири штрихи, кут із рукописним відхиленням), `PenRoundRect`, `PenCurve`; кнопки — зі скругленням і тінтом |
| 3 | Молекули | 🟡 11.11.2026 — `Card`, `Sticker`, `NavCard`, `IconButton`, `StepDots`; гліфи оболонки (назад, далі, користувач, налаштування, довідка, грати, повторити, замок, звук). Решта молекул §13 — разом з екранами, що їх потребують |
| 4 | GameSurface / HUD / Intro / Result | — |
| 5 | LEARN-ігри | — |
| 6 | Вхідний контроль | — |
| 7 | TEST / PRACTICE | — |
| 8 | Навчальні картки | — |
| 9 | TREE / HOME учня; оболонка; LEARN / TESTS / GAMES (вигляд) | 🟡 11.11.2026 (друга ітерація: графіка з PNG, подвійні контури, чорнило за PNG — `DS_v1.4_AMENDMENT.md` §5a) — `AppShell` (wordmark «Вивчення слів», назад, привітання, налаштування, довідка), `Tree` (процедурне, детерміноване, листки лише з даних), екрани HOME, LEARN, TESTS, GAMES на синтетичних даних: `/__ui-kit/app?p=home\|learn\|tests\|games`; скриншоти 390 px і desktop; 320 px без горизонтального скролу; клавіатура, фокус, reduced-motion перевірено. Не зроблено: ілюстрації з PNG (немає ассетів, C-07), підключення до API/scheduler, анімація росту дерева |
| 10 | Auth / Context / Profile | 🟡 05.11.2026 — вхід/реєстрація (headless Clerk), профіль, literacy check, «готово», заявка викладача, стани помилки/блокування; перегляд `/__ui-kit/screens`; скриншот 390 px. Лишаються: recovery-код, налаштування профілю, перемикання контекстів |
| 11 | Викладач | — |
| 12 | Адмін / Content | — |

Після кожного changeset: build, тести, screenshots / visual QA, логіка без змін, оновлення цього файлу.
