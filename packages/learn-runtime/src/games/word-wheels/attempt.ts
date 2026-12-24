/**
 * GAME-05 Word Wheels — спроба: вибір розкладки з каталогу, дзеркалення, пари, сторони мов, стартові кути, snap, SOLVED.
 *
 * Джерела: GAME-05 Word Wheels Spec v1.0 FINAL §1 (без GAME OVER і таймера), §2 (одна пара на контакт, UA ↔ EN, sense),
 * §3 (6 рухомих кіл, 3–4 контакти; статичні крайові елементи з 1 контактом), §4 (каталог `layout_catalog_v1`, 24 бази +
 * H/V дзеркалення), §5–§6 (слово + отвір обертаються разом; 11 LU / 600; inset 7 LU; gap ≥ 5 LU), §7 (жодного aligned
 * контакту на старті; кут ≥ 12° від кожного legal snap), §8 (snap до найближчого legal rotation), §9 (оцінка контакту,
 * tolerance 7°, SOLVED = усі одночасно), §10 (без проміжного фідбеку), §11 (стани), §12 (порядок scheduler і поля
 * replay), §13 (події), §17 (константи); ADR-0009 §2 (SOLVED → fact на кожну пару, `led = pair`), §7 (домени `layout`,
 * `mirror`, `pairs`, `language_side`, `initial_rotations`).
 *
 * Геометрія — як у затвердженому прототипі v14 (поведінка, не код): напрямок контакту для внутрішнього ребра — кут від
 * центру A до центру B; для статичного — сторона (L/R/T/B) після дзеркалення. Slot кола має `baseAngle` = напрямок свого
 * контакту, тож при повороті 0 усі отвори стоять у своїх контактах (= розв'язок). Legal rotations кола = {c − b} для всіх
 * пар його contact-напрямків (§8: «хоча б один slot точно стає в одну з його active contact positions»).
 *
 * Тлумачення агента (13.11.2026, N-35):
 * - Порядок draw (§12): layout = bounded(24) на `layout`; mirror_h, mirror_v = bounded(2), bounded(2) на `mirror`;
 *   пари — перші N пулу в порядку оркестратора (§2: спершу активний блок), Fisher–Yates цих N на `pairs` лише для
 *   рівних довжин, потім стабільне сортування за виміряною шириною (коротші → найобмеженіші ребра, як у v14: більше
 *   slots на колі, менша місткість); сторона мови — bounded(2) на `language_side` для кожного ребра в канонічному
 *   порядку. Geometry preflight підписів (§5, §6) — за кожного legal snap (не під час drag: горизонтальні підписи
 *   v14 на малих колах неминуче зближуються в проміжних кутах); при невдачі — нова сторона мов (≤ 4 на розкладку),
 *   потім нова розкладка (≤ 8), потім перепризначення слів між контактами й заміна задовгих (`repairLabels`, §6
 *   «reassign item or regenerate content/layout»); інакше LEARN_GAME_INPUT_NOT_READY. Кути — до 120 спроб uniform(0, 360) на `initial_rotations` для кожного кола, інакше середина
 *   найбільшого проміжку між legal snaps.
 * - Розв'язок перевіряється для будь-якої конфігурації (не лише поворот 0), як у §9.
 */
import catalog from '../../../fixtures/word-wheels/layout_catalog_v1.json' with { type: 'json' };
import { ActiveGameClock } from '../../clock/active-clock';
import type { GameContentItem } from '../../content/preflight';
import { PRNG_ALGORITHM_VERSION, type Pcg32 } from '../../prng/pcg32';
import { createDomainRng } from '../../prng/seed';

export const WORD_WHEELS_V1 = {
  boardWidth: 390,
  boardHeight: 620,
  movingCount: 6,
  wordFontSize: 11,
  wordWeight: 600,
  wordInset: 7,
  wordGap: 5,
  holeDiameter: 17,
  /** Центр отвору — на відстані r − holeInset від центру кола (як у v14). */
  holeInset: 9,
  /** Зазор між bbox слова й отвором, LU: м'яка перевага розміщення (тлумачення агента, §5). */
  holeGap: 2,
  startSnapClearance: 12,
  contactTolerance: 7,
  /** Висота bbox слова 11 px (рядок без interline), LU. */
  wordHeight: 14,
  /** Відступ bbox статичного підпису від краю поля, LU (§5: без обрізання viewport). */
  staticLabelMargin: 4,
  /** Тлумачення агента (§6 «reassign/regenerate»): спроби сторін мов на розкладку і спроби розкладок. */
  maxSideAttempts: 4,
  maxLayoutAttempts: 8,
  /** §6 reassign: скільки розкладок і скільки кроків перепризначення на кожній пробує `repairLabels`. */
  maxRepairLayouts: 72,
  maxRepairSteps: 120,
  /** Кути перевірки геометрії підписів під час обертання, градуси (плюс усі legal snaps). */
  labelCheckStep: 0,
} as const;

export const LAYOUT_CATALOG_VERSION = catalog.catalog_version;

type Side = 'L' | 'R' | 'T' | 'B';
interface CatalogLayout {
  readonly wheels: readonly { x: number; y: number; r: number }[];
  readonly edges: readonly (readonly [number, number])[];
  readonly statics: readonly { owner: number; side: string; r: number; x: number; y: number }[];
}
const LAYOUTS = catalog.layouts as unknown as readonly CatalogLayout[];
export const WORD_WHEELS_LAYOUT_COUNT = LAYOUTS.length;

export type Lang = 'UA' | 'EN';

export interface WheelSlot {
  readonly edge_id: string;
  /** Напрямок контакту в градусах (0 = праворуч, 90 = вниз — екранні координати). */
  readonly baseAngle: number;
  readonly pair_index: number;
  readonly lang: Lang;
  readonly text: string;
}

export interface Wheel {
  readonly wheel_id: string;
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly slots: readonly WheelSlot[];
  /** Легальні snap-кути (§8), [0, 360). */
  readonly legal: readonly number[];
}

export interface StaticElement {
  readonly static_id: string;
  readonly owner: number;
  readonly side: Side;
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly contact: { readonly x: number; readonly y: number };
  readonly pair_index: number;
  readonly lang: Lang;
  readonly text: string;
}

export interface ContactEdge {
  readonly edge_id: string;
  readonly type: 'internal' | 'static';
  readonly a: number;
  /** Індекс кола B (internal) або статичного елемента (static). */
  readonly b: number;
  readonly angleA: number;
  readonly angleB: number | null;
  readonly pair_index: number;
}

export interface WordPair {
  readonly pair_index: number;
  readonly learning_item_id: string;
  readonly sense_id: string;
  readonly ua: string;
  readonly en: string;
}

export type WordWheelsPhase = 'ACTIVE' | 'SOLVED' | 'ABANDONED';

export type WordWheelsEvent =
  | {
      readonly type: 'game05_level_started';
      readonly at: number;
      readonly attempt_id: string;
      readonly attempt_index: number;
      readonly rng_seed: string;
      readonly prng_algorithm_version: string;
      readonly layout_catalog_version: string;
      readonly layout_id: number;
      readonly mirror_h: boolean;
      readonly mirror_v: boolean;
      readonly active_contact_count: number;
      readonly static_count: number;
      readonly edge_pair_assignment: readonly {
        edge_id: string;
        learning_item_id: string;
        sense_id: string;
      }[];
      readonly language_side_assignment: readonly { edge_id: string; a_lang: Lang }[];
      readonly initial_rotation_deg: readonly number[];
    }
  | {
      readonly type: 'game05_wheel_snap';
      readonly at: number;
      readonly wheel_id: string;
      readonly from_rotation: number;
      readonly to_rotation: number;
      readonly snap_index: number;
    }
  | {
      readonly type: 'game05_level_solved';
      readonly at: number;
      readonly active_duration_ms: number;
      readonly snap_count_total: number;
      readonly snaps_by_wheel: Readonly<Record<string, number>>;
      readonly layout_id: number;
      readonly pairs: readonly WordPair[];
    }
  | {
      readonly type: 'game05_level_abandoned';
      readonly at: number;
      readonly active_duration_ms: number;
      readonly snap_count_total: number;
      readonly exit_reason: string;
    }
  | { readonly type: 'suspended'; readonly at: number }
  | { readonly type: 'resumed'; readonly at: number };

export interface WordWheelsInput {
  readonly attempt_id: string;
  readonly attempt_index: number;
  readonly rng_seed: string;
  /** Пул sense-пар (блок + review-eligible, §2). Потрібно ≥ кількості контактів розкладки (10–11). */
  readonly items: readonly GameContentItem[];
  /**
   * Скільки перших item пулу — слова активного блоку: вони завжди лишаються в рівні. Решту (добір, §2) можна
   * замінити іншими словами пулу, коли підпис не вміщується (§6). Без значення не замінюється жодне слово.
   */
  readonly protected_item_count?: number;
  /**
   * Скільки перших item пулу учень уже бачив; решта — добір ще не введених слів, коли побачених бракує. Задовге
   * слово замінюється лише побаченим: добору в рівні ніколи не більше, ніж потрібно до 10–11 пар. Без значення —
   * побачені всі.
   */
  readonly introduced_item_count?: number;
  /**
   * Ширина слова в LU завантаженим production font (Semibold 600, 11 px; §6). Якщо задано — geometry preflight
   * підписів перед стартом (§5, §6); без неї (ядро в тестах) перевірка пропускається.
   */
  readonly measureWordText?: (text: string) => number;
}

const mod = (v: number, n: number) => ((v % n) + n) % n;
const norm = (d: number) => {
  let x = mod(d, 360);
  if (x > 180) x -= 360;
  return x;
};
/** Кутова відстань у градусах, [0, 180]. */
export const angleDiff = (a: number, b: number) => Math.abs(norm(a - b));
const deg = (r: number) => (r * 180) / Math.PI;

const flipSide = (s: Side, h: boolean, v: boolean): Side =>
  h && (s === 'L' || s === 'R')
    ? s === 'L'
      ? 'R'
      : 'L'
    : v && (s === 'T' || s === 'B')
      ? s === 'T'
        ? 'B'
        : 'T'
      : s;
const sideAngle = (s: Side) => (s === 'L' ? 180 : s === 'R' ? 0 : s === 'T' ? 270 : 90);

/** Легальні повороти кола за напрямками його контактів (§8). */
export function legalRotations(contactAngles: readonly number[]): number[] {
  const out: number[] = [];
  for (const c of contactAngles)
    for (const b of contactAngles) {
      const x = mod(c - b, 360);
      if (!out.some((v) => angleDiff(v, x) < 0.5)) out.push(x);
    }
  return out.sort((p, q) => p - q);
}

const SCENE_PHASES: ReadonlySet<WordWheelsPhase> = new Set(['ACTIVE']);

function buildGeometry(layoutId: number, mirrorH: boolean, mirrorV: boolean) {
  const src = LAYOUTS[layoutId]!;
  const W = WORD_WHEELS_V1.boardWidth;
  const H = WORD_WHEELS_V1.boardHeight;
  const geo = src.wheels.map((w) => ({
    x: mirrorH ? W - w.x : w.x,
    y: mirrorV ? H - w.y : w.y,
    r: w.r,
  }));
  const rawEdges: {
    type: 'internal' | 'static';
    a: number;
    b: number;
    angleA: number;
    angleB: number | null;
  }[] = src.edges.map(([a, b]) => {
    const A = geo[a]!;
    const B = geo[b]!;
    const aa = mod(deg(Math.atan2(B.y - A.y, B.x - A.x)), 360);
    return { type: 'internal', a, b, angleA: aa, angleB: mod(aa + 180, 360) };
  });
  const staticGeo = src.statics.map((s) => {
    const side = flipSide(s.side as Side, mirrorH, mirrorV);
    const o = geo[s.owner]!;
    const contact =
      side === 'L'
        ? { x: o.x - o.r, y: o.y }
        : side === 'R'
          ? { x: o.x + o.r, y: o.y }
          : side === 'T'
            ? { x: o.x, y: o.y - o.r }
            : { x: o.x, y: o.y + o.r };
    return {
      owner: s.owner,
      side,
      x: mirrorH ? W - s.x : s.x,
      y: mirrorV ? H - s.y : s.y,
      r: s.r,
      contact,
    };
  });
  staticGeo.forEach((s, i) =>
    rawEdges.push({ type: 'static', a: s.owner, b: i, angleA: sideAngle(s.side), angleB: null }),
  );
  return { geo, rawEdges, staticGeo };
}

type Geometry = ReturnType<typeof buildGeometry>;

/** Найменша кількість контактів серед розкладок каталогу (§4: 10 або 11). */
const MIN_EDGE_COUNT = Math.min(...LAYOUTS.map((l) => l.edges.length + l.statics.length));

const other = (l: Lang): Lang => (l === 'UA' ? 'EN' : 'UA');

function toPairs(items: readonly GameContentItem[]): WordPair[] {
  return items.map((it, k) => ({
    pair_index: k,
    learning_item_id: it.learning_item_id,
    sense_id: it.sense_id,
    ua: it.ukrainian_display_form,
    en: it.english_display_form,
  }));
}

/**
 * Readability-aware ranking ребер (§12 крок 5, як у v14): більше slots на колі A, потім менша місткість. Повертає
 * для кожного ребра номер пари, коли пари впорядковано від найкоротшої.
 */
function rankEdges({ geo, rawEdges, staticGeo }: Geometry): number[] {
  const slotsOf = (wi: number) =>
    rawEdges.filter((e) => e.a === wi || (e.type === 'internal' && e.b === wi)).length;
  const capacity = (e: (typeof rawEdges)[number]) =>
    e.type === 'internal'
      ? Math.min(geo[e.a]!.r, geo[e.b]!.r)
      : Math.min(geo[e.a]!.r, staticGeo[e.b]!.r);
  const pairOfEdge: number[] = new Array(rawEdges.length);
  rawEdges
    .map((e, i) => ({ e, i }))
    .sort((p, q) => slotsOf(q.e.a) - slotsOf(p.e.a) || capacity(p.e) - capacity(q.e) || p.i - q.i)
    .forEach(({ i }, k) => (pairOfEdge[i] = k));
  return pairOfEdge;
}

/** Кола, статичні елементи й контакти за розкладкою, парами ребер і сторонами мов. */
function buildBoard(
  { geo, rawEdges, staticGeo }: Geometry,
  pairOfEdge: readonly number[],
  aLang: readonly Lang[],
  pairs: readonly WordPair[],
) {
  const textOf = (k: number, l: Lang) => (l === 'UA' ? pairs[k]!.ua : pairs[k]!.en);
  const edges: ContactEdge[] = rawEdges.map((e, i) => ({
    edge_id: e.type === 'internal' ? `I${i}` : `SE${e.b}`,
    type: e.type,
    a: e.a,
    b: e.b,
    angleA: e.angleA,
    angleB: e.angleB,
    pair_index: pairOfEdge[i]!,
  }));
  const wheels: Wheel[] = geo.map((g, wi) => {
    const slots: WheelSlot[] = [];
    edges.forEach((e, i) => {
      if (e.a === wi)
        slots.push({
          edge_id: e.edge_id,
          baseAngle: e.angleA,
          pair_index: e.pair_index,
          lang: aLang[i]!,
          text: textOf(e.pair_index, aLang[i]!),
        });
      else if (e.type === 'internal' && e.b === wi)
        slots.push({
          edge_id: e.edge_id,
          baseAngle: e.angleB!,
          pair_index: e.pair_index,
          lang: other(aLang[i]!),
          text: textOf(e.pair_index, other(aLang[i]!)),
        });
    });
    return {
      wheel_id: `W${wi}`,
      ...g,
      slots,
      legal: legalRotations(slots.map((s) => s.baseAngle)),
    };
  });
  const statics: StaticElement[] = staticGeo.map((s, i) => {
    const ei = edges.findIndex((e) => e.type === 'static' && e.b === i);
    const e = edges[ei]!;
    const lang = other(aLang[ei]!);
    return {
      static_id: `S${i}`,
      ...s,
      pair_index: e.pair_index,
      lang,
      text: textOf(e.pair_index, lang),
    };
  });
  return { edges, wheels, statics };
}

/**
 * §6: якщо підписи не проходять geometry preflight, scheduler має перепризначити item або взяти інший контент чи
 * розкладку. На одній розкладці:
 * 1) кожному слову пулу в порядку оркестратора (§2: спершу активний блок) — контакт, де обидва його підписи вміщуються
 *    самі по собі (паросполучення); слово, для якого такого контакту немає, пропускається, і місце бере наступне;
 * 2) локальний пошук, доки підписи одного кола заважають один одному: інша сторона мов, обмін пар двох контактів або
 *    (для слів поза блоком) інше слово пулу; погіршення приймається рідко — щоб вийти з глухого кута.
 * Детерміновано від rng; null — на цій розкладці не вийшло.
 */
function repairLabels(
  geometry: Geometry,
  pool: readonly GameContentItem[],
  keep: ReadonlySet<string>,
  introduced: ReadonlySet<string>,
  measure: (text: string) => number,
  rngPairs: Pcg32,
  rngSide: Pcg32,
): { chosen: GameContentItem[]; pairOfEdge: number[]; aLang: Lang[] } | null {
  const { geo, rawEdges, staticGeo } = geometry;
  const n = rawEdges.length;
  const widths = new Map(
    pool.map((p) => [
      p,
      { UA: measure(p.ukrainian_display_form), EN: measure(p.english_display_form) },
    ]),
  );
  const longest = (p: GameContentItem) => Math.max(widths.get(p)!.UA, widths.get(p)!.EN);

  // Для кожного кола — кінці ребер, чиї слова на ньому стоять.
  const wheelSlots = geo.map((_, wi) =>
    rawEdges.flatMap((e, i) =>
      e.a === wi
        ? [{ i, isA: true, angle: e.angleA }]
        : e.type === 'internal' && e.b === wi
          ? [{ i, isA: false, angle: e.angleB! }]
          : [],
    ),
  );
  const legal = wheelSlots.map((sl) => checkAngles(legalRotations(sl.map((x) => x.angle))));
  const wheelsOf = (i: number) => {
    const e = rawEdges[i]!;
    return e.type === 'internal' ? [e.a, e.b] : [e.a];
  };

  // Чи вміщується підпис на кінці ребра сам по собі (за всіх legal snaps); true — обидва кінці.
  const aloneMemo = new Map<string, boolean>();
  const fitsAlone = (i: number, isA: boolean, width: number): boolean => {
    const key = `${i}:${isA}:${width}`;
    let ok = aloneMemo.get(key);
    if (ok === undefined) {
      const e = rawEdges[i]!;
      if (!isA && e.type === 'static') ok = !staticLabelProblem(staticGeo[e.b]!, width, geo);
      else {
        const wi = isA ? e.a : e.b;
        const angle = isA ? e.angleA : e.angleB!;
        ok = [...legal[wi]!].every(
          (a) =>
            placeGreedy(
              geo[wi]!.r,
              [{ angle: angle + a, width, height: WORD_WHEELS_V1.wordHeight }],
              false,
            )[0]!.ok,
        );
      }
      aloneMemo.set(key, ok);
    }
    return ok;
  };
  const allowed = (i: number, p: GameContentItem, l: Lang): boolean =>
    fitsAlone(i, true, widths.get(p)![l]) && fitsAlone(i, false, widths.get(p)![other(l)]);
  const allowedAny = (i: number, p: GameContentItem) => allowed(i, p, 'UA') || allowed(i, p, 'EN');

  // 1: паросполучення слів із контактами (пошук доповнювальних шляхів).
  const edgeOrder = rawEdges.map((_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = rngPairs.boundedUint32(i + 1);
    [edgeOrder[i], edgeOrder[j]] = [edgeOrder[j]!, edgeOrder[i]!];
  }
  const matched: (GameContentItem | undefined)[] = new Array(n).fill(undefined);
  const assign = (p: GameContentItem, visited: Set<number>): boolean => {
    for (const i of edgeOrder) {
      if (visited.has(i) || !allowedAny(i, p)) continue;
      visited.add(i);
      const prev = matched[i];
      if (!prev || assign(prev, visited)) {
        matched[i] = p;
        return true;
      }
    }
    return false;
  };
  const spare: GameContentItem[] = [];
  let used = 0;
  let fillers = Math.max(0, n - pool.filter((p) => introduced.has(p.sense_id)).length);
  for (const p of pool) {
    const filler = !introduced.has(p.sense_id);
    if (filler && fillers === 0) spare.push(p);
    else if (used < n && assign(p, new Set())) {
      used++;
      if (filler) fillers--;
    } else if (keep.has(p.sense_id) && (used < n || pool.indexOf(p) < n)) return null;
    else spare.push(p);
  }
  if (used < n) return null;
  /** Слово кожного ребра. */
  const itemOf = matched as GameContentItem[];
  const aLang: Lang[] = itemOf.map((p, i) => {
    const l: Lang = rngSide.boundedUint32(2) === 0 ? 'UA' : 'EN';
    return allowed(i, p, l) ? l : other(l);
  });

  // 2: локальний пошук.
  const widthAt = (i: number, isA: boolean) =>
    widths.get(itemOf[i]!)![isA ? aLang[i]! : other(aLang[i]!)];
  const memo = new Map<string, number>();
  /** Скільки підписів кола не вміщується (за всіх legal snaps); статичні вже перевірено в `allowed`. */
  const cost = (wi: number): number => {
    const slots = wheelSlots[wi]!;
    const ws = slots.map((x) => widthAt(x.i, x.isA));
    const key = `${wi}:${ws.join()}`;
    let c = memo.get(key);
    if (c === undefined) {
      c = 0;
      for (const a of legal[wi]!)
        c += misfits(
          geo[wi]!.r,
          slots.map((x, k) => ({
            angle: x.angle + a,
            width: ws[k]!,
            height: WORD_WHEELS_V1.wordHeight,
          })),
        );
      memo.set(key, c);
    }
    return c;
  };
  const costs = geo.map((_, wi) => cost(wi));
  for (let step = 0; step < WORD_WHEELS_V1.maxRepairSteps; step++) {
    const bad = costs.flatMap((c, wi) => (c > 0 ? [wi] : []));
    if (bad.length === 0) {
      const chosen = [...itemOf].sort((p, q) => longest(p) - longest(q));
      return { chosen, pairOfEdge: itemOf.map((it) => chosen.indexOf(it)), aLang };
    }
    const slots = wheelSlots[bad[rngPairs.boundedUint32(bad.length)]!]!;
    const i = slots[rngPairs.boundedUint32(slots.length)]!.i;
    const move = rngPairs.boundedUint32(3);
    let j = i;
    let k = -1;
    const before = { pi: itemOf[i]!, li: aLang[i]!, pj: itemOf[i]!, lj: aLang[i]! };
    if (move === 0) aLang[i] = other(aLang[i]!);
    else if (move === 1 || spare.length === 0 || keep.has(itemOf[i]!.sense_id)) {
      j = (i + 1 + rngPairs.boundedUint32(n - 1)) % n;
      before.pj = itemOf[j]!;
      before.lj = aLang[j]!;
      itemOf[i] = before.pj;
      itemOf[j] = before.pi;
      if (!allowed(j, itemOf[j]!, aLang[j]!)) aLang[j] = other(aLang[j]!);
      if (!allowed(i, itemOf[i]!, aLang[i]!)) aLang[i] = other(aLang[i]!);
    } else {
      k = rngPairs.boundedUint32(spare.length);
      const next = spare[k]!;
      // Ще не введене слово не стає на місце побаченого.
      if (!introduced.has(next.sense_id) && introduced.has(before.pi.sense_id)) continue;
      itemOf[i] = next;
      if (!allowed(i, itemOf[i]!, aLang[i]!)) aLang[i] = other(aLang[i]!);
    }
    let accept = allowed(i, itemOf[i]!, aLang[i]!) && allowed(j, itemOf[j]!, aLang[j]!);
    if (accept) {
      const touched = [...new Set([...wheelsOf(i), ...wheelsOf(j)])];
      const next = touched.map(cost);
      const delta = next.reduce((sum, c, t) => sum + c - costs[touched[t]!]!, 0);
      // Слово поза блоком замінюється, лише коли це допомагає: порядок пулу — пріоритет оркестратора (§2).
      accept =
        delta < 0 || (k < 0 && (delta === 0 || (delta <= 2 && rngPairs.boundedUint32(12) === 0)));
      if (accept) touched.forEach((wi, t) => (costs[wi] = next[t]!));
    }
    if (!accept) {
      itemOf[j] = before.pj;
      aLang[j] = before.lj;
      itemOf[i] = before.pi;
      aLang[i] = before.li;
    } else if (k >= 0) spare[k] = before.pi;
  }
  return null;
}

export class WordWheelsAttempt {
  readonly layoutId: number;
  readonly mirrorH: boolean;
  readonly mirrorV: boolean;
  readonly wheels: readonly Wheel[];
  readonly statics: readonly StaticElement[];
  readonly edges: readonly ContactEdge[];
  readonly pairs: readonly WordPair[];
  readonly initialRotations: readonly number[];
  /** Скільки розподілів пар знадобилося, щоб підписи пройшли geometry preflight (1 = з першого разу). */
  readonly assignAttempts: number;
  private readonly clock = new ActiveGameClock();
  private readonly angles: number[];
  private phaseValue: WordWheelsPhase = 'ACTIVE';
  private suspended = false;
  private nowMs = 0;
  private snapCount = 0;
  private readonly snapsByWheel: Record<string, number> = {};
  private pending: WordWheelsEvent[] = [];

  constructor(readonly input: WordWheelsInput) {
    const rngLayout = createDomainRng('word_wheels', input.rng_seed, 'layout');
    const rngMirror = createDomainRng('word_wheels', input.rng_seed, 'mirror');
    const rngPairs = createDomainRng('word_wheels', input.rng_seed, 'pairs');
    const rngSide = createDomainRng('word_wheels', input.rng_seed, 'language_side');
    const rngRot = createDomainRng('word_wheels', input.rng_seed, 'initial_rotations');

    // §12 + §6: layout → mirror → пари → ребра → сторони мов; geometry preflight підписів. Якщо підписи не
    // вміщуються, спершу інші сторони мов (до `maxSideAttempts`), потім інша розкладка (до `maxLayoutAttempts`);
    // шрифт не зменшується. Draw-порядок при успіху з першої спроби — канонічний.
    const pool = dedupePool(input.items);
    const measure = input.measureWordText ?? ((t: string) => t.length);
    let pairs: WordPair[] | undefined;
    let edges: ContactEdge[] = [];
    let wheels: Wheel[] = [];
    let statics: StaticElement[] = [];
    let aLang: Lang[] = [];
    let attempts = 0;
    let problem: string | null = null;
    let layoutId = 0;
    let mirrorH = false;
    let mirrorV = false;
    // 1–3: layout і дзеркалення.
    const drawGeometry = () => {
      layoutId = rngLayout.boundedUint32(LAYOUTS.length);
      mirrorH = rngMirror.boundedUint32(2) === 1;
      mirrorV = rngMirror.boundedUint32(2) === 1;
      return buildGeometry(layoutId, mirrorH, mirrorV);
    };
    layouts: for (let li = 0; li < WORD_WHEELS_V1.maxLayoutAttempts; li++) {
      const geometry = drawGeometry();
      const { rawEdges } = geometry;
      if (pool.length < rawEdges.length) {
        // Розкладка з 11 контактами при пулі 10 — пробуємо іншу (§4: 10 або 11).
        problem = `pairs ${pool.length} < ${rawEdges.length}`;
        continue;
      }
      // 4: пріоритетний префікс пулу (порядок оркестратора: спершу активний блок, потім добір; §2), Fisher–Yates
      // на `pairs` лише розбиває рівність довжин; стабільне сортування — коротші на найобмеженіші ребра (§6).
      const shuffled = pool.slice(0, rawEdges.length);
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = rngPairs.boundedUint32(i + 1);
        [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
      }
      const longest = (p: GameContentItem) =>
        Math.max(measure(p.ukrainian_display_form), measure(p.english_display_form));
      const selected = shuffled.sort((p, q) => longest(p) - longest(q));
      // 5: readability-aware ranking ребер.
      const pairOfEdge = rankEdges(geometry);
      pairs = toPairs(selected);

      // 6: сторона мови для кожного ребра в канонічному порядку.
      for (let si = 0; si < WORD_WHEELS_V1.maxSideAttempts; si++) {
        aLang = rawEdges.map(() => (rngSide.boundedUint32(2) === 0 ? 'UA' : 'EN'));
        ({ edges, wheels, statics } = buildBoard(geometry, pairOfEdge, aLang, pairs));
        attempts++;
        problem = input.measureWordText
          ? labelGeometryProblem(wheels, statics, input.measureWordText)
          : null;
        if (!problem) break layouts;
      }
    }
    // §6: випадкові спроби не вмістили підписи — цілеспрямовано перепризначити слова, а задовгі з добору замінити.
    // Draw-порядок рівнів, що вдалися вище, не змінюється: ці draw ідуть лише там, де раніше була відмова.
    if (problem && input.measureWordText && pool.length >= MIN_EDGE_COUNT) {
      const keep = new Set(
        input.items
          .slice(0, input.protected_item_count ?? input.items.length)
          .map((i) => i.sense_id),
      );
      const introduced = new Set(
        input.items
          .slice(0, input.introduced_item_count ?? input.items.length)
          .map((i) => i.sense_id),
      );
      for (let li = 0; li < WORD_WHEELS_V1.maxRepairLayouts && problem; li++) {
        const geometry = drawGeometry();
        if (pool.length < geometry.rawEdges.length) continue;
        const fixed = repairLabels(
          geometry,
          pool,
          keep,
          introduced,
          input.measureWordText,
          rngPairs,
          rngSide,
        );
        attempts++;
        if (!fixed) continue;
        aLang = fixed.aLang;
        pairs = toPairs(fixed.chosen);
        ({ edges, wheels, statics } = buildBoard(geometry, fixed.pairOfEdge, aLang, pairs));
        problem = labelGeometryProblem(wheels, statics, input.measureWordText);
      }
    }
    if (problem)
      throw new Error(
        problem.startsWith('pairs')
          ? `LEARN_GAME_INPUT_NOT_READY: word_wheels_pairs (${problem})`
          : `LEARN_GAME_INPUT_NOT_READY: word_wheels_label_geometry (${problem})`,
      );
    this.layoutId = layoutId;
    this.mirrorH = mirrorH;
    this.mirrorV = mirrorV;
    this.pairs = pairs!;
    this.edges = edges;
    this.wheels = wheels;
    this.statics = statics;
    this.assignAttempts = attempts;

    // 7–8: стартові кути ≥ 12° від кожного legal snap → жодного aligned контакту (§7).
    const measureWord = input.measureWordText;
    this.angles = this.wheels.map((w) =>
      startRotation(
        w.legal,
        rngRot,
        measureWord
          ? (a) => placeWheelWords(w.r, slotBoxes(w, a, measureWord)).every((p) => p.ok)
          : undefined,
      ),
    );
    this.initialRotations = [...this.angles];
    if (this.alignedContactCount() > 0 || this.isSolved())
      throw new Error('word wheels: invalid start state');

    this.pending.push({
      type: 'game05_level_started',
      at: 0,
      attempt_id: input.attempt_id,
      attempt_index: input.attempt_index,
      rng_seed: input.rng_seed,
      prng_algorithm_version: PRNG_ALGORITHM_VERSION,
      layout_catalog_version: LAYOUT_CATALOG_VERSION,
      layout_id: this.layoutId,
      mirror_h: this.mirrorH,
      mirror_v: this.mirrorV,
      active_contact_count: this.edges.length,
      static_count: this.statics.length,
      edge_pair_assignment: this.edges.map((e) => ({
        edge_id: e.edge_id,
        learning_item_id: this.pairs[e.pair_index]!.learning_item_id,
        sense_id: this.pairs[e.pair_index]!.sense_id,
      })),
      language_side_assignment: this.edges.map((e, i) => ({
        edge_id: e.edge_id,
        a_lang: aLang[i]!,
      })),
      initial_rotation_deg: this.initialRotations,
    });
  }

  get phase(): WordWheelsPhase {
    return this.phaseValue;
  }
  get isSuspended(): boolean {
    return this.suspended;
  }
  get activeTimeMs(): number {
    return this.nowMs;
  }
  get snapTotal(): number {
    return this.snapCount;
  }
  rotation(wheelIndex: number): number {
    return this.angles[wheelIndex]!;
  }

  /** Центри підписів кола відносно його центру при поточному куті (§5); ті самі правила, що й у preflight. */
  wordPositions(wheelIndex: number): { cx: number; cy: number }[] {
    const w = this.wheels[wheelIndex]!;
    return placeWheelWords(w.r, slotBoxes(w, this.angles[wheelIndex]!, this.measure));
  }

  /** Центр підпису статичного елемента (§5): від точки контакту до центру елемента, у межах поля. */
  staticLabelPosition(staticIndex: number): { cx: number; cy: number } {
    const st = this.statics[staticIndex]!;
    return staticLabelCenter(st, this.measure(st.text));
  }

  private get measure(): (text: string) => number {
    return this.input.measureWordText ?? ((t) => t.length * 7);
  }

  /** Неперервний поворот під час drag (§8): без оцінки правильності. */
  setDragRotation(wheelIndex: number, angle: number): void {
    if (this.phaseValue !== 'ACTIVE' || this.suspended) return;
    this.angles[wheelIndex] = mod(angle, 360);
  }

  /** pointer-up: snap до найближчого legal rotation (§8). Повертає канонічний кут. */
  snap(wheelIndex: number, fromAngle?: number): number {
    if (this.phaseValue !== 'ACTIVE') return this.angles[wheelIndex]!;
    const w = this.wheels[wheelIndex]!;
    const cur = mod(this.angles[wheelIndex]!, 360);
    let best = w.legal[0] ?? 0;
    for (const o of w.legal) if (angleDiff(cur, o) < angleDiff(cur, best)) best = o;
    this.angles[wheelIndex] = best;
    this.snapCount++;
    this.snapsByWheel[w.wheel_id] = (this.snapsByWheel[w.wheel_id] ?? 0) + 1;
    this.pending.push({
      type: 'game05_wheel_snap',
      at: this.nowMs,
      wheel_id: w.wheel_id,
      from_rotation: mod(fromAngle ?? cur, 360),
      to_rotation: best,
      snap_index: this.snapCount,
    });
    if (this.isSolved()) {
      this.phaseValue = 'SOLVED';
      this.pending.push({
        type: 'game05_level_solved',
        at: this.nowMs,
        active_duration_ms: this.nowMs,
        snap_count_total: this.snapCount,
        snaps_by_wheel: { ...this.snapsByWheel },
        layout_id: this.layoutId,
        pairs: this.pairs,
      });
    }
    return best;
  }

  /** Клавіатура (§8, §15): крок до наступного / попереднього legal rotation. */
  stepRotation(wheelIndex: number, dir: 1 | -1): number {
    if (this.phaseValue !== 'ACTIVE' || this.suspended) return this.angles[wheelIndex]!;
    const w = this.wheels[wheelIndex]!;
    const cur = mod(this.angles[wheelIndex]!, 360);
    const sorted = [...w.legal].sort((p, q) => p - q);
    const next =
      dir > 0
        ? (sorted.find((a) => a > cur + 0.5) ?? sorted[0]!)
        : ([...sorted].reverse().find((a) => a < cur - 0.5) ?? sorted.at(-1)!);
    this.angles[wheelIndex] = next;
    return this.snap(wheelIndex, cur);
  }

  /** Slot, що стоїть у напрямку `angle` (±7°, §9), або null. */
  slotAt(wheelIndex: number, angle: number): WheelSlot | null {
    const w = this.wheels[wheelIndex]!;
    const rot = this.angles[wheelIndex]!;
    let best: WheelSlot | null = null;
    let bestD = Infinity;
    for (const s of w.slots) {
      const d = angleDiff(s.baseAngle + rot, angle);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    return bestD <= WORD_WHEELS_V1.contactTolerance ? best : null;
  }

  /** §9: контакт correct — aligned + той самий pair + протилежні мови. Лише для логіки й тестів, не для UI (§10). */
  edgeCorrect(e: ContactEdge): boolean {
    const a = this.slotAt(e.a, e.angleA);
    if (!a) return false;
    const b =
      e.type === 'internal'
        ? this.slotAt(e.b, e.angleB!)
        : { pair_index: this.statics[e.b]!.pair_index, lang: this.statics[e.b]!.lang };
    if (!b) return false;
    return a.pair_index === b.pair_index && a.lang !== b.lang;
  }

  isSolved(): boolean {
    return this.edges.length > 0 && this.edges.every((e) => this.edgeCorrect(e));
  }

  /** Кількість контактів, де хоч один отвір стоїть у позиції контакту (для AC-06). */
  alignedContactCount(): number {
    let n = 0;
    for (const e of this.edges) {
      const a = this.slotAt(e.a, e.angleA);
      const b = e.type === 'internal' ? this.slotAt(e.b, e.angleB!) : null;
      if (a || b) n++;
    }
    return n;
  }

  pause(): void {
    if (this.phaseValue !== 'ACTIVE' || this.suspended) return;
    this.suspended = true;
    this.clock.suspend('manual_pause');
    this.pending.push({ type: 'suspended', at: this.nowMs });
  }
  onHidden(): void {
    this.pause();
  }
  resume(): void {
    if (!this.suspended) return;
    this.suspended = false;
    this.clock.resume('manual_pause');
    this.pending.push({ type: 'resumed', at: this.nowMs });
  }
  abandon(reason: string): void {
    if (this.phaseValue !== 'ACTIVE') return;
    this.phaseValue = 'ABANDONED';
    this.pending.push({
      type: 'game05_level_abandoned',
      at: this.nowMs,
      active_duration_ms: this.nowMs,
      snap_count_total: this.snapCount,
      exit_reason: reason,
    });
  }

  drainEvents(): WordWheelsEvent[] {
    const out = this.pending;
    this.pending = [];
    return out;
  }

  /** Лише рахує активний час (§11 SUSPENDED заморожує годинник). */
  frame(rafTimestampMs: number): WordWheelsEvent[] {
    const out = this.drainEvents();
    if (!SCENE_PHASES.has(this.phaseValue)) return out;
    for (const step of this.clock.frame(rafTimestampMs)) this.nowMs += step;
    return out;
  }
}

function dedupePool(items: readonly GameContentItem[]): GameContentItem[] {
  const seen = new Set<string>();
  const out: GameContentItem[] = [];
  // Порядок пулу — пріоритет оркестратора (§2: спершу активний batch, потім review-eligible); не сортуємо.
  for (const it of items) {
    const k = `${it.sense_id}|${it.english_display_form.toLowerCase()}|${it.ukrainian_display_form.toLowerCase()}`;
    if (seen.has(it.sense_id) || seen.has(k)) continue;
    seen.add(it.sense_id);
    seen.add(k);
    out.push(it);
  }
  return out;
}

/**
 * Стартовий кут (§7): ≥ 12° від кожного legal snap. Серед перших 120 draw перевага куту, за якого підписи кола
 * читаються (§5–§6, `readable`); якщо такого немає — перший кут із достатнім відступом.
 */
function startRotation(
  legal: readonly number[],
  rng: Pcg32,
  readable: (angle: number) => boolean = () => true,
): number {
  const clear = WORD_WHEELS_V1.startSnapClearance;
  let firstClear: number | null = null;
  for (let t = 0; t < 120; t++) {
    const a = rng.uniform(0, 360);
    if (!legal.every((b) => angleDiff(a, b) > clear)) continue;
    if (readable(a)) return a;
    firstClear ??= a;
  }
  if (firstClear !== null) return firstClear;
  const sorted = [...legal].sort((p, q) => p - q);
  let bestA = 17;
  let bestGap = -1;
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i]!;
    const b = i === sorted.length - 1 ? sorted[0]! + 360 : sorted[i + 1]!;
    if (b - a > bestGap) {
      bestGap = b - a;
      bestA = mod((a + b) / 2, 360);
    }
  }
  return bestA;
}

function slotBoxes(w: Wheel, rotation: number, measure: (t: string) => number) {
  return w.slots.map((sl) => ({
    angle: sl.baseAngle + rotation,
    width: measure(sl.text),
    height: WORD_WHEELS_V1.wordHeight,
  }));
}

/**
 * Підпис статичного елемента (§5): зсув від точки контакту до центру елемента на min(30, 0.54·r) LU (як у v14), потім
 * clamp bbox у межі поля з відступом `staticLabelMargin`.
 */
export function staticLabelCenter(
  st: Pick<StaticElement, 'x' | 'y' | 'r' | 'contact'>,
  width: number,
): { cx: number; cy: number } {
  const vx = st.x - st.contact.x;
  const vy = st.y - st.contact.y;
  const len = Math.hypot(vx, vy) || 1;
  const off = Math.min(30, st.r * 0.54);
  const m = WORD_WHEELS_V1.staticLabelMargin;
  const hw = width / 2 + m;
  const hh = WORD_WHEELS_V1.wordHeight / 2 + m;
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  return {
    cx: clamp(st.contact.x + (vx / len) * off, hw, WORD_WHEELS_V1.boardWidth - hw),
    cy: clamp(st.contact.y + (vy / len) * off, hh, WORD_WHEELS_V1.boardHeight - hh),
  };
}

/**
 * Geometry preflight підписів (§5, §6). Повертає опис першої проблеми або null:
 * - слова рухомого кола вміщуються з inset 7 LU і gap 5 LU за кожного legal snap і з кроком `labelCheckStep` між ними;
 * - статичний підпис цілий у полі й не перекритий жодним рухомим колом.
 */
export function labelGeometryProblem(
  wheels: readonly Wheel[],
  statics: readonly StaticElement[],
  measure: (text: string) => number,
): string | null {
  for (const w of wheels) {
    for (const a of checkAngles(w.legal))
      if (placeWheelWords(w.r, slotBoxes(w, a, measure)).some((p) => !p.ok))
        return `${w.wheel_id}@${a}`;
  }
  for (const st of statics) {
    const p = staticLabelProblem(st, measure(st.text), wheels);
    if (p) return `${st.static_id}:${p}`;
  }
  return null;
}

/** Кути, за яких перевіряються підписи кола: усі legal snaps і крок `labelCheckStep`, якщо заданий. */
function checkAngles(legal: readonly number[]): Set<number> {
  const step = WORD_WHEELS_V1.labelCheckStep;
  const angles = new Set(legal.map((a) => Math.round(a * 10) / 10));
  if (step > 0) for (let a = 0; a < 360; a += step) angles.add(a);
  return angles;
}

/** Статичний підпис (§5): цілий у полі й не перекритий рухомим колом. Опис проблеми або null. */
function staticLabelProblem(
  st: Pick<StaticElement, 'x' | 'y' | 'r' | 'contact'>,
  width: number,
  wheels: readonly { readonly x: number; readonly y: number; readonly r: number }[],
): string | null {
  const c = staticLabelCenter(st, width);
  const l = c.cx - width / 2;
  const r = c.cx + width / 2;
  const t = c.cy - WORD_WHEELS_V1.wordHeight / 2;
  const b = c.cy + WORD_WHEELS_V1.wordHeight / 2;
  if (l < 0 || t < 0 || r > WORD_WHEELS_V1.boardWidth || b > WORD_WHEELS_V1.boardHeight)
    return 'viewport';
  const wi = wheels.findIndex((w) => {
    const nx = Math.max(l, Math.min(w.x, r));
    const ny = Math.max(t, Math.min(w.y, b));
    return Math.hypot(w.x - nx, w.y - ny) < w.r;
  });
  return wi < 0 ? null : `covered_by_W${wi}`;
}

/** Розміщення слів усередині кола вздовж радіальної осі (§5, §6): inset 7 LU, gap ≥ 5 LU; детерміновано. */
export function placeWheelWords(
  r: number,
  entries: readonly { angle: number; width: number; height: number }[],
): { cx: number; cy: number; ok: boolean }[] {
  // Спершу з перевагою «не на отворі»; якщо так слова не розходяться — без неї (як у v14).
  const withHoles = placeGreedy(r, entries, true);
  return withHoles.every((p) => p.ok) ? withHoles : placeGreedy(r, entries, false);
}

/** Скільки слів кола не вміщується; 0 — рівно тоді, коли `placeWheelWords` розміщує всі (швидший порядок перевірки). */
function misfits(
  r: number,
  entries: readonly { angle: number; width: number; height: number }[],
): number {
  const bad = placeGreedy(r, entries, false).filter((p) => !p.ok).length;
  return bad === 0 || placeGreedy(r, entries, true).every((p) => p.ok) ? 0 : bad;
}

function placeGreedy(
  r: number,
  entries: readonly { angle: number; width: number; height: number }[],
  avoidHoles: boolean,
): { cx: number; cy: number; ok: boolean }[] {
  const inset = WORD_WHEELS_V1.wordInset;
  const inside = (cx: number, cy: number, w: number, h: number) =>
    [
      [cx - w / 2, cy - h / 2],
      [cx + w / 2, cy - h / 2],
      [cx - w / 2, cy + h / 2],
      [cx + w / 2, cy + h / 2],
    ].every(([x, y]) => Math.hypot(x!, y!) <= r - inset);
  const order = entries.map((e, i) => ({ ...e, i })).sort((p, q) => q.width - p.width || p.i - q.i);
  const placed: { l: number; r: number; t: number; b: number }[] = [];
  const out: { cx: number; cy: number; ok: boolean }[] = new Array(entries.length);
  // Отвори всіх slots кола — перешкоди для підписів (§5: отвір біля периметра, слово всередині).
  const holeR = WORD_WHEELS_V1.holeDiameter / 2 + WORD_WHEELS_V1.holeGap;
  const holes = entries.map((e) => ({
    x: Math.cos((e.angle * Math.PI) / 180) * (r - WORD_WHEELS_V1.holeInset),
    y: Math.sin((e.angle * Math.PI) / 180) * (r - WORD_WHEELS_V1.holeInset),
  }));
  for (const e of order) {
    const c = Math.cos((e.angle * Math.PI) / 180);
    const s = Math.sin((e.angle * Math.PI) / 180);
    let best: { cx: number; cy: number; pen: number; holePen: number; rho: number } | null = null;
    for (let rho = r - 18; rho >= Math.max(14, r * 0.22); rho -= 3) {
      const cx = c * rho;
      const cy = s * rho;
      if (!inside(cx, cy, e.width, e.height)) continue;
      const rect = {
        l: cx - e.width / 2,
        r: cx + e.width / 2,
        t: cy - e.height / 2,
        b: cy + e.height / 2,
      };
      let pen = 0;
      // Отвір — м'яка перевага (не впливає на ok): жорстка вимога відкидала б більшість рівнів зі словами Stage 1.
      let holePen = 0;
      for (const h of avoidHoles ? holes : []) {
        const nx = Math.max(rect.l, Math.min(h.x, rect.r));
        const ny = Math.max(rect.t, Math.min(h.y, rect.b));
        if (Math.hypot(h.x - nx, h.y - ny) < holeR) holePen++;
      }
      for (const p of placed) {
        const g = WORD_WHEELS_V1.wordGap;
        if (!(rect.r + g <= p.l || p.r + g <= rect.l || rect.b + g <= p.t || p.b + g <= rect.t)) {
          const ix = Math.max(0, Math.min(rect.r, p.r) - Math.max(rect.l, p.l));
          const iy = Math.max(0, Math.min(rect.b, p.b) - Math.max(rect.t, p.t));
          pen += 120 + ix * iy;
        }
      }
      if (
        !best ||
        pen < best.pen ||
        (pen === best.pen && holePen < best.holePen) ||
        (pen === best.pen && holePen === best.holePen && rho > best.rho)
      )
        best = { cx, cy, pen, holePen, rho };
    }
    const pick = best ?? { cx: c * r * 0.3, cy: s * r * 0.3, pen: Infinity, holePen: 0, rho: 0 };
    placed.push({
      l: pick.cx - e.width / 2,
      r: pick.cx + e.width / 2,
      t: pick.cy - e.height / 2,
      b: pick.cy + e.height / 2,
    });
    out[e.i] = { cx: pick.cx, cy: pick.cy, ok: pick.pen === 0 };
  }
  return out;
}
