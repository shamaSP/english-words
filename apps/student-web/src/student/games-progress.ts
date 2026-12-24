/**
 * Порядок LEARN-ігор у межах навчального блоку (Shared §1.1, §5; ТЗ §9.2, §9.13, кроки 3–4).
 *
 * D-37 (власник 18.11 22:25): «почати навчальні ігри можна тільки після того як ти проклікав картки з словами;
 * навчальні ігри мають бути рандомно не по черзі». Тому:
 *  - ігри блоку відкриваються лише після перегляду всіх його карток знайомства (`markCardsSeen`);
 *  - порядок п'яти ігор — випадковий для кожного блоку (не Catch → Pop Rush → … як у D-27), але детермінований від
 *    `block_id` (ТЗ §20.9: випадковість лише з persisted seed; CLAUDE.md — без Math.random у production): той самий
 *    блок на іншій вкладці чи після оновлення сторінки дає той самий порядок. Завершення гри відкриває наступну.
 *
 * Гру, яку для цих слів запропонувати не можна (ADR-0009 §5: після eligibility у пулі < 5 item; GAME-05 §2: < 10 пар),
 * оркестратор не пропонує в цьому блоці — вона `skipped` і далі не блокує.
 *
 * Рішення власника 13.11.2026 (D-27): прогрес у браузері — тимчасово, доки бекенд не має операції для стану ігор
 * блоку. Сховище браузера може бути недоступним або порожнім (інший пристрій, приватний режим) — тоді черга
 * починається спочатку, а картки треба переглянути ще раз; на навчальний стан це не впливає.
 */
export const GAME_ORDER = ['GAME-01', 'GAME-02', 'GAME-03', 'GAME-04', 'GAME-05'] as const;
export type GameOrderId = (typeof GAME_ORDER)[number];
export type GameMark = 'done' | 'skipped';
export type GameStatus = GameMark | 'open' | 'locked';
export type GameProgress = Partial<Record<GameOrderId, GameMark>>;

const key = (contextId: string, blockId: string) => `ew:learn-games:v2:${contextId}:${blockId}`;
const cardsKey = (contextId: string, blockId: string) =>
  `ew:learn-cards:v1:${contextId}:${blockId}`;

/** FNV-1a → mulberry32: детермінований генератор від block_id (той самий підхід, що assessmentU01). */
export function rng(seed: string): () => number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 0x01000193);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Випадковий (детермінований від block_id) порядок ігор блоку — D-37. */
export function gameOrder(blockId: string): GameOrderId[] {
  const next = rng(`learn-games:${blockId}`);
  const out: GameOrderId[] = [...GAME_ORDER];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/**
 * D-41 / ADR-0015 (власник 26.11: «на 5 слів рандомно 1 гра має бути»): у блоці одна LEARN-гра — перша у випадковому
 * порядку блоку (`gameOrder`), яку не пропущено. Якщо гра не підходить до слів (ADR-0009 §5) — береться наступна.
 * Після неї — перевірка. У тестовому режимі прототипу (/demo) усі ігри лишаються відкритими.
 */
export function blockGame(
  progress: GameProgress,
  blockId: string,
  /** D-41: блок повторення — ігри, у які з цими словами вже грали («не ті самі»). */
  played: readonly string[] = [],
): GameOrderId {
  const order = gameOrder(blockId);
  return (
    order.find((id) => progress[id] !== 'skipped' && !played.includes(id)) ??
    order.find((id) => progress[id] !== 'skipped') ??
    order[0]!
  );
}

const historyKey = (contextId: string) => `ew.blockGames.v1.${contextId}`;
const historyInMemory = new Map<string, { blockId: string; gameId: GameOrderId }[]>();
function readHistory(contextId: string): { blockId: string; gameId: GameOrderId }[] {
  try {
    const raw = window.localStorage.getItem(historyKey(contextId));
    const arr = raw ? (JSON.parse(raw) as unknown) : null;
    if (Array.isArray(arr))
      return arr.filter(
        (x): x is { blockId: string; gameId: GameOrderId } =>
          !!x && typeof x.blockId === 'string' && GAME_ORDER.includes(x.gameId),
      );
  } catch {
    // лише пам'ять
  }
  return historyInMemory.get(contextId) ?? [];
}

/**
 * D-41 (власник 26.11 22:07: «граю в іншу рандомну гру. Вони не мають співпадати 2 підряд однаково»): гра блоку на
 * «Вчити» — випадкова (`blockGame`), але не та, що була в попередньому блоці, і (для блоку повторення) не та, у яку з
 * цими словами вже грали. Вибір запам'ятовується в браузері, щоб блок не міняв гру після оновлення сторінки.
 */
export function chooseBlockGame(
  contextId: string,
  blockId: string,
  progress: GameProgress,
  played: readonly string[] = [],
  /** D-52: ігри блоку, які не зараховано (вибрали не всі слова), — «давати іншу гру». */
  failed: readonly string[] = [],
): GameOrderId {
  const history = readHistory(contextId);
  const mine = history.find((h) => h.blockId === blockId);
  // D-52: запам'ятована гра — лише якщо її ще не грали з цими словами в цьому блоці (`played` із сервера) і не
  // «не зарахована». Інакше блок, що лишився відкритим, ходив би по колу в ту саму гру.
  if (
    mine &&
    progress[mine.gameId] !== 'skipped' &&
    !failed.includes(mine.gameId) &&
    !played.includes(mine.gameId)
  )
    return mine.gameId;
  const previous = [...history].reverse().find((h) => h.blockId !== blockId)?.gameId;
  let game = blockGame(progress, blockId, [...played, ...(previous ? [previous] : []), ...failed]);
  // Усі інші ігри вже були: спершу будь-яка не з незарахованих, далі — будь-яка, крім щойно незарахованої.
  if (failed.includes(game)) game = blockGame(progress, blockId, failed);
  if (failed.includes(game)) game = blockGame(progress, blockId, failed.slice(-1));
  const next = [...history.filter((h) => h.blockId !== blockId), { blockId, gameId: game }].slice(
    -10,
  );
  historyInMemory.set(contextId, next);
  try {
    window.localStorage.setItem(historyKey(contextId), JSON.stringify(next));
  } catch {
    // лише пам'ять
  }
  return game;
}

/**
 * Catch і Pop Rush будуються рівно на 5 словах (Catch §2, GAME-02 §2). У блоці з меншою кількістю слів (нових у
 * черзі лишилося < 5) їх не обираємо — інакше учень ходив по колу між картками й «спершу познайомся з новими
 * словами». ERRATA E-35: сервер доповнює блок знайомими словами, тож менше п'яти буває, лише коли знайомих немає
 * (короткий список класу). Тоді «Доріжкам» (≥ 5) і Word Wheels (≥ 11) теж бракує слів — лишається Platform Jump:
 * йому досить слів блоку, а неправильні відповіді добираються.
 */
export function blockMarks(progress: GameProgress, blockSize: number): GameProgress {
  if (blockSize === 5) return progress;
  return {
    ...progress,
    'GAME-01': 'skipped',
    'GAME-02': 'skipped',
    'GAME-03': 'skipped',
    'GAME-05': 'skipped',
  };
}

/** Учень переглянув усі картки блоку (ТЗ §9.2: спершу 5 карток, потім ігри; D-37). */
export function markCardsSeen(contextId: string, blockId: string): void {
  // Пам'ять — на випадок недоступного сховища: тоді позначка живе до перезавантаження сторінки.
  seenInMemory.add(cardsKey(contextId, blockId));
  try {
    window.localStorage.setItem(cardsKey(contextId, blockId), '1');
  } catch {
    // лише пам'ять
  }
}
const seenInMemory = new Set<string>();

/** Чи відкриті ігри блоку: картки переглянуто (або вже є пройдена гра — блок почали раніше). */
export function cardsSeen(contextId: string, blockId: string): boolean {
  if (seenInMemory.has(cardsKey(contextId, blockId))) return true;
  try {
    if (window.localStorage.getItem(cardsKey(contextId, blockId)) === '1') return true;
  } catch {
    // недоступне сховище — лише пам'ять
  }
  return Object.keys(readGameProgress(contextId, blockId)).length > 0;
}

export function readGameProgress(contextId: string, blockId: string): GameProgress {
  try {
    const raw = window.localStorage.getItem(key(contextId, blockId));
    const obj = raw ? (JSON.parse(raw) as unknown) : {};
    const out: GameProgress = {};
    if (obj && typeof obj === 'object')
      for (const [id, mark] of Object.entries(obj))
        if (GAME_ORDER.includes(id as GameOrderId) && (mark === 'done' || mark === 'skipped'))
          out[id as GameOrderId] = mark;
    return out;
  } catch {
    return {};
  }
}

/** `done` не перетирається на `skipped` (гру вже пройдено — це сильніший факт). */
export function markGame(
  contextId: string,
  blockId: string,
  gameId: GameOrderId,
  mark: GameMark,
): void {
  try {
    const p = readGameProgress(contextId, blockId);
    if (p[gameId] === 'done' && mark === 'skipped') return;
    p[gameId] = mark;
    window.localStorage.setItem(key(contextId, blockId), JSON.stringify(p));
  } catch {
    // Сховище недоступне: прогрес живе лише до перезавантаження сторінки (див. шапку).
  }
}

/**
 * Рішення власника 24.11.2026 («відкрий доступ до всіх ігор»): усі п'ять ігор активного блоку відкриті одразу —
 * без черги й без обов'язкового перегляду карток (знімає обмеження D-37/D-27). Порядок у списку лишається
 * випадковим для блоку. Правило пулу ADR-0009 §5 (гра лише на словах, які учень уже бачив) не змінюється.
 */
export const ALL_GAMES_OPEN = true;

/** Чи можна грати в ігри блоку: усі відкриті (24.11) або картки вже переглянуто (D-37). */
export function gamesOpen(contextId: string, blockId: string): boolean {
  return ALL_GAMES_OPEN || cardsSeen(contextId, blockId);
}

/**
 * Номер запуску гри в блоці, збережений у браузері (як і прогрес, D-27). Рішення власника 24.11.2026 («використовуй
 * завжди різні слова»): з нього береться seed добору слів-дистракторів і відомих слів, тож кожен запуск показує інший
 * набір, а випадковість лишається детермінованою від збереженого стану (ТЗ §20.9; без Math.random).
 */
export function nextLaunchSeed(contextId: string, blockId: string, gameId: GameOrderId): string {
  const k = `ew:learn-games:launch:v1:${contextId}:${blockId}:${gameId}`;
  let n = (launchInMemory.get(k) ?? 0) + 1;
  try {
    n = Math.max(n, Number(window.localStorage.getItem(k) ?? '0') + 1);
    window.localStorage.setItem(k, String(n));
  } catch {
    // лише пам'ять
  }
  launchInMemory.set(k, n);
  return `${blockId}:${gameId}:${n}`;
}
const launchInMemory = new Map<string, number>();

let queueUnlocked = false;
/**
 * Тестовий режим прототипу без входу (/demo, тестовий сайт): усі ігри відкриті одразу, щоб кожну можна було
 * перевірити, не проходячи попередні. Продуктовий вхід цього не викликає — там діє черга (Shared §5, D-27).
 */
export function setGameQueueUnlocked(on: boolean): void {
  queueUnlocked = on;
}
/** Чи ввімкнено тестовий режим прототипу (усі ігри відкриті й доступні для гри). */
export function isGameQueueUnlocked(): boolean {
  return queueUnlocked;
}

/**
 * Статуси ігор блоку: пройдені й пропущені зберігають позначку; до перегляду карток решта `locked`;
 * далі перша без позначки в порядку `gameOrder(blockId)` — `open`, решта — `locked` (у тестовому режимі — `open`).
 */
export function gameStatuses(
  progress: GameProgress,
  blockId: string,
  cardsDone = true,
): Record<GameOrderId, GameStatus> {
  const out = {} as Record<GameOrderId, GameStatus>;
  let opened = false;
  for (const id of gameOrder(blockId)) {
    const mark = progress[id];
    if (mark) out[id] = mark;
    else if (ALL_GAMES_OPEN) out[id] = 'open';
    else if (!cardsDone) out[id] = 'locked';
    else if (!opened) {
      out[id] = 'open';
      opened = true;
    } else out[id] = queueUnlocked ? 'open' : 'locked';
  }
  return out;
}

/** Перша гра блоку без позначки (та, що зараз `open`), або null — усі пройдено чи пропущено. */
export function firstOpenGame(progress: GameProgress, blockId: string): GameOrderId | null {
  return gameOrder(blockId).find((id) => !progress[id]) ?? null;
}

/** Наступна гра після `gameId` у порядку блоку, яку ще не пройдено; null — це була остання. */
export function nextGame(
  gameId: GameOrderId,
  blockId: string,
  progress: GameProgress = {},
): GameOrderId | null {
  const order = gameOrder(blockId);
  const i = order.indexOf(gameId);
  return order.slice(i + 1).find((id) => !progress[id]) ?? null;
}

/** Помилка runtime «пакет не готовий» (Shared §3.3) — ознака, що гру для цих слів не пропонують, а не дефект. */
export function isInputNotReady(message: string): boolean {
  return /INPUT_NOT_READY|DISTRACTOR_POOL_INSUFFICIENT/.test(message);
}
