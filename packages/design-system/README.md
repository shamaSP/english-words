# design-system

Токени та Pen renderer за Design System v1.3: білий папір у блакитну клітинку (`#E6F0FF`), синя кулькова ручка (`#1E3A8A`)
для всіх нетекстових ліній з детермінованим jitter, текст — Inter, reduced-motion обов'язково.

- Джерела:
  - `docs/sources/originals/design/ENGLISH_WORDS_DESIGN_SYSTEM_FINAL_AGENT_HANDOFF_v1.3_AI_READY.txt` (оригінал);
  - **головний візуальний еталон** — `GAME-03_Lane_Runner_Mobile_v6_7.html` (Drive `1o0VsOmzP7ItxLCdvpzq-FQktyjMEbbkW`);
  - 8 PNG (Drive `02_ЗАТВЕРДЖЕНИЙ_ДИЗАЙН/01_МАКЕТИ_8_ЗАТВЕРДЖЕНИХ_PNG`);
  - ТЗ v1.2 §22 (screen-flow), §29 (доступність).
- Не перемальовувати затверджену графіку і піктограми. Код еталону (зокрема `Math.random()`) не копіюється — лише візуальна мова.
- Статус: **Changeset 1 готовий** (`docs/design/MIGRATION_STATUS.md`):
  - `tokens.ts` / `tokens.css` — кольори, сітка, spacing, Inter-типографіка, motion (+ reduced-motion);
  - `pen.ts` — детермінована геометрія ручки (seeded jitter, 3 проходи, прямокутник із 4 штрихів, коло, hatch, сітка);
  - `react/pen.tsx` — `PenLine`, `PenPath`, `PenRect`, `PenCircle`, `PenHatch`, `PenStrike`, `PenDivider`, `PenFocusRing`, `PenProgressTrack`;
  - `react/graph-paper.tsx` — `GraphPaper` (SVG-плитка, не CSS-градієнт).
  Changeset 2 (частково): `react/frame.tsx` (`PenFrame`, `useElementSize`), `react/icons.tsx`, `react/atoms.tsx` + `atoms.css`;
  UI-kit — `apps/student-web` за адресою `/__ui-kit`.
