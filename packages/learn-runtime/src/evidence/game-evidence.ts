/**
 * `game-evidence-v1` — клієнтські факти взаємодії LEARN-ігор (ADR-0009 §1–§3, D-17).
 *
 * Клієнт НЕ заявляє exposure (ТЗ v1.2 §9.3, INV-006, INV-022): він збирає факти з подій гри, а qualified exposure вирішує
 * сервер за ТЗ §8.5 (stimulus завантажено, вкладка visible, ≥2 інших item або ≥20 с між exposure того самого item, …).
 *
 * Які події дають fact (ADR-0009 §2):
 * - GAME-01 Catch: раунд дійшов до ROUND_SUCCESS (`round_completed`). `led` за напрямком раунду (UA_TO_EN → `ua`,
 *   EN_TO_UA → `en`, §1). `representation` = `text` + `pictogram`, якщо в раунді зловлено правильну піктограму.
 *   Не дає: раунд із GAME_OVER, recall.
 * - GAME-02 Pop Rush: TARGET_END (`target_session_completed`) із ≥ 1 правильним tap. `led` за напрямком сесії.
 *   `representation` = `text` + `pictogram`, якщо був правильний tap по піктограмі. Не дає: сесія без правильного tap.
 * - GAME-03 Lane Runner: gate розв'язано правильною lane (`lane_runner_gate_resolved`, `correct`). `led` = `ua`
 *   (UA target веде вибір EN-форми), `representation` = `text`. Не дає: неправильна lane.
 * - GAME-04 Platform Jump: приземлення на правильну answer-platform. `led` = `ua`, `representation` = `text`.
 *   Не дає: неправильна платформа, safe/support.
 * - GAME-05 Word Wheels: SOLVED → по одному fact на кожну з 10–11 пар. `led` = `pair` (не рахується в UA-led / EN-led),
 *   `representation` = `text`. Не дає: усе до SOLVED, abandoned.
 *
 * Тлумачення (агент, 12.11.2026; інтегратору — `N-35`):
 * - `visible_throughout` = у вікні доказу (від старту раунду / сесії до події-доказу) не було жодного `suspended`.
 *   Attempt не розрізняє ручну паузу й приховану вкладку, тож будь-яка пауза рахується як «не весь час видно» — суворіше
 *   за ТЗ; сервер може відхилити такий fact причиною `not_visible`.
 * - `active_game_time_ms` = тривалість вікна доказу в активному ігровому часі (пауза не рахується, Shared §8).
 * - Поля конверта, яких гра не знає (`interaction_token`, `learn_game_session_id`, `content_version`, `assets_loaded`),
 *   додає застосунок через `completeGameExposureFact`.
 */
import type { CatchAttemptEvent } from '../games/catch/attempt';
import type { LaneRunnerEvent } from '../games/lane-runner/attempt';
import type { PlatformJumpEvent } from '../games/platform-jump/attempt';
import type { WordWheelsEvent } from '../games/word-wheels/attempt';
import type { PopRushAttemptEvent } from '../games/pop-rush/attempt';

export const GAME_EVIDENCE_VERSION = 'game-evidence-v1';
/** Shared Contract v1.0 (ERRATA E-08). */
export const SHARED_CONTRACT_VERSION = '1.0';

export type GameId = 'GAME-01' | 'GAME-02' | 'GAME-03' | 'GAME-04' | 'GAME-05';
export const GAME_SPEC_VERSIONS: Readonly<Record<GameId, string>> = {
  'GAME-01': '1.5',
  'GAME-02': '1.0',
  'GAME-03': '1.0',
  'GAME-04': '1.0',
  'GAME-05': '1.0',
};

export type ExposureLed = 'ua' | 'en' | 'pair';
export type ExposureRepresentation = 'text' | 'pictogram' | 'audio';

/** Те, що гра знає сама. */
export interface GameExposureFactDraft {
  readonly game_evidence_version: typeof GAME_EVIDENCE_VERSION;
  readonly game_id: GameId;
  readonly game_spec_version: string;
  readonly shared_contract_version: string;
  readonly attempt_id: string;
  /** round_index (Catch) або target_session_index (Pop Rush). */
  readonly source_index: number;
  readonly source_event:
    'round_success' | 'target_end' | 'gate_correct' | 'answer_landing' | 'level_solved';
  readonly learning_item_id: string;
  readonly sense_id: string;
  readonly led: ExposureLed;
  readonly representation: readonly ExposureRepresentation[];
  /** Момент події-доказу в активному часі attempt. */
  readonly occurred_at_active_ms: number;
  readonly active_game_time_ms: number;
  readonly visible_throughout: boolean;
  readonly completion: 'completed' | 'motor_fail';
}

/** Поля конверта від застосунку (ADR-0009 §1). */
export interface GameExposureEnvelope {
  readonly interaction_token: string;
  readonly learn_game_session_id: string;
  readonly content_version: string;
  /** Усі assets стимулу (шрифт, піктограми) завантажені до показу. */
  readonly assets_loaded: boolean;
}

export type GameExposureFact = GameExposureFactDraft & GameExposureEnvelope;

export function completeGameExposureFact(
  draft: GameExposureFactDraft,
  envelope: GameExposureEnvelope,
): GameExposureFact {
  return { ...draft, ...envelope };
}

const ledOf = (direction: 'UA_TO_EN' | 'EN_TO_UA'): ExposureLed =>
  direction === 'UA_TO_EN' ? 'ua' : 'en';

const base = (
  game_id: GameId,
  attempt_id: string,
): Pick<
  GameExposureFactDraft,
  | 'game_evidence_version'
  | 'game_id'
  | 'game_spec_version'
  | 'shared_contract_version'
  | 'attempt_id'
  | 'completion'
> => ({
  game_evidence_version: GAME_EVIDENCE_VERSION,
  game_id,
  game_spec_version: GAME_SPEC_VERSIONS[game_id],
  shared_contract_version: SHARED_CONTRACT_VERSION,
  attempt_id,
  completion: 'completed',
});

interface Window {
  readonly index: number;
  readonly learning_item_id: string;
  readonly sense_id: string;
  readonly led: ExposureLed;
  readonly startedAt: number;
  suspended: boolean;
  pictogram: boolean;
}

/** Збирач фактів Catch. Годувати всіма подіями `CatchAttempt.frame()` / `drainEvents()` по порядку. */
export class CatchEvidenceCollector {
  private window: Window | null = null;
  private readonly modality = new Map<string, string>();
  private readonly facts: GameExposureFactDraft[] = [];

  constructor(private readonly attemptId: string) {}

  push(events: readonly CatchAttemptEvent[]): GameExposureFactDraft[] {
    const out: GameExposureFactDraft[] = [];
    for (const e of events) {
      switch (e.type) {
        case 'round_started':
          this.window = {
            index: e.round_index,
            learning_item_id: e.learning_item_id,
            sense_id: e.sense_id,
            led: ledOf(e.direction),
            startedAt: e.at,
            suspended: false,
            pictogram: false,
          };
          this.modality.clear();
          break;
        case 'object_spawned':
          this.modality.set(e.object.object_id, e.object.modality);
          break;
        case 'object_caught':
          if (
            this.window &&
            e.outcome === 'correct' &&
            this.modality.get(e.object_id) === 'pictogram'
          )
            this.window.pictogram = true;
          break;
        case 'suspended':
          if (this.window) this.window.suspended = true;
          break;
        case 'round_completed': {
          // round_completed емітиться лише для ROUND_SUCCESS (GAME_OVER → catch_attempt_failed).
          const w = this.window;
          if (!w || w.index !== e.round_index) break;
          out.push({
            ...base('GAME-01', this.attemptId),
            source_index: w.index,
            source_event: 'round_success',
            learning_item_id: w.learning_item_id,
            sense_id: w.sense_id,
            led: w.led,
            representation: w.pictogram ? ['text', 'pictogram'] : ['text'],
            occurred_at_active_ms: e.at,
            active_game_time_ms: e.at - w.startedAt,
            visible_throughout: !w.suspended,
          });
          this.window = null;
          break;
        }
        default:
          break;
      }
    }
    this.facts.push(...out);
    return out;
  }

  get all(): readonly GameExposureFactDraft[] {
    return this.facts;
  }
}

/** Збирач фактів Pop Rush. Годувати всіма подіями `PopRushAttempt.frame()` / `drainEvents()` по порядку. */
export class PopRushEvidenceCollector {
  private window: Window | null = null;
  private correctTaps = 0;
  private readonly facts: GameExposureFactDraft[] = [];
  private readonly sessions = new Map<
    number,
    { learning_item_id: string; sense_id: string; led: ExposureLed }
  >();

  constructor(private readonly attemptId: string) {}

  push(events: readonly PopRushAttemptEvent[]): GameExposureFactDraft[] {
    const out: GameExposureFactDraft[] = [];
    for (const e of events) {
      switch (e.type) {
        case 'pop_target_preview_started':
          this.sessions.set(e.target_session_index, {
            learning_item_id: e.learning_item_id,
            sense_id: e.sense_id,
            led: ledOf(e.direction),
          });
          break;
        case 'pop_target_session_started': {
          const s = this.sessions.get(e.target_session_index);
          if (!s) break;
          this.window = {
            index: e.target_session_index,
            ...s,
            startedAt: e.at,
            suspended: false,
            pictogram: false,
          };
          this.correctTaps = 0;
          break;
        }
        case 'object_tapped':
          if (this.window && e.correct) {
            this.correctTaps++;
            if (e.object.modality === 'pictogram') this.window.pictogram = true;
          }
          break;
        case 'suspended':
          if (this.window) this.window.suspended = true;
          break;
        case 'target_session_completed': {
          const w = this.window;
          this.window = null;
          // ADR-0009 §2: лише сесія з ≥ 1 правильним tap.
          if (!w || w.index !== e.target_session_index || this.correctTaps < 1) break;
          out.push({
            ...base('GAME-02', this.attemptId),
            source_index: w.index,
            source_event: 'target_end',
            learning_item_id: w.learning_item_id,
            sense_id: w.sense_id,
            led: w.led,
            representation: w.pictogram ? ['text', 'pictogram'] : ['text'],
            occurred_at_active_ms: e.at,
            active_game_time_ms: e.active_elapsed_ms,
            visible_throughout: !w.suspended,
          });
          break;
        }
        default:
          break;
      }
    }
    this.facts.push(...out);
    return out;
  }

  get all(): readonly GameExposureFactDraft[] {
    return this.facts;
  }
}

/** Збирач фактів Lane Runner. Годувати всіма подіями `LaneRunnerAttempt.frame()` / `drainEvents()` по порядку. */
export class LaneRunnerEvidenceCollector {
  private readonly spawnedAt = new Map<string, number>();
  private readonly suspendedGates = new Set<string>();
  private readonly facts: GameExposureFactDraft[] = [];

  constructor(private readonly attemptId: string) {}

  push(events: readonly LaneRunnerEvent[]): GameExposureFactDraft[] {
    const out: GameExposureFactDraft[] = [];
    for (const e of events) {
      if (e.type === 'lane_runner_gate_spawned') this.spawnedAt.set(e.gate.gate_id, e.at);
      else if (e.type === 'suspended') {
        // Пауза зачіпає всі ще не розв'язані gate (вікно доказу — від spawn до crossing).
        for (const id of this.spawnedAt.keys()) this.suspendedGates.add(id);
      } else if (e.type === 'lane_runner_gate_resolved') {
        const start = this.spawnedAt.get(e.gate_id);
        this.spawnedAt.delete(e.gate_id);
        if (!e.correct || start === undefined) continue;
        out.push({
          ...base('GAME-03', this.attemptId),
          source_index: Number(e.gate_id.replace(/\D+/g, '')),
          source_event: 'gate_correct',
          learning_item_id: e.learning_item_id,
          sense_id: e.sense_id,
          led: 'ua',
          representation: ['text'],
          occurred_at_active_ms: e.at,
          active_game_time_ms: e.at - start,
          visible_throughout: !this.suspendedGates.has(e.gate_id),
        });
      }
    }
    this.facts.push(...out);
    return out;
  }

  get all(): readonly GameExposureFactDraft[] {
    return this.facts;
  }
}

/** Збирач фактів Platform Jump. Годувати всіма подіями `PlatformJumpAttempt.frame()` / `drainEvents()` по порядку. */
export class PlatformJumpEvidenceCollector {
  private stageStart = 0;
  private suspended = false;
  private readonly facts: GameExposureFactDraft[] = [];

  constructor(private readonly attemptId: string) {}

  push(events: readonly PlatformJumpEvent[]): GameExposureFactDraft[] {
    const out: GameExposureFactDraft[] = [];
    for (const e of events) {
      if (e.type === 'platform_jump_stage_presented') {
        this.stageStart = e.at;
        this.suspended = false;
      } else if (e.type === 'suspended') this.suspended = true;
      else if (e.type === 'platform_jump_answer_resolved' && e.correct) {
        out.push({
          ...base('GAME-04', this.attemptId),
          source_index: e.score,
          source_event: 'answer_landing',
          learning_item_id: e.learning_item_id,
          sense_id: e.target_sense_id,
          led: 'ua',
          representation: ['text'],
          occurred_at_active_ms: e.at,
          active_game_time_ms: e.at - this.stageStart,
          visible_throughout: !this.suspended,
        });
      }
    }
    this.facts.push(...out);
    return out;
  }

  get all(): readonly GameExposureFactDraft[] {
    return this.facts;
  }
}

/** Збирач фактів Word Wheels. Годувати всіма подіями `WordWheelsAttempt.frame()` / `drainEvents()`. */
export class WordWheelsEvidenceCollector {
  private suspended = false;
  private readonly facts: GameExposureFactDraft[] = [];

  constructor(private readonly attemptId: string) {}

  push(events: readonly WordWheelsEvent[]): GameExposureFactDraft[] {
    const out: GameExposureFactDraft[] = [];
    for (const e of events) {
      if (e.type === 'suspended') this.suspended = true;
      else if (e.type === 'game05_level_solved') {
        for (const p of e.pairs)
          out.push({
            ...base('GAME-05', this.attemptId),
            source_index: p.pair_index,
            source_event: 'level_solved',
            learning_item_id: p.learning_item_id,
            sense_id: p.sense_id,
            led: 'pair',
            representation: ['text'],
            occurred_at_active_ms: e.at,
            active_game_time_ms: e.active_duration_ms,
            visible_throughout: !this.suspended,
          });
      }
    }
    this.facts.push(...out);
    return out;
  }

  get all(): readonly GameExposureFactDraft[] {
    return this.facts;
  }
}

/** Розбивка фактів за item: скільки `ua` / `en` / `pair` і в яких іграх (для тестів зрізу D-18; рішення — на сервері). */
export function summarizeExposureFacts(
  facts: readonly GameExposureFactDraft[],
): Map<string, { ua: number; en: number; pair: number; games: Set<GameId>; pictogram: number }> {
  const out = new Map<
    string,
    { ua: number; en: number; pair: number; games: Set<GameId>; pictogram: number }
  >();
  for (const f of facts) {
    const s = out.get(f.learning_item_id) ?? {
      ua: 0,
      en: 0,
      pair: 0,
      games: new Set<GameId>(),
      pictogram: 0,
    };
    s[f.led]++;
    s.games.add(f.game_id);
    if (f.representation.includes('pictogram')) s.pictogram++;
    out.set(f.learning_item_id, s);
  }
  return out;
}
