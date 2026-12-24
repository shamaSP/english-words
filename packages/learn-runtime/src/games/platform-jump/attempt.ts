/**
 * GAME-04 Platform Jump — спроба: маршрут, фізика, landing sweep, камера, answer resolve, DEAD_FALL, GAME OVER.
 *
 * Джерела: GAME-04 Platform Jump Spec v1.0 §1 (без auto-jump), §2 (UA target, 2 відповіді: correct + реальне слово-
 * дистрактор, без typo; без повтору target), §3 (←/→ з інерцією, стрибок лише grounded, фіксована сила, air control),
 * §4 (сцена, розміри), §5 / §5.1 (маршрут support → safe +72 → answers +142; reference segment 8 етапів), §6 (фізика),
 * §6.1 (порядок інтеграції), §6.2 (landing лише на спуску, sweep, найвища поверхня), §7 (камера monotonic-up,
 * alpha = 1 − exp(−4.2·dt)), §8 (resolve), §9 (GAME OVER за порогом screenY > WORLD_H + 28), §10 (стани), §11 (PRNG
 * лише для контенту й сторони), §12 (події), §15 (константи); ADR-0009 §2 (fact на правильне приземлення, `led = ua`),
 * §4 (outcome), §5 (pool ≥ 5), §7 (домени `content_order`, `side_assignment`).
 *
 * Координати світу — «вгору додатні» (§6.2). y платформи = її верхня поверхня (як у затвердженому прототипі v9: при
 * landing player.y = platform.y); x — центр. Екранний y = SCREEN_ANCHOR − (worldY − cameraY).
 *
 * D-35 / ERRATA E-17 (власник 18.11.2026: «в грі з стрибками потрібно продумати ускладнення щоб було 3 слова, слова з
 * помилками… покращити композицію платформ щоб слова не були на одному рівні»), замінює §2, §4, §5.1, §15 v1.0:
 * - на кожному етапі 3 платформи-відповіді: correct, те саме слово з помилкою (`typo-ruleset-v1`, лише форми, які
 *   сервер перевірив словником як не-слова — `misspellings`, як пастки Lane Runner D-26) і реальне слово-дистрактор;
 *   без безпечної помилки — два реальні дистрактори; якщо й їх бракує — третя платформа на етапі не з'являється;
 * - `pj-route-v2`: три відповіді на різних висотах (+52…+78 LU над safe, візерунок змінюється від етапу до етапу),
 *   safe кожні +120 LU. Досяжність доведено симуляцією фізики (test/platform-jump.test.ts): з safe — кожна відповідь,
 *   з кожної відповіді — наступна safe; support → відповідь напряму (≥ +122 LU) і відповідь → відповіді наступного
 *   етапу (≥ +94 LU) — недосяжні (max 87.1 LU).
 *
 * Тлумачення агента (13.11.2026, N-35):
 * - `pj-route-v1`: reference segment §5.1, що повторюється вгору зі зсувом +1136 LU на кожні 8 етапів (§5.1 дозволяє
 *   «versioned route segments»; reachability та сама, бо геометрія та сама; перехід 8 → 9 — теж +72 LU). Старт —
 *   support (195, 0), ширина 132 (як у v9).
 * - DEAD_FALL: після wrong landing платформа одразу виходить із collision set (collapse), player падає з vy = −40 LU/s
 *   (як у v9; спец лише каже «collapse + fall»).
 * - Answer label має вміщуватися в 120 LU із внутрішнім відступом 8 LU з кожного боку (≤ 104 LU тексту, §4.1 «no wrap/crop»).
 * - Ціль: рівномірно з pool, крім попередньої UA-форми (якщо pool дозволяє); дистрактор — рівномірно з semantic-safe
 *   інших item pool (Shared §4, `text_en`); сторона correct — `side_assignment.bounded(2)`.
 */
import { ActiveGameClock } from '../../clock/active-clock';
import { isEligibleDistractor, normalizeForm, type GameContentItem } from '../../content/preflight';
import { PRNG_ALGORITHM_VERSION, type Pcg32 } from '../../prng/pcg32';
import { createDomainRng } from '../../prng/seed';
import { isValidTypoDistractor } from '../lane-runner/typo';

export const PLATFORM_JUMP_ROUTE_VERSION = 'pj-route-v3';
export const PLATFORM_JUMP_RULESET_VERSION = 'platform-jump-ruleset-v3';

/** §15. */
export const PLATFORM_JUMP_V1 = {
  sceneWidth: 390,
  sceneHeight: 620,
  worldH: 476,
  screenAnchor: 380,
  playerW: 34,
  playerH: 40,
  answerW: 120,
  safeW: 84,
  startW: 132,
  platformH: 30,
  gravity: 1800,
  jumpV: 560,
  groundAccel: 1750,
  airAccel: 1550,
  maxVx: 245,
  groundDrag: 0.8,
  airDrag: 0.995,
  cameraRate: 4.2,
  cameraLead: 155,
  failScreenY: 476 + 28,
  answerFontSize: 16,
  /** Тлумачення агента: 8 LU внутрішнього відступу з кожного боку. */
  maxAnswerTextWidth: 104,
  // D-30 (15.11.2026): 3 замість стартових 5 (ADR-0009 §5 — версіонований параметр). У першому блоці нового учня
  // лише 5 слів, і одне непридатне слово (напр. «boy»: безпечних пасток немає) закривало гру для всього блоку.
  minPool: 3,
  deadFallVy: -40,
  /**
   * D-36 (власник 18.11.2026: «встановити фінал до якого потрібно дійти щоб закінчити гру»): фініш після 10
   * правильних стрибків (кожне слово пулу ≥ 2 рази при пулі 5). Остання правильна платформа — фінішна.
   */
  finishCorrect: 10,
  /**
   * Власник 19.11.2026: «додай 3 життя щоб не так швидко програвати, кінець гри коли втратив 3 рази». Неправильна
   * платформа чи падіння забирає життя; персонаж стає на safe поточного етапу, етап показується наново (нове слово й
   * платформи); GAME OVER — коли життя скінчились.
   */
  lives: 3,
} as const;

/**
 * D-35 + доповнення власника 18.11.2026 22:41 («в стрибках рівень складності має збільшуватися від висоти»):
 * маршрут `pj-route-v3` — 10 етапів до фінішу (D-36), три рівні складності за висотою.
 *
 * | Етапи | Рівень | Відповіді | Висоти над safe | Safe |
 * |---|---|---|---|---|
 * | 1–3  | легко | 2: correct + реальне слово (третя платформа прихована) | +54…+64 | 84 LU |
 * | 4–6  | середньо | 3: + слово з 2 помилками (легше помітити) | +56…+74 | 76 LU |
 * | 7–10 | складно | 3: + слово з 1 помилкою; реальне слово схоже за довжиною | +56…+78 | 64 LU |
 *
 * Safe етапу k — на висоті 72 + 120·k; центри відповідей ≈ 60…325 з кроком ≥ 130 LU (ширина 120). Після 10-го етапу
 * (лише без фінішу, у тестах) повторюються етапи 7–10.
 */
export interface PlatformJumpTier {
  readonly tier: 1 | 2 | 3;
  /** Скільки відповідей на етапі. */
  readonly answers: 2 | 3;
  /** Яке слово з помилкою бажане: скільки літер змінено (менше — важче помітити). */
  readonly typoLetters: 1 | 2 | null;
  /** Реальне слово-дистрактор схожої довжини (|Δ| ≤ 1), якщо таке є. */
  readonly similarDistractor: boolean;
}
const TIERS: readonly PlatformJumpTier[] = [
  { tier: 1, answers: 2, typoLetters: null, similarDistractor: false },
  { tier: 2, answers: 3, typoLetters: 2, similarDistractor: false },
  { tier: 3, answers: 3, typoLetters: 1, similarDistractor: true },
];

const ROUTE: readonly {
  tier: 1 | 2 | 3;
  safeX: number;
  safeW: number;
  answers: readonly (readonly [number, number])[];
}[] = [
  {
    tier: 1,
    safeX: 195,
    safeW: 84,
    answers: [
      [65, 56],
      [195, 62],
      [325, 58],
    ],
  },
  {
    tier: 1,
    safeX: 190,
    safeW: 84,
    answers: [
      [62, 60],
      [192, 54],
      [322, 64],
    ],
  },
  {
    tier: 1,
    safeX: 200,
    safeW: 84,
    answers: [
      [65, 58],
      [195, 64],
      [325, 55],
    ],
  },
  {
    tier: 2,
    safeX: 185,
    safeW: 76,
    answers: [
      [62, 66],
      [192, 56],
      [322, 70],
    ],
  },
  {
    tier: 2,
    safeX: 205,
    safeW: 76,
    answers: [
      [60, 58],
      [190, 74],
      [320, 64],
    ],
  },
  {
    tier: 2,
    safeX: 190,
    safeW: 76,
    answers: [
      [65, 72],
      [195, 60],
      [325, 68],
    ],
  },
  {
    tier: 3,
    safeX: 210,
    safeW: 64,
    answers: [
      [62, 78],
      [192, 62],
      [322, 72],
    ],
  },
  {
    tier: 3,
    safeX: 180,
    safeW: 64,
    answers: [
      [60, 64],
      [190, 78],
      [320, 56],
    ],
  },
  {
    tier: 3,
    safeX: 205,
    safeW: 64,
    answers: [
      [65, 76],
      [195, 58],
      [325, 70],
    ],
  },
  {
    tier: 3,
    safeX: 185,
    safeW: 64,
    answers: [
      [62, 60],
      [192, 78],
      [322, 70],
    ],
  },
];
/** Після останнього етапу маршрут повторює етапи 7–10 (індекси 6…9). */
const REPEAT_FROM = 6;
const routeAt = (k: number) =>
  ROUTE[k < ROUTE.length ? k : REPEAT_FROM + ((k - REPEAT_FROM) % (ROUTE.length - REPEAT_FROM))]!;

/** Скільки літер відрізняються у формах однакової довжини. */
function changedLetters(a: string, b: string): number {
  let n = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) n++;
  return n + Math.abs(a.length - b.length);
}

/** Рівень складності етапу k (0-based). */
export function stageTier(k: number): PlatformJumpTier {
  return TIERS[routeAt(k).tier - 1]!;
}

/** Перша safe над стартовою опорою (як у v1, +72 LU). */
const FIRST_SAFE_Y = 72;
/** Підйом між safe сусідніх етапів. */
const STAGE_RISE = 120;
export const PLATFORM_JUMP_ANSWER_COUNT = 3;

export type PlatformType = 'support' | 'safe' | 'answer';
export type AnswerRole = 'correct' | 'wrong' | 'neutral';

export interface JumpPlatform {
  readonly platform_id: string;
  readonly type: PlatformType;
  /** -1 — стартова опора. */
  readonly stage_index: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  role: AnswerRole;
  label: string | null;
  collapsed: boolean;
  /** D-35: третя відповідь, для якої на цьому етапі немає безпечного варіанта, — не показується й не тримає. */
  hidden: boolean;
  feedback: 'correct' | 'wrong' | null;
}

/**
 * D-49 (власник 27.11.2026: «ігри… мають бути безкінечними і фіксувати рекорди, наприклад стрибок висоту до якої
 * допригав»): у розділі «Ігри» підйом без фінішу. Після 10-го етапу кожні 10 етапів safe-платформи вужчі (−6,25 % за
 * рівень, до −25 %), а відповіді вищі (+2 LU за рівень, разом не більше +4 LU: найвища відповідь — 82 LU над safe, запас
 * до MAX_JUMP_HEIGHT ≈ 87 LU; три висоти етапу лишаються різними).
 */
export const PLATFORM_JUMP_ENDLESS = {
  levelEvery: 10,
  safeShrinkPerLevel: 0.0625,
  minSafeFactor: 0.75,
  riseExtraPerLevel: 2,
  maxRiseExtra: 4,
} as const;

/** Рівень безкінечного підйому для етапу k (0 — перші 10 етапів). */
export function endlessLevel(k: number): number {
  return Math.max(0, Math.floor(k / PLATFORM_JUMP_ENDLESS.levelEvery));
}

/** Геометрія етапу k (0-based) маршруту `pj-route-v3`; `endless` — D-49. */
export function routeStage(
  k: number,
  endless = false,
): {
  safe: [number, number];
  safeW: number;
  answers: [number, number][];
} {
  const seg = routeAt(k);
  const y = FIRST_SAFE_Y + STAGE_RISE * k;
  const E = PLATFORM_JUMP_ENDLESS;
  const level = endless ? endlessLevel(k) : 0;
  const safeW = Math.round(seg.safeW * Math.max(E.minSafeFactor, 1 - E.safeShrinkPerLevel * level));
  const extra = Math.min(E.maxRiseExtra, E.riseExtraPerLevel * level);
  const rise = (dy: number) => dy + extra;
  return {
    safe: [seg.safeX, y],
    safeW,
    answers: seg.answers.map(([x, dy]) => [x, y + rise(dy)] as [number, number]),
  };
}

/** §5: max height = v²/2g ≈ 87.1 LU. */
export const MAX_JUMP_HEIGHT = PLATFORM_JUMP_V1.jumpV ** 2 / (2 * PLATFORM_JUMP_V1.gravity);

export type PlatformJumpPhase = 'ACTIVE' | 'DEAD_FALL' | 'GAME_OVER' | 'ABANDONED';
export type PlatformJumpFailReason = 'wrong_answer' | 'missed_support' | 'walked_off';

export type PlatformJumpEvent =
  | {
      readonly type: 'platform_jump_attempt_started';
      readonly at: number;
      readonly attempt_id: string;
      readonly attempt_index: number;
      readonly rng_seed: string;
      readonly prng_algorithm_version: string;
      readonly route_version: string;
      readonly ruleset_version: string;
      readonly pool_size: number;
    }
  | { readonly type: 'phase_changed'; readonly at: number; readonly phase: PlatformJumpPhase }
  | {
      readonly type: 'platform_jump_stage_presented';
      readonly at: number;
      readonly stage_index: number;
      /** Рівень складності за висотою (1 легко … 3 складно). */
      readonly difficulty_tier: 1 | 2 | 3;
      readonly target_learning_item_id: string;
      readonly target_sense_id: string;
      readonly target_ua: string;
      readonly correct_display: string;
      /** Реальне слово-дистрактор (перше). */
      readonly distractor_learning_item_id: string;
      readonly distractor_sense_id: string;
      /** D-35: друге неправильне — слово з помилкою (`misspelling`) або ще один реальний дистрактор; null — немає. */
      readonly misspelling: string | null;
      readonly distractor2_learning_item_id: string | null;
      /** Усі підписи відповідей у порядку платформ (зліва направо). */
      readonly answer_labels: readonly (string | null)[];
      readonly correct_platform_id: string;
      readonly safe_platform_id: string;
    }
  | {
      readonly type: 'platform_jump_jump_started';
      readonly at: number;
      readonly support_platform_id: string;
      readonly player_x: number;
      readonly vx: number;
      readonly stage_index: number;
    }
  | {
      readonly type: 'platform_jump_platform_landed';
      readonly at: number;
      readonly platform_id: string;
      readonly platform_type: PlatformType;
      readonly role: AnswerRole;
      readonly player_x_at_landing: number;
      readonly stage_index: number;
    }
  | {
      readonly type: 'platform_jump_answer_resolved';
      readonly at: number;
      readonly learning_item_id: string;
      readonly target_sense_id: string;
      readonly correct: boolean;
      readonly selected_platform_id: string;
      readonly correct_platform_id: string;
      readonly height_lu: number;
      readonly score: number;
    }
  | {
      readonly type: 'platform_jump_fall_started';
      readonly at: number;
      readonly reason: PlatformJumpFailReason;
      readonly player_x: number;
      readonly player_y: number;
      readonly support_platform_id: string;
    }
  | {
      /** Власник 19.11: втрачено життя, персонаж знову на safe етапу. */
      readonly type: 'platform_jump_life_lost';
      readonly at: number;
      readonly reason: PlatformJumpFailReason;
      readonly lives_left: number;
      readonly stage_index: number;
    }
  | {
      readonly type: 'platform_jump_game_over';
      readonly at: number;
      readonly final_height_lu: number;
      readonly correct_answer_count: number;
      /** null — дійшов до фінішу (D-36). */
      readonly fail_reason: PlatformJumpFailReason | null;
      /** D-36: дійшов до фінішу. */
      readonly finished: boolean;
      readonly attempt_duration_active_ms: number;
      /** ADR-0009 §4. */
      readonly outcome: 'completed' | 'failed';
      readonly failure_reason: 'no_progress' | null;
    }
  | {
      readonly type: 'platform_jump_abandoned';
      readonly at: number;
      readonly failure_reason: string;
    }
  | {
      readonly type: 'suspended';
      readonly at: number;
      readonly reason: 'PAUSED' | 'VIEWPORT_BLOCKED';
    }
  | { readonly type: 'resumed'; readonly at: number };

export interface PlatformJumpInput {
  readonly attempt_id: string;
  readonly attempt_index: number;
  readonly rng_seed: string;
  /** Пул за ADR-0009 §5 (відомі + нові за сьогодні). */
  readonly items: readonly GameContentItem[];
  /**
   * ERRATA E-35: слова лише для неправильних відповідей, коли пул учня замалий (короткий список класу). Ціллю не
   * стають. Без них вибір і послідовність RNG — як раніше.
   */
  readonly distractorItems?: readonly GameContentItem[];
  /** Ширина EN-тексту Inter Regular 16 LU. */
  readonly measureAnswerText: (text: string) => number;
  /** Чи вміщується UA target у card одним рядком. */
  readonly fitsTargetCard: (text: string) => boolean;
  /**
   * D-35: безпечні «слова з помилкою» для item (`typo-ruleset-v1`, перевірені сервером як не-слова; у live —
   * `lane_runner_typos` пакета game-input). Без них друга неправильна відповідь — реальне слово.
   */
  readonly misspellings?: (item: GameContentItem) => readonly string[];
  /** D-36: фініш після стількох правильних; за замовчуванням `PLATFORM_JUMP_V1.finishCorrect` (параметр — для тестів). */
  readonly finishCorrect?: number;
  /** D-49: розділ «Ігри» — без фінішу, ускладнення кожні 10 етапів. */
  readonly endless?: boolean;
  /** Тести геометрії: завжди 3 відповіді (без легкого рівня з двома). */
  readonly forceThreeAnswers?: boolean;
  /** Скільки життів; за замовчуванням `PLATFORM_JUMP_V1.lives` (параметр — для тестів). */
  readonly lives?: number;
}

export function platformJumpEligible(
  input: Pick<PlatformJumpInput, 'items' | 'measureAnswerText' | 'fitsTargetCard'>,
): GameContentItem[] {
  return input.items.filter(
    (i) =>
      i.english_display_form.trim().length > 0 &&
      input.measureAnswerText(i.english_display_form) <= PLATFORM_JUMP_V1.maxAnswerTextWidth &&
      input.fitsTargetCard(i.ukrainian_display_form),
  );
}

interface Player {
  x: number;
  y: number;
  vx: number;
  vy: number;
  grounded: boolean;
}

const byItemId = (a: GameContentItem, b: GameContentItem) =>
  a.learning_item_id < b.learning_item_id ? -1 : a.learning_item_id > b.learning_item_id ? 1 : 0;

const SCENE_PHASES: ReadonlySet<PlatformJumpPhase> = new Set(['ACTIVE', 'DEAD_FALL']);

export class PlatformJumpAttempt {
  private readonly clock = new ActiveGameClock();
  private readonly rngContent: Pcg32;
  private readonly rngSide: Pcg32;
  private readonly pool: readonly GameContentItem[];
  /** Звідки беруться неправильні відповіді: пул і `distractorItems` (E-35). */
  private readonly wrongPool: readonly GameContentItem[];
  private phaseValue: PlatformJumpPhase = 'ACTIVE';
  private suspensionValue: 'PAUSED' | 'VIEWPORT_BLOCKED' | null = null;
  private viewportOk = true;
  private nowMs = 0;
  private platformsValue: JumpPlatform[] = [];
  private builtStages = 0;
  private stageIdx = 0;
  private supportP: JumpPlatform;
  private target: GameContentItem | null = null;
  private lastUa: string | null = null;
  private scoreValue = 0;
  private cameraYValue = 0;
  private playerValue: Player = { x: 195, y: 0, vx: 0, vy: 0, grounded: true };
  private left = false;
  private right = false;
  private failReason: PlatformJumpFailReason | null = null;
  /** Причина поточного польоту, якщо він стане фатальним (§12: walked_off / missed_support). */
  private fallCause: 'walked_off' | 'missed_support' = 'missed_support';
  private livesLeft: number;
  private finishedFlag = false;
  private pending: PlatformJumpEvent[] = [];

  constructor(readonly input: PlatformJumpInput) {
    this.livesLeft = Math.max(1, input.lives ?? PLATFORM_JUMP_V1.lives);
    const eligible = platformJumpEligible(input);
    const extra = platformJumpEligible({ ...input, items: input.distractorItems ?? [] });
    if (eligible.length === 0 || eligible.length + extra.length < PLATFORM_JUMP_V1.minPool)
      throw new Error(`LEARN_GAME_INPUT_NOT_READY: platform_jump_min_pool (${eligible.length})`);
    this.pool = [...eligible].sort(byItemId);
    this.wrongPool = [...this.pool, ...[...extra].sort(byItemId)];
    this.rngContent = createDomainRng('platform_jump', input.rng_seed, 'content_order');
    this.rngSide = createDomainRng('platform_jump', input.rng_seed, 'side_assignment');
    this.supportP = {
      platform_id: 'pj-start',
      type: 'support',
      stage_index: -1,
      x: 195,
      y: 0,
      w: PLATFORM_JUMP_V1.startW,
      role: 'neutral',
      label: null,
      collapsed: false,
      hidden: false,
      feedback: null,
    };
    this.platformsValue.push(this.supportP);
    this.ensureStages(2);
    this.pending.push({
      type: 'platform_jump_attempt_started',
      at: 0,
      attempt_id: input.attempt_id,
      attempt_index: input.attempt_index,
      rng_seed: input.rng_seed,
      prng_algorithm_version: PRNG_ALGORITHM_VERSION,
      route_version: PLATFORM_JUMP_ROUTE_VERSION,
      ruleset_version: PLATFORM_JUMP_RULESET_VERSION,
      pool_size: this.pool.length,
    });
    this.pending.push({ type: 'phase_changed', at: 0, phase: 'ACTIVE' });
    this.presentStage();
  }

  get phase(): PlatformJumpPhase {
    return this.phaseValue;
  }
  get suspension(): 'PAUSED' | 'VIEWPORT_BLOCKED' | null {
    return this.suspensionValue;
  }
  get activeTimeMs(): number {
    return this.nowMs;
  }
  get player(): Readonly<Player> {
    return this.playerValue;
  }
  get cameraY(): number {
    return this.cameraYValue;
  }
  get score(): number {
    return this.scoreValue;
  }
  get stageIndex(): number {
    return this.stageIdx;
  }
  get support(): Readonly<JumpPlatform> {
    return this.supportP;
  }
  get targetItem(): GameContentItem | null {
    return this.target;
  }
  /** Висота за опорою, LU (§9: final_height). */
  get heightLu(): number {
    return Math.max(0, this.supportP.y);
  }
  get platforms(): readonly Readonly<JumpPlatform>[] {
    return this.platformsValue;
  }
  /** Екранний y для world y (§7). */
  screenY(worldY: number): number {
    return PLATFORM_JUMP_V1.screenAnchor - (worldY - this.cameraYValue);
  }
  /** D-36: дійшов до фінішу. */
  get finished(): boolean {
    return this.finishedFlag;
  }
  /** D-36: скільки правильних стрибків до фінішу. */
  get finishCorrect(): number {
    if (this.input.endless === true) return Number.POSITIVE_INFINITY;
    return this.input.finishCorrect ?? PLATFORM_JUMP_V1.finishCorrect;
  }
  get failureReason(): PlatformJumpFailReason | null {
    return this.failReason;
  }

  /** Утримання ← / → (§3). */
  setHold(dir: 'left' | 'right', held: boolean): void {
    if (this.phaseValue !== 'ACTIVE') held = false;
    if (dir === 'left') this.left = held;
    else this.right = held;
  }

  /** СТРИБОК / Space (§3): лише grounded; фіксована сила. */
  jump(): void {
    if (this.phaseValue !== 'ACTIVE' || this.suspensionValue || !this.playerValue.grounded) return;
    const p = this.playerValue;
    p.grounded = false;
    p.vy = PLATFORM_JUMP_V1.jumpV;
    this.fallCause = 'missed_support';
    this.pending.push({
      type: 'platform_jump_jump_started',
      at: this.nowMs,
      support_platform_id: this.supportP.platform_id,
      player_x: p.x,
      vx: p.vx,
      stage_index: this.stageIdx,
    });
  }

  pause(): void {
    this.suspend('PAUSED');
  }
  onHidden(): void {
    this.suspend('PAUSED');
  }
  setViewportEligible(ok: boolean): void {
    this.viewportOk = ok;
    if (!ok) this.suspend('VIEWPORT_BLOCKED');
    else if (this.suspensionValue === 'VIEWPORT_BLOCKED') {
      this.suspensionValue = 'PAUSED';
      this.pending.push({ type: 'suspended', at: this.nowMs, reason: 'PAUSED' });
    }
  }
  resume(): boolean {
    if (this.suspensionValue === null || !this.viewportOk) return false;
    this.suspensionValue = null;
    this.clock.resume('manual_pause');
    this.pending.push({ type: 'resumed', at: this.nowMs });
    return true;
  }
  abandon(reason: string): void {
    if (this.phaseValue === 'GAME_OVER' || this.phaseValue === 'ABANDONED') return;
    this.setPhase('ABANDONED');
    this.pending.push({ type: 'platform_jump_abandoned', at: this.nowMs, failure_reason: reason });
  }

  drainEvents(): PlatformJumpEvent[] {
    const out = this.pending;
    this.pending = [];
    return out;
  }

  frame(rafTimestampMs: number): PlatformJumpEvent[] {
    const out = this.drainEvents();
    if (!SCENE_PHASES.has(this.phaseValue)) return out;
    for (const step of this.clock.frame(rafTimestampMs)) {
      this.nowMs += step;
      this.step(step / 1000);
      out.push(...this.drainEvents());
      if (!SCENE_PHASES.has(this.phaseValue)) break;
    }
    return out;
  }

  private suspend(reason: 'PAUSED' | 'VIEWPORT_BLOCKED'): void {
    if (!SCENE_PHASES.has(this.phaseValue)) return;
    if (this.suspensionValue === 'VIEWPORT_BLOCKED' && reason === 'PAUSED') return;
    if (this.suspensionValue === reason) return;
    this.suspensionValue = reason;
    this.left = this.right = false;
    this.clock.suspend('manual_pause');
    this.pending.push({ type: 'suspended', at: this.nowMs, reason });
  }

  private setPhase(phase: PlatformJumpPhase): void {
    this.phaseValue = phase;
    if (!SCENE_PHASES.has(phase)) this.suspensionValue = null;
    this.pending.push({ type: 'phase_changed', at: this.nowMs, phase });
  }

  private ensureStages(n: number): void {
    while (this.builtStages < n) {
      const k = this.builtStages++;
      const r = routeStage(k, this.input.endless === true);
      this.platformsValue.push({
        platform_id: `pj-s${k + 1}-safe`,
        type: 'safe',
        stage_index: k,
        x: r.safe[0],
        y: r.safe[1],
        w: r.safeW,
        role: 'neutral',
        label: null,
        collapsed: false,
        hidden: false,
        feedback: null,
      });
      r.answers.forEach(([x, y], i) =>
        this.platformsValue.push({
          platform_id: `pj-s${k + 1}-a${i}`,
          type: 'answer',
          stage_index: k,
          x,
          y,
          w: PLATFORM_JUMP_V1.answerW,
          role: 'neutral',
          label: null,
          collapsed: false,
          hidden: false,
          feedback: null,
        }),
      );
    }
  }

  private stagePlatforms(k: number): { safe: JumpPlatform; answers: JumpPlatform[] } {
    const safe = this.platformsValue.find((p) => p.stage_index === k && p.type === 'safe')!;
    const answers = this.platformsValue.filter((p) => p.stage_index === k && p.type === 'answer');
    return { safe, answers };
  }

  /** §8, §11 + D-35: новий target і три відповіді на фіксованих платформах активного етапу. */
  private presentStage(): void {
    this.ensureStages(this.stageIdx + 2);
    const notPrev = this.pool.filter(
      (i) => this.lastUa === null || normalizeForm(i.ukrainian_display_form) !== this.lastUa,
    );
    const cands = notPrev.length > 0 ? notPrev : [...this.pool];
    const target = cands[this.rngContent.boundedUint32(cands.length)]!;
    const wrongs = this.wrongPool.filter(
      (c) =>
        c.learning_item_id !== target.learning_item_id &&
        isEligibleDistractor(target, c, 'text_en'),
    );
    if (wrongs.length === 0) throw new Error('DISTRACTOR_POOL_INSUFFICIENT');
    const correctForm = target.english_display_form;
    // Рівень складності за висотою (доповнення D-35, 18.11).
    const tier = stageTier(this.stageIdx);
    const answersCount = this.input.forceThreeAnswers ? 3 : tier.answers;
    // Складно: реальне слово схожої довжини (|Δ| ≤ 1), якщо таке є.
    const similar = wrongs.filter(
      (c) => Math.abs(c.english_display_form.length - correctForm.length) <= 1,
    );
    const distractorPool = tier.similarDistractor && similar.length > 0 ? similar : wrongs;
    const distractor = distractorPool[this.rngContent.boundedUint32(distractorPool.length)]!;
    // D-35: друге неправильне — слово з помилкою; без безпечної помилки — ще одне реальне слово.
    const typos = (this.input.misspellings?.(target) ?? []).filter(
      (t) =>
        isValidTypoDistractor(correctForm, t) &&
        normalizeForm(t) !== normalizeForm(distractor.english_display_form) &&
        this.input.measureAnswerText(t) <= PLATFORM_JUMP_V1.maxAnswerTextWidth,
    );
    // Середньо — бажано 2 змінені літери (легше помітити), складно — 1 (важче).
    const wanted = tier.typoLetters ?? 2;
    const preferred = typos.filter((t) => changedLetters(correctForm, t) === wanted);
    const typoPool = preferred.length > 0 ? preferred : typos;
    let misspelling: string | null = null;
    let distractor2: GameContentItem | null = null;
    if (answersCount === 2) {
      // Легко: лише correct і реальне слово; третя платформа прихована.
    } else if (typoPool.length > 0)
      misspelling = typoPool[this.rngContent.boundedUint32(typoPool.length)]!;
    else {
      const rest = wrongs.filter(
        (c) =>
          c.learning_item_id !== distractor.learning_item_id &&
          normalizeForm(c.english_display_form) !== normalizeForm(distractor.english_display_form),
      );
      if (rest.length > 0) distractor2 = rest[this.rngContent.boundedUint32(rest.length)]!;
    }
    const second = misspelling ?? distractor2?.english_display_form ?? null;
    this.target = target;
    this.lastUa = normalizeForm(target.ukrainian_display_form);
    const { safe, answers } = this.stagePlatforms(this.stageIdx);
    // Сторона correct, потім порядок двох неправильних на решті платформ (§11: PRNG лише для сторін).
    const correctSide = this.rngSide.boundedUint32(answers.length);
    const others = answers.map((_, i) => i).filter((i) => i !== correctSide);
    if (this.rngSide.boundedUint32(2) === 1) others.reverse();
    const labels = new Map<number, string | null>([
      [correctSide, correctForm],
      [others[0]!, distractor.english_display_form],
      [others[1]!, second],
    ]);
    answers.forEach((p, i) => {
      const label = labels.get(i) ?? null;
      p.role = i === correctSide ? 'correct' : 'wrong';
      p.label = label;
      p.hidden = label === null;
    });
    this.pending.push({
      type: 'platform_jump_stage_presented',
      at: this.nowMs,
      stage_index: this.stageIdx,
      difficulty_tier: tier.tier,
      target_learning_item_id: target.learning_item_id,
      target_sense_id: target.sense_id,
      target_ua: target.ukrainian_display_form,
      correct_display: correctForm,
      distractor_learning_item_id: distractor.learning_item_id,
      distractor_sense_id: distractor.sense_id,
      misspelling,
      distractor2_learning_item_id: distractor2?.learning_item_id ?? null,
      answer_labels: answers.map((p) => p.label),
      correct_platform_id: answers[correctSide]!.platform_id,
      safe_platform_id: safe.platform_id,
    });
  }

  private overlapX(p: JumpPlatform): boolean {
    const h = PLATFORM_JUMP_V1.playerW / 2;
    const x = this.playerValue.x;
    return x + h > p.x - p.w / 2 && x - h < p.x + p.w / 2;
  }

  private collisionSet(): JumpPlatform[] {
    const { safe, answers } = this.stagePlatforms(this.stageIdx);
    return [this.supportP, safe, ...answers].filter(
      (p, i, a) => !p.collapsed && !p.hidden && a.indexOf(p) === i,
    );
  }

  /** §6.1 крок інтеграції (dt у секундах). */
  private step(dt: number): void {
    const C = PLATFORM_JUMP_V1;
    const p = this.playerValue;
    if (this.phaseValue === 'ACTIVE') {
      // 1–4: input, vx, clamp, x.
      const input = (this.right ? 1 : 0) - (this.left ? 1 : 0);
      if (input) p.vx += input * (p.grounded ? C.groundAccel : C.airAccel) * dt;
      else p.vx *= Math.pow(p.grounded ? C.groundDrag : C.airDrag, dt * 60);
      p.vx = Math.max(-C.maxVx, Math.min(C.maxVx, p.vx));
      p.x = Math.max(C.playerW / 2, Math.min(C.sceneWidth - C.playerW / 2, p.x + p.vx * dt));
      // 5: grounded без overlap → природне падіння (§6.1, AC-02).
      if (p.grounded && !this.overlapX(this.supportP)) {
        p.grounded = false;
        p.vy = 0;
        this.fallCause = 'walked_off';
        this.pending.push({
          type: 'platform_jump_fall_started',
          at: this.nowMs,
          reason: 'walked_off',
          player_x: p.x,
          player_y: p.y,
          support_platform_id: this.supportP.platform_id,
        });
      }
      // 6–7: vy/y і downward landing sweep.
      if (!p.grounded) {
        const prevY = p.y;
        p.vy -= C.gravity * dt;
        p.y += p.vy * dt;
        if (p.vy < 0) {
          let hit: JumpPlatform | null = null;
          for (const q of this.collisionSet())
            if (prevY >= q.y && p.y <= q.y && this.overlapX(q) && (!hit || q.y > hit.y)) hit = q;
          if (hit) this.land(hit);
        }
      }
    } else {
      // DEAD_FALL: лише фізика падіння (§10).
      p.vy -= C.gravity * dt;
      p.y += p.vy * dt;
    }
    // 8: камера (§7).
    const desired = Math.max(this.cameraYValue, p.y - C.cameraLead, 0);
    this.cameraYValue += (desired - this.cameraYValue) * (1 - Math.exp(-C.cameraRate * dt));
    // §9: поріг GAME OVER.
    if (!p.grounded && this.screenY(p.y) > C.failScreenY) {
      if (this.phaseValue === 'ACTIVE') this.failReason = this.fallCause;
      this.livesLeft--;
      if (this.livesLeft > 0) this.respawn();
      else this.gameOver();
    }
  }

  private land(q: JumpPlatform): void {
    const p = this.playerValue;
    p.y = q.y;
    p.vy = 0;
    p.grounded = true;
    this.pending.push({
      type: 'platform_jump_platform_landed',
      at: this.nowMs,
      platform_id: q.platform_id,
      platform_type: q === this.supportP ? 'support' : q.type,
      role: q.role,
      player_x_at_landing: p.x,
      stage_index: this.stageIdx,
    });
    if (q === this.supportP) return; // §8: без scoring.
    if (q.type === 'safe') {
      this.supportP = q; // §8: safe стає support, target не змінюється.
      return;
    }
    const { answers } = this.stagePlatforms(this.stageIdx);
    const correctP = answers.find((a) => a.role === 'correct')!;
    const correct = q.role === 'correct';
    const target = this.target!;
    if (correct) this.scoreValue++;
    q.feedback = correct ? 'correct' : 'wrong';
    this.pending.push({
      type: 'platform_jump_answer_resolved',
      at: this.nowMs,
      learning_item_id: target.learning_item_id,
      target_sense_id: target.sense_id,
      correct,
      selected_platform_id: q.platform_id,
      correct_platform_id: correctP.platform_id,
      height_lu: q.y,
      score: this.scoreValue,
    });
    if (correct) {
      this.supportP = q;
      // D-36: фініш — гра пройдена.
      if (this.scoreValue >= this.finishCorrect) {
        this.finishedFlag = true;
        this.gameOver();
        return;
      }
      this.stageIdx++;
      this.presentStage();
      return;
    }
    // §8: wrong → collapse + DEAD_FALL; навчальний input заблоковано.
    q.collapsed = true;
    p.grounded = false;
    p.vy = PLATFORM_JUMP_V1.deadFallVy;
    this.left = this.right = false;
    this.failReason = 'wrong_answer';
    this.pending.push({
      type: 'platform_jump_fall_started',
      at: this.nowMs,
      reason: 'wrong_answer',
      player_x: p.x,
      player_y: p.y,
      support_platform_id: this.supportP.platform_id,
    });
    this.setPhase('DEAD_FALL');
  }

  /** Втрачено життя: на safe поточного етапу; етап показується наново (нове слово, платформи цілі). */
  private respawn(): void {
    const { safe, answers } = this.stagePlatforms(this.stageIdx);
    this.pending.push({
      type: 'platform_jump_life_lost',
      at: this.nowMs,
      reason: this.failReason ?? 'missed_support',
      lives_left: this.livesLeft,
      stage_index: this.stageIdx,
    });
    for (const a of answers) {
      a.collapsed = false;
      a.feedback = null;
    }
    this.supportP = safe;
    const p = this.playerValue;
    p.x = safe.x;
    p.y = safe.y;
    p.vx = 0;
    p.vy = 0;
    p.grounded = true;
    this.left = this.right = false;
    this.failReason = null;
    this.fallCause = 'missed_support';
    if (this.phaseValue !== 'ACTIVE') this.setPhase('ACTIVE');
    this.presentStage();
  }

  /** Скільки життів лишилось. */
  get lives(): number {
    return this.livesLeft;
  }
  get maxLives(): number {
    return this.input.lives ?? PLATFORM_JUMP_V1.lives;
  }

  private gameOver(): void {
    this.setPhase('GAME_OVER');
    this.pending.push({
      type: 'platform_jump_game_over',
      at: this.nowMs,
      final_height_lu: this.heightLu,
      correct_answer_count: this.scoreValue,
      fail_reason: this.finishedFlag ? null : (this.failReason ?? 'missed_support'),
      finished: this.finishedFlag,
      attempt_duration_active_ms: this.nowMs,
      outcome: this.scoreValue >= 1 ? 'completed' : 'failed',
      failure_reason: this.scoreValue >= 1 ? null : 'no_progress',
    });
  }
}
