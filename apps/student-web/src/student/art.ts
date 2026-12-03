/**
 * Графіка екранів учня з затверджених PNG (scripts/ui-art/extract_home.py, extract_icons.py).
 * HOME і навігація — у векторі (scripts/ui-art/vectorize.py): сцена поділена на нерухомий пейзаж і крону,
 * яка гойдається; хмари й вивіска — окремі векторні шари.
 */
import gameIntro from '../art/games-intro.svg';
import game01 from '../art/game-01.svg';
import game02 from '../art/game-02.svg';
import game03 from '../art/game-03.svg';
import game04 from '../art/game-04.svg';
import game05 from '../art/game-05.svg';
import dCrown from '../art/home-desktop-scene-crown.svg';
import dFront from '../art/home-desktop-scene-front.svg';
import dLand from '../art/home-desktop-scene-land.svg';
import mCloud1 from '../art/home-mobile-cloud-1.svg';
import mCloud2 from '../art/home-mobile-cloud-2.svg';
import mCloud3 from '../art/home-mobile-cloud-3.svg';
import mCloud4 from '../art/home-mobile-cloud-4.svg';
import mCrown from '../art/home-mobile-scene-crown.svg';
import mFront from '../art/home-mobile-scene-front.svg';
import mLand from '../art/home-mobile-scene-land.svg';
import sceneMeta from '../art/home-scene.json';
import sceneVector from '../art/home-scene-vector.json';
import results from '../art/icon-results.svg';
import moreCards from '../art/more-cards.svg';
import navGames from '../art/nav-games.svg';
import navLearn from '../art/nav-learn.svg';
import navTests from '../art/nav-tests.svg';
import testByPicture from '../art/test-by-picture.svg';
import testFindEnglish from '../art/test-find-english.svg';
import testFindTranslation from '../art/test-find-translation.svg';
import testListenWrite from '../art/test-listen-write.svg';
import testNoMistake from '../art/test-no-mistake.svg';
import testRecallEnglish from '../art/test-recall-english.svg';
import wordApple from '../art/word-apple.webp';

export interface SceneArt {
  /** Пейзаж, стовбур і земля — нерухомі. */
  land: string;
  /** Крона, що тримається на стовбурі; гойдається навколо `pivot` (% сцени). */
  crown: string;
  /** 0 план (власник 26.11): квіти й трава поверх дерева, біля основи стовбура; не гойдається з кроною. */
  front: string;
  pivot: number[];
  width: number;
  height: number;
  clouds: { src: string; rect: number[] }[];
  /** Рамка вивіски класу й поле тексту (% ), виміряні на PNG; саму вивіску малює ручка (class-sign.tsx). */
  sign: { rect: number[]; inner: number[] };
  /** Кінці гілок, % від сцени, у порядку рівномірного заповнення крони. */
  leafSlots: number[][];
  /**
   * Пейзаж ширший за сцену (власник 24.11: «розширити ілюстрацію за деревом»): ліве зміщення й ширина малюнка
   * землі у % ширини сцени. Дерево, листя й вивіска лишаються в координатах сцени; поза екраном пейзаж обрізається.
   */
  landBleed: [left: number, width: number];
}

/** Полотно пейзажу (px малюнка) і зсув сцени в ньому — з генератора (bg2.py: OX, WD). */
const LAND_CANVAS = {
  desktop: { offset: 1500 - 760, width: 5048, scene: 3567 },
  mobile: { offset: 120, width: 2288, scene: 2048 },
} as const;

function scene(
  key: 'desktop' | 'mobile',
  land: string,
  crown: string,
  front: string,
  clouds: string[],
): SceneArt {
  const m = sceneMeta[key];
  return {
    land,
    crown,
    front,
    pivot: sceneVector[key].pivot,
    width: m.scene.width,
    height: m.scene.height,
    clouds: m.clouds.map((c, i) => ({ src: clouds[i] ?? '', rect: c.rect })),
    sign: { rect: m.sign.rect, inner: m.sign.inner },
    leafSlots: m.leafSlots,
    landBleed: [
      (LAND_CANVAS[key].offset / LAND_CANVAS[key].scene) * 100,
      (LAND_CANVAS[key].width / LAND_CANVAS[key].scene) * 100,
    ],
  };
}

/**
 * Сцену HOME перемальовано штрихом ручки (DS-08) за композицією 01_HOME (власник 19.11–24.11,
 * `claude/DELTA_design_home_tree.md`). Desktop — та сама сцена, розширена в боки: пагорби, кипариси, кущі й трава
 * продовжуються до країв; дерево, вивіска й листя — на тих самих місцях відносно дерева. Хмари — спільні.
 */
const clouds = [mCloud1, mCloud2, mCloud3, mCloud4];
export const homeArt = {
  desktop: scene('desktop', dLand, dCrown, dFront, clouds),
  mobile: scene('mobile', mLand, mCrown, mFront, clouds),
};

export const navArt = { learn: navLearn, games: navGames, tests: navTests };

/** Колода карток LEARN: 778 × 896 px, поле передньої картки у % (extract_icons.learn_stack). */
/** Колода LEARN: розмір і поле слова виміряні на PNG; саму колоду малює ручка (learn-deck.tsx). */
export const learnStackArt = {
  width: 778,
  height: 896,
  field: [11.05, 3.79, 76.35, 89.06],
};

export const testArt: Record<string, string> = {
  'find-english': testFindEnglish,
  'find-translation': testFindTranslation,
  'by-picture': testByPicture,
  'no-mistake': testNoMistake,
  'listen-write': testListenWrite,
  'recall-english': testRecallEnglish,
};

export const testsArt = { results, moreCards };

export const gameArt: Record<string, string> = {
  'GAME-01': game01,
  'GAME-02': game02,
  'GAME-03': game03,
  'GAME-04': game04,
  'GAME-05': game05,
};
export const gamesIntroArt = gameIntro;

/** Синтетична піктограма для перегляду LEARN (затверджена графіка з 02_LEARN). */
export const demoPictogram = wordApple;
