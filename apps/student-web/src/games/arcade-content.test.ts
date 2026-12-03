import type { ArcadeInputItem, ArcadeInputPackage } from '@ew/contracts/learning';
import { describe, expect, it } from 'vitest';
import {
  ARCADE_SAFE_PICKS,
  ArcadeWordFeed,
  arcadeCycleTargets,
  arcadePackage,
  typosAllowed,
} from './arcade-content';
import { laneRunnerContent, platformJumpMisspellings, toContentItem } from './live-content';

const NO_MEDIA = { image_url: null, audio_en_url: null, audio_uk_url: null };
let n = 0;
const word = (familiarity: ArcadeInputItem['familiarity'], en = `w${n}`): ArcadeInputItem => {
  n += 1;
  const id = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  return {
    learning_item_id: id,
    sense_id: null,
    content_version_id: id,
    english_form: en,
    ukrainian_meaning: `слово ${n}`,
    accepted_answers: [],
    lane_runner_typos: [`${en}x`, `${en}q`],
    media: NO_MEDIA,
    familiarity,
  };
};
const pkg = (items: ArcadeInputItem[]): ArcadeInputPackage => ({
  input_version: 'arcade-input-v1-draft',
  typo_ruleset_version: 'typo-ruleset-v1',
  context_id: '00000000-0000-4000-8000-000000000000',
  seed: 'arcade-test',
  items,
});

describe('arcadePackage (D-43)', () => {
  it('D-51: у кожній п’ятірці 2 відомі й 3 ті, що вчиш, або нові', () => {
    const known = Array.from({ length: 30 }, () => word('known'));
    const learning = [word('learning')];
    const fresh = Array.from({ length: 20 }, () => word('new'));
    const p = arcadePackage(pkg([...known, ...learning, ...fresh]), () => 0);
    const id = (i: { learning_item_id: string }) => i.learning_item_id;
    expect(p.block_items.map(id)).toEqual(
      [known[0]!, learning[0]!, fresh[0]!, known[1]!, fresh[1]!].map(id),
    );
    // Наступні п'ятірки (пул) — так само змішані: гравець із вивченими словами бачить і нові.
    const knownIds = new Set(known.map(id));
    const all = [...p.block_items, ...p.known_items];
    for (let s = 0; s + 5 <= 25; s += 5) {
      expect(all.slice(s, s + 5).filter((i) => knownIds.has(i.learning_item_id))).toHaveLength(2);
    }
    // Нові закінчились — далі відомі.
    expect(all.slice(-5).every((i) => knownIds.has(i.learning_item_id))).toBe(true);
    // Дистрактори — не цілі, нові першими.
    const targetIds = new Set(p.block_items.map((i) => i.learning_item_id));
    expect(p.extra_items.every((i) => !targetIds.has(i.learning_item_id))).toBe(true);
    expect(p.extra_items[0]!.learning_item_id).toBe(fresh[2]!.learning_item_id);
  });

  it('гравець без відомих слів — усі цілі з бази (ігри відкриті незалежно від вивченого)', () => {
    const fresh = Array.from({ length: 12 }, () => word('new'));
    const p = arcadePackage(pkg(fresh), () => 0);
    expect(p.block_items).toHaveLength(5);
    expect(p.extra_items.length).toBeGreaterThanOrEqual(7);
  });

  it(`нове слово — без помилок, доки не обрано правильно ${ARCADE_SAFE_PICKS} рази`, () => {
    const k = word('known');
    const fresh = word('new');
    const learn = word('learning');
    expect(typosAllowed(k, 0)).toBe(true);
    expect(typosAllowed(fresh, ARCADE_SAFE_PICKS - 1)).toBe(false);
    expect(typosAllowed(fresh, ARCADE_SAFE_PICKS)).toBe(true);
    expect(typosAllowed(learn, 0)).toBe(false);

    const picks: Record<string, number> = { [learn.learning_item_id]: ARCADE_SAFE_PICKS };
    const p = arcadePackage(
      pkg([k, fresh, learn, ...Array.from({ length: 5 }, () => word('new'))]),
      (id) => picks[id] ?? 0,
    );
    const misspell = platformJumpMisspellings(p);
    const all = [...p.block_items, ...p.known_items];
    const byId = (id: string) => toContentItem(all.find((i) => i.learning_item_id === id)!);
    expect(misspell(byId(k.learning_item_id))).toHaveLength(2);
    expect(misspell(byId(fresh.learning_item_id))).toHaveLength(0);
    expect(misspell(byId(learn.learning_item_id))).toHaveLength(2);
    // Lane Runner: пасток для нового слова немає (fail-closed — його форми вважаються справжніми словами).
    const lr = laneRunnerContent(p);
    expect(lr.isRealWord(`${fresh.english_form}x`)).toBe(true);
    expect(lr.isRealWord(`${k.english_form}x`)).toBe(false);
  });
});

describe('arcadeCycleTargets (D-49)', () => {
  it('нові п’ятірки для циклів безкінечних Catch / Pop Rush — у змішаному порядку, по колу', () => {
    const known = Array.from({ length: 12 }, () => word('known'));
    const fresh = Array.from({ length: 8 }, () => word('new'));
    const p = arcadePackage(pkg([...known, ...fresh]), () => 0);
    const next = arcadeCycleTargets(p);
    const ids = (xs: readonly { learning_item_id: string }[]) => xs.map((i) => i.learning_item_id);
    const all = [...p.block_items, ...p.known_items].map((i) => i.learning_item_id);
    expect(ids(next(0))).toEqual(all.slice(0, 5));
    expect(ids(next(1))).toEqual(all.slice(5, 10));
    const sets = Math.floor(all.length / 5);
    expect(ids(next(sets))).toEqual(ids(next(0)));
  });
});

describe('ArcadeWordFeed (D-56: усі слова бази)', () => {
  const freshPage = (count: number) => pkg(Array.from({ length: count }, () => word('new')));
  const ids = (list: readonly { learning_item_id: string }[]) =>
    list.map((i) => i.learning_item_id);

  it('довантажує наступні сторінки заздалегідь — п’ятірки не повторюються, доки є нові слова бази', async () => {
    const pages = [freshPage(10), freshPage(10), freshPage(10)];
    const asked: string[] = [];
    const feed = new ArcadeWordFeed(
      arcadePackage(pages[0]!, () => 0),
      async (page, round) => {
        asked.push(`${round}:${page}`);
        return round === 0 ? (pages[page] ?? pkg([])) : pkg([]);
      },
      () => 0,
    );
    expect(feed.loadedFives).toBe(2);
    feed.nextTargets(0); // до кінця 2 п'ятірки — просить сторінку 1
    await feed.fetchMore();
    expect(asked[0]).toBe('0:1');
    await feed.fetchMore();
    expect(feed.loadedFives).toBe(6);
    const seen = new Set<string>();
    for (let c = 0; c < 6; c++) for (const id of ids(feed.nextTargets(c))) seen.add(id);
    expect(seen.size).toBe(30);
  });

  it('уся база пройдена — новий прохід із новим seed; мережа впала — п’ятірки по колу', async () => {
    let calls = 0;
    const feed = new ArcadeWordFeed(
      arcadePackage(freshPage(5), () => 0),
      async (page, round) => {
        calls++;
        if (round === 0) return pkg([]); // сторінка 1 порожня → новий прохід
        return page === 0 ? freshPage(5) : null;
      },
      () => 0,
    );
    expect(await feed.fetchMore()).toBe(1);
    expect(calls).toBe(2);
    expect(await feed.fetchMore()).toBe(0); // мережа: null
    expect(ids(feed.nextTargets(5))).toEqual(ids(feed.nextTargets(1)));
  });

  it('лише відомі слова в базі — без безкінечного циклу запитів', async () => {
    let calls = 0;
    const feed = new ArcadeWordFeed(
      arcadePackage(freshPage(5), () => 0),
      async () => {
        calls++;
        return pkg([word('known')]);
      },
      () => 0,
    );
    expect(await feed.fetchMore()).toBe(0);
    expect(await feed.fetchMore()).toBe(0);
    expect(calls).toBe(2);
  });
});
