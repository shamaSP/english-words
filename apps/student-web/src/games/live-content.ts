/**
 * Пакет слів із сервера (`GET /api/v1/contexts/{id}/game-input`, чернетка game-input-v1, CONFLICTS N-26) → вхід кожної гри.
 * Лише розкладка контенту: жодних рішень про засвоєння (LEARN ≠ TEST, ТЗ §22). Порядок пакета детермінований
 * сервером; `rotatePools` перемішує відомі й не введені слова від seed запуску (рішення власника 24.11: щоразу інші
 * слова), а перемішування раунду робить runtime гри зі свого seed. Слова активного блоку не змінюються.
 *
 * Правила пулів (специфікації ігор; game-input-v1 — чернетка, див. HANDOFF_learn_games):
 * - Цілі — лише слова, які учень уже бачив: активний блок, інші введені сьогодні (`new_today_items`) і введені раніше
 *   (`known_items`). Ще не введені слова (`extra_items`) бувають тільки дистракторами (Shared §4).
 * - Catch / Pop Rush: цілі — рівно 5 слів активного блоку (Catch §2, GAME-02 §2); дистрактори й recall — `extra_items`
 *   (Catch §10.1: recall-дистрактори «поза поточною сесією»).
 * - Короткий список класу (ERRATA E-35): `filler_items` — слова бази поза списком, теж лише неправильні варіанти.
 * - Lane Runner: new_today (блок + інші введені сьогодні) + known (GAME-03 §2.1); пул ≥ 5 (ADR-0009 §5), без добору.
 * - Platform Jump: те саме (GAME-04 §2: eligible items від оркестратора); wrong-відповідь — інше справжнє слово пулу.
 * - Word Wheels: блок + введені сьогодні + review-eligible (known) (GAME-05 §2); потрібно 10–11 пар. Якщо введених
 *   слів менше, гра недоступна — не-введені слова не стають навчальними парами.
 * - Lane Runner: пастки лише з `lane_runner_typos` — сервер відсіяв справжні англійські слова (рішення власника 13.11).
 * - Піктограма й озвучка слова — з `media` пакета (ТЗ §6.5); без медіа слово показується текстом (ТЗ §6.6).
 */
import type { GameInputItem, GameInputPackage } from '@ew/contracts/learning';
import type { GameContentItem, LaneRunnerItem } from '@ew/learn-runtime';
import type { CatchContent } from './catch/CatchDemo';
import type { LaneRunnerContent } from './lane-runner/LaneRunnerDemo';
import type { PopRushContent } from './pop-rush/PopRushDemo';
import { rng } from '../student/games-progress';

/** Мінімум слів, які учень уже бачив, щоб гра мала сенс (ADR-0009 §5; GAME-05 §2: 10–11 контактів). */
export const LIVE_POOL_MIN = { laneRunner: 5, platformJump: 5, wordWheels: 11 } as const;

export function toContentItem(i: GameInputItem): GameContentItem {
  return {
    learning_item_id: i.learning_item_id,
    // App E: sense_id nullable; без sense — ідентичність лише за item (N-35, Shared §4 вимагає sense).
    sense_id: i.sense_id ?? i.learning_item_id,
    english_display_form: i.english_form,
    ukrainian_display_form: i.ukrainian_meaning,
    accepted_forms: i.accepted_answers,
    // Медіа — URL статики за хешем (ADR-0005); без медіа канал недоступний (ТЗ §6.6).
    pictogram_id: i.media.image_url,
    audio_asset_id: i.media.audio_en_url,
  };
}

export type LiveContentProblem = 'no_block' | 'block_size';

/**
 * Чи можна грати. Блок — до 5 слів; менше буває, коли нових слів у черзі лишилося < 5 — тоді підходять лише ігри з
 * пулом (`blockMarks`), а Catch і Pop Rush (рівно 5 цілей) — ні.
 */
export function liveProblem(pkg: GameInputPackage, needsFive = true): LiveContentProblem | null {
  if (!pkg.block_id || pkg.block_items.length === 0) return 'no_block';
  if (pkg.block_items.length > 5 || (needsFive && pkg.block_items.length !== 5))
    return 'block_size';
  return null;
}

/** Слова, які учень уже бачив, у порядку пріоритету: активний блок → інші сьогоднішні → відомі (новіші першими). */
function seenWords(
  pkg: GameInputPackage,
): { item: GameInputItem; bucket: 'new_today' | 'known' }[] {
  const out: { item: GameInputItem; bucket: 'new_today' | 'known' }[] = [];
  const ids = new Set<string>();
  const add = (list: readonly GameInputItem[], bucket: 'new_today' | 'known') => {
    for (const item of list)
      if (!ids.has(item.learning_item_id)) {
        ids.add(item.learning_item_id);
        out.push({ item, bucket });
      }
  };
  add(pkg.block_items, 'new_today');
  add(pkg.new_today_items, 'new_today');
  add(pkg.known_items, 'known');
  return out;
}

/**
 * Лише тестовий режим прототипу без входу: добрати до пулу ще не введені слова (як «відомі»), щоб гру, якій бракує
 * слів учня (Word Wheels: 10–11 пар, GAME-05 §2), можна було відкрити й перевірити вже на першому блоці.
 * У продукті не використовується: там не введені слова навчальними цілями не стають (ADR-0009 §5).
 */
export function withTestTopUp(pkg: GameInputPackage, min: number): GameInputPackage {
  const missing = min - seenWords(pkg).length;
  if (missing <= 0) return pkg;
  return { ...pkg, known_items: [...pkg.known_items, ...pkg.extra_items.slice(0, missing + 2)] };
}

/**
 * Word Wheels: розкладка бере 10–11 пар, а слово з тим самим перекладом чи задовгий підпис відпадає (GAME-05 §2).
 * Запас у 2 слова — щоб гру, яку вже обрано блоку, не довелося відхиляти «Ця гра сьогодні не підходить».
 */
export const WORD_WHEELS_POOL_TARGET = LIVE_POOL_MIN.wordWheels + 2;

function shuffled<T>(list: readonly T[], next: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/**
 * Рішення власника 24.11.2026 («використовуй завжди різні слова»): кожен запуск гри бере інші дистрактори
 * (`extra_items`) і інші відомі слова (`known_items`) — порядок цих пулів перемішується від seed запуску
 * (`nextLaunchSeed`, детермінований від збереженого стану, ТЗ §20.9). Цілі — ті самі 5 слів блоку (Catch §2,
 * GAME-02 §2); бакети слів не змінюються, тож не введені слова й далі лише дистрактори (Shared §4, ADR-0009 §5).
 */
export function rotatePools(pkg: GameInputPackage, seed: string): GameInputPackage {
  const next = rng(`game-words:${seed}`);
  return {
    ...pkg,
    known_items: shuffled(pkg.known_items, next),
    extra_items: shuffled(pkg.extra_items, next),
    filler_items: shuffled(pkg.filler_items, next),
  };
}

/** Скільки слів, які учень уже бачив, є в пакеті — для повідомлення «гра відкриється пізніше». */
export function seenWordCount(pkg: GameInputPackage): number {
  return seenWords(pkg).length;
}

/** Усі неправильні варіанти: спершу ще не введені слова списку, далі — добрані поза ним (E-35). */
export function wrongOptions(pkg: GameInputPackage): GameInputItem[] {
  return [...pkg.extra_items, ...pkg.filler_items];
}

export function catchContent(pkg: GameInputPackage): CatchContent {
  const extra = wrongOptions(pkg).map(toContentItem);
  return {
    targets: pkg.block_items.map(toContentItem),
    gameplayDistractors: extra.slice(0, 8),
    recallDistractors: extra.slice(8, 20),
  };
}

export function popRushContent(pkg: GameInputPackage): PopRushContent {
  return catchContent(pkg);
}

export function laneRunnerContent(pkg: GameInputPackage): LaneRunnerContent {
  // GAME-03 §2.1: (A) known + (B) new_today; добору з не-введених слів немає.
  const items: LaneRunnerItem[] = seenWords(pkg).map(({ item, bucket }) => ({
    ...toContentItem(item),
    source_bucket: bucket,
  }));
  // Semantic safety (GAME-03 §3, §13): сервер перевірив пастки англійським словником і віддав лише не-слова
  // (`lane_runner_typos`). Fail-closed: будь-яка форма поза цим переліком вважається справжнім словом.
  const safe = new Set<string>();
  for (const i of [
    ...pkg.block_items,
    ...pkg.new_today_items,
    ...pkg.known_items,
    ...pkg.extra_items,
  ])
    for (const t of i.lane_runner_typos) safe.add(t.toLowerCase());
  return { items, isRealWord: (w) => !safe.has(w.toLowerCase()) };
}

export function platformJumpItems(pkg: GameInputPackage): GameContentItem[] {
  return seenWords(pkg).map(({ item }) => toContentItem(item));
}

/**
 * E-35: коли слів учня менше за мінімум гри, неправильні відповіді добираються з `wrongOptions`; питають і далі лише
 * про слова учня. Якщо слів досить — порожньо, гра як раніше.
 */
export function platformJumpDistractors(pkg: GameInputPackage): GameContentItem[] {
  return seenWords(pkg).length < LIVE_POOL_MIN.platformJump
    ? wrongOptions(pkg).map(toContentItem)
    : [];
}

/**
 * D-35: слова з помилкою для Platform Jump — ті самі пастки, що сервер перевірив словником для Lane Runner
 * (`lane_runner_typos`, D-26: лише форми, яких немає серед справжніх англійських слів).
 */
export function platformJumpMisspellings(
  pkg: GameInputPackage,
): (item: GameContentItem) => readonly string[] {
  const byId = new Map<string, readonly string[]>();
  for (const i of [
    ...pkg.block_items,
    ...pkg.new_today_items,
    ...pkg.known_items,
    ...pkg.extra_items,
  ])
    byId.set(i.learning_item_id, i.lane_runner_typos);
  return (item) => byId.get(item.learning_item_id) ?? [];
}

/** GAME-05 §2: пріоритет — активний блок, далі сьогоднішні, далі review-eligible. Runtime бере перші 10–11. */
export function wordWheelsItems(pkg: GameInputPackage): GameContentItem[] {
  return seenWords(pkg).map(({ item }) => toContentItem(item));
}
