# domain

Чиста доменна логіка без React/Hono/Drizzle/Clerk: контексти, Stage 1–6, Scheduler, Vocabulary Queue,
readiness, TEST/RETEST, PRACTICE + FSRS-6 (`ts-fsrs` 5.4.2, pinned), TREE projection, Alphabet, privacy.

- Джерела: ТЗ v1.2 §5, §7–10, §17/§23 (Alphabet); PART II: §20.4 state machines, §20.5 інваріанти, §20.8 Scheduler, §20.9 Queue,
  §20.10 Assessment (C-01!), §20.11 TEST, §20.12/§20.21 FSRS, §20.13 Stage unlock, §20.20 **канонічні тест-вектори**; §21 edge cases;
  §25 Stage 3–6 валідатори; Dictionary Data Spec v1.0 §3, §14.
- Кожне правило — з посиланням на розділ джерела і тестом-вектором.
- Статус: **почато** — StudentWordState (§20.4), scheduler grade (§20.12), TestCycle/RETEST (§20.11); TV-01…TV-07 зелені, решта TV — `it.todo` з указанням шару. FSRS-6 через `ts-fsrs` 5.4.2 (точний pin) — MemoryState, TV-17, conformance fixture.
