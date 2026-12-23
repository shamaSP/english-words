import type { ReactNode } from 'react';

export type StudentPage = 'home' | 'learn' | 'tests' | 'games';

export interface HomeData {
  userName: string | null;
  /** Скільки нових слів заплановано на сьогодні (рахує scheduler, ТЗ v1.2 §8.4). */
  newToday: number;
  /** Що лишилося зробити сьогодні, коли це не нові слова (`todayNote`): перевірка, повторення. */
  todayNote?: string | null;
  /** Кількість GREEN-слів у поточному контексті — стільки листків на дереві (D-45: лише після перевірки). */
  greenLeaves: number;
  /** D-45: зіграні слова, що чекають перевірки (READY_FOR_TEST) — лічильник на «Перевірити», не листки. */
  awaitingCheck?: number;
  /** D-52: обов'язкову десятку дня зараховано (перевірка ≥ 7 з 10). План 2.4: видно й на телефоні. */
  dayDone?: boolean;
  /** Лише в класному контексті; у Self вивіски немає (DS v1.4 §2.4). */
  classInfo?: { name: string; teacherName: string } | null;
}

export interface LearnData {
  newToday: number;
  todayNote?: string | null;
  parts: { label: string; total: number; done: number }[];
  /** `null` — слів зараз немає; тоді показується `message` (причину дає сервер). */
  card: {
    en: string;
    /** IPA en-GB (D-42); якщо в контенті її немає (ТЗ EC-WORD-013) — рядок не показується. */
    transcription?: string;
    uk: string;
    /** Затверджена піктограма слова (ассет контенту). Без неї стікер не показуємо. */
    pictogram?: ReactNode;
  } | null;
  message?: string;
}

export interface TestsData {
  tests: {
    id: string;
    title: string;
    description: string;
    score: number;
    total: number;
    done: boolean;
  }[];
  /**
   * Наступний набір нових слів: кількість, частини й замок вирішує scheduler.
   * Рішення власника 11.11.2026 (V-01): «вчимо 10, але 5, а потім знову 5» — набір 10 = дві частини по 5.
   */
  more: { count: number; parts: number[]; locked: boolean; reason?: string };
}

export interface GamesData {
  games: {
    id: string;
    title: string;
    description: string;
    /** `available: false` — гра ще не реалізована: кнопка «Скоро», неактивна. */
    available?: boolean;
    /** Черга ігор блоку (Shared §5): без статусу — гра відкрита (перегляд UI-kit). */
    status?: 'done' | 'skipped' | 'open' | 'locked';
    /** D-43: рекорд гравця в цій грі (розділ «Ігри») — показується до старту; null — рекорду ще немає. */
    record?: string | null;
  }[];
  /** D-37: ігри блоку закриті, доки учень не переглянув усі картки нових слів. */
  cardsPending?: boolean;
  /** D-41: у блоці одна гра (поза тестовим режимом /demo). */
  single?: boolean;
  /** D-41: 10 слів зіграно — можна до перевірки. */
  checkReady?: boolean;
  /** D-41: відкритого блоку немає — наступні слова (`new`) або повторення невгаданих (`relearn`) на картках. */
  nextWords?: 'new' | 'relearn';
}
