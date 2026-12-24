/**
 * Застосунок учня на даних сервера (Self Mode і класний контекст, D-40): HOME і LEARN — Arch v1.4 F.1 Progress / Learning.
 * UI не приймає доменних рішень (ТЗ §22): листки, «сьогодні N нових», блок слів і причини — з сервера.
 * Новий блок створюється лише коли next-activity = new_block (ТЗ §20.8); повтор команди — тим самим ключем (§22.2).
 * D-41 (власник 26.11): блок — 5 слів → картки → одна випадкова гра → перевірка до 20 слів (нові + вивчені) →
 * наступний блок. «Перевірити» — `CheckFlow` (план з сервера).
 */
import type { LearningContext, UserProfile } from '@ew/contracts';
import type {
  CreateLearningBlockResponse,
  LearningBlock,
  NextActivitySnapshot,
  ProgressView,
} from '@ew/contracts/learning';
import {
  AppShell,
  Button,
  Card,
  GraphPaper,
  PageTransition,
  StatusMarker,
  Text,
} from '@ew/design-system';
import { useCallback, useEffect, useRef, useState } from 'react';
import { type ApiClient, newIdempotencyKey } from '../api/client';
import { apiMessage } from '../api/messages';
import { AssessmentFlow } from './assessment';
import { CheckFlow } from './check-flow';
import { GAMES } from './catalog';
import {
  blockMarks,
  chooseBlockGame,
  type GameOrderId,
  markCardsSeen,
  readGameProgress,
} from './games-progress';
import { ArcadeGame } from './arcade-games';
import { recordLabel } from './game-records';
import { failedGames } from './recall-gate';
import { LIVE_GAME_IDS, LiveGame, type LiveGameId } from './live-games';
import { GamesScreen, HomeScreen, LearnScreen } from './screens';
import { useCardExposures } from './use-card-exposures';
import type { LearnData, StudentPage } from './types';
import { playWordAudio, WordPictogram } from './word-media';
import { useGameSound } from '../games/game-audio';

type Page = StudentPage | 'settings';
const PAGES: Page[] = ['home', 'learn', 'tests', 'games', 'settings'];

function readPage(): Page {
  const p = new URLSearchParams(window.location.search).get('p') as Page | null;
  return p && PAGES.includes(p) ? p : 'home';
}

function readGame(): LiveGameId | null {
  const g = new URLSearchParams(window.location.search).get('g') as LiveGameId | null;
  return g && LIVE_GAME_IDS.includes(g) ? g : null;
}

type Load<T> =
  { status: 'loading' } | { status: 'ok'; data: T } | { status: 'error'; message: string };

const BLOCK_SIZE = 5; // ТЗ §8.4: блок з 5; денна ціль 10 = дві частини

/** Число з payload рішення сервера; немає (старіший сервер) — null. */
function payloadCount(next: NextActivitySnapshot, key: string): number | null {
  const v = next.payload[key];
  return typeof v === 'number' ? v : null;
}

/** Пояснення, чому нових слів зараз немає (рішення scheduler'а, ТЗ §20.8). */
function reasonText(next: NextActivitySnapshot): string {
  const reason = next.payload.reason;
  switch (next.activity_type) {
    case 'done_for_now':
      if (reason === 'daily_target_reached')
        return 'На сьогодні нові слова вивчено. Повертайся завтра!';
      if (reason === 'backlog_hard_limit' || reason === 'paused_by_review')
        return 'Спершу перевір слова, які вже вчиш, — відкрий «Перевірити».';
      return 'Нових слів зараз немає.';
    case 'test':
      // Кінець списку: нових слів не лишилося — не обіцяти їх після перевірки.
      return payloadCount(next, 'new_words_left') === 0
        ? 'Слова чекають на перевірку — відкрий «Перевірити».'
        : 'Слова чекають на перевірку — відкрий «Перевірити». Після перевірки відкриються нові слова.';
    case 'practice':
    case 'confirm':
      return 'Спершу повтори вивчені слова — відкрий «Перевірити».';
    case 'immediate_stop':
      return 'Навчання зараз недоступне.';
    default:
      return 'Продовжуй з тими словами, що вже вчиш.';
  }
}

/**
 * Стан дня для «Вивчати» (D-52). `new_items_today` рахує слова, картки яких відкрито, а не вивчено: без цього
 * «На сьогодні все вивчено» з'являлось, щойно відкрито другу п'ятірку, і навіть після проваленої перевірки
 * (перевірка ігор 14.12.2026). Слова відкритого блоку ще вчаться, тож вони лишаються в лічильнику.
 * Наприкінці короткого списку слів менше за денну ціль: лічильник обмежено тим, що справді лишилося (сервер).
 */
export function dayState(
  next: NextActivitySnapshot,
  dailyTarget: number,
  introduced: number,
): { newToday: number; note: string | null } {
  const open = next.active_block;
  const openNew =
    open && open.block_kind !== 'relearn'
      ? (payloadCount(next, 'block_words_left') ?? open.items.length)
      : 0;
  const left = payloadCount(next, 'new_words_left');
  const toOpen = Math.min(Math.max(0, dailyTarget - introduced), left ?? dailyTarget);
  const newToday = Math.min(dailyTarget, toOpen + openNew);
  const note = (() => {
    switch (next.activity_type) {
      case 'test':
        return 'Лишилося пройти перевірку';
      case 'practice':
      case 'confirm':
        return 'Спершу повтори вивчені слова';
      case 'learn':
        return openNew > 0 ? null : 'Повтори слова з перевірки';
      case 'new_block':
        if (left === 0 && next.payload.targetStatus !== 'reached')
          return (payloadCount(next, 'carried_words') ?? 0) > 0
            ? 'Повтори слова з перевірки'
            : 'Нових слів поки немає';
        return newToday === 0 && next.payload.targetStatus !== 'reached'
          ? 'Далі — наступні слова'
          : null;
      default:
        return null;
    }
  })();
  return { newToday, note };
}

export function StudentLive({
  api,
  profile,
  context,
  onSignOut,
  onNewRecoveryCode,
  notice,
  classInfo = null,
}: {
  api: ApiClient;
  profile: UserProfile;
  context: LearningContext;
  onSignOut: () => void;
  onNewRecoveryCode: () => void;
  /** Помилка дії з налаштувань (напр. не вдалося видати новий код відновлення). */
  notice?: string | null;
  /** Класний контекст (D-40): вивіска класу на HOME — назва класу й викладач (DS v1.4 §9B); Self — null. */
  classInfo?: { name: string; teacherName: string } | null;
}) {
  const [page, setPage] = useState<Page>(readPage);
  const [gameId, setGameId] = useState<LiveGameId | null>(readGame);
  const [progress, setProgress] = useState<Load<ProgressView>>({ status: 'loading' });
  const [next, setNext] = useState<Load<NextActivitySnapshot>>({ status: 'loading' });
  const [block, setBlock] = useState<LearningBlock | null>(null);
  const [blockError, setBlockError] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  /**
   * D-52: обов'язкову десятку дня зараховано — нові слова далі лише за бажанням («Вчити ще 10 слів»). Значення —
   * state_version, на якому учень погодився; після наступної зарахованої десятки питаємо знову.
   */
  const [moreAt, setMoreAt] = useState<number | null>(null);
  const blockKey = useRef<string | null>(null);
  const creating = useRef(false);
  /** Один повтор після конфлікту версії (стан міг змінитись в іншій вкладці); далі — помилка, без циклу. */
  const conflicts = useRef(0);
  const base = `/api/v1/contexts/${context.context_id}`;
  const cards = useCardExposures(api, block);
  const { shown, played } = cards;
  useEffect(() => {
    if (page === 'learn') shown();
  }, [index, page, block, shown]);
  // ТЗ §9.2: картка знайомства сама вимовляє слово, якщо є озвучка; браузер може заборонити автозапуск —
  // тоді слово звучить після натиску на кнопку озвучки.
  const autoItem = page === 'learn' ? block?.items[index] : undefined;
  useEffect(() => {
    const url = autoItem?.media?.audio_en_url;
    if (!autoItem || !url) return;
    const id = autoItem.learning_item_id;
    const t = window.setTimeout(() => playWordAudio(url, () => played(id)), 450);
    return () => window.clearTimeout(t);
  }, [autoItem, played]);

  const fetchState = useCallback(
    () =>
      Promise.all([
        api.get<ProgressView>(`${base}/progress`),
        api.get<NextActivitySnapshot>(`${base}/next-activity`),
      ]),
    [api, base],
  );
  const apply = useCallback(([p, n]: Awaited<ReturnType<typeof fetchState>>) => {
    setProgress(
      p.ok ? { status: 'ok', data: p.data } : { status: 'error', message: apiMessage(p.code) },
    );
    setNext(
      n.ok ? { status: 'ok', data: n.data } : { status: 'error', message: apiMessage(n.code) },
    );
    if (n.ok && n.data.active_block) setBlock(n.data.active_block);
    // D-41: відкритого блоку немає (зіграно або перевірено) — наступний створиться на «Вчити».
    else if (n.ok) setBlock(null);
  }, []);
  const refresh = useCallback(() => fetchState().then(apply), [fetchState, apply]);
  /**
   * D-41: блок зіграно або перевірку завершено — наступний блок (нові слова чи повторення) створиться на «Вчити».
   * Повертає свіжу next-activity, щоб вирішити, куди йти далі.
   */
  const afterCheck = useCallback(async () => {
    setBlock(null);
    setIndex(0);
    const r = await fetchState();
    apply(r);
    return r[1].ok ? r[1].data.activity_type : null;
  }, [fetchState, apply]);

  useEffect(() => {
    let live = true;
    void fetchState().then((r) => {
      if (live) apply(r);
    });
    return () => {
      live = false;
    };
  }, [fetchState, apply]);

  useEffect(() => {
    const onPop = () => {
      setPage(readPage());
      setGameId(readGame());
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const go = useCallback((p: Page) => {
    const q = new URLSearchParams(window.location.search);
    q.delete('g');
    q.delete('f');
    setGameId(null);
    if (p === 'home') q.delete('p');
    else q.set('p', p);
    const qs = q.toString();
    window.history.pushState(null, '', qs ? `?${qs}` : window.location.pathname);
    setPage(p);
    window.scrollTo(0, 0);
  }, []);

  /**
   * `learn` — гра навчального циклу з «Вчити» (D-41: одна випадкова гра блоку, потім «відміть слова» і «Далі»);
   * без нього — вільна гра зі сторінки «Ігри» (усі п'ять відкриті, власник 26.11 22:07).
   */
  const play = useCallback((id: string, learn = false) => {
    if (!LIVE_GAME_IDS.includes(id as LiveGameId)) return;
    const q = new URLSearchParams(window.location.search);
    q.set('p', 'games');
    q.set('g', id);
    if (learn) q.set('f', 'learn');
    else q.delete('f');
    window.history.pushState(null, '', `?${q.toString()}`);
    setPage('games');
    setGameId(id as LiveGameId);
    window.scrollTo(0, 0);
  }, []);

  /** D-52: обов'язкову десятку дня зараховано — далі «Вчити ще 10 слів?» замість автоматичного нового блоку. */
  const dailyDone =
    next.status === 'ok' &&
    next.data.activity_type === 'new_block' &&
    next.data.payload.targetStatus === 'reached' &&
    // Список закінчився — «ще 10 слів» пропонувати нічого.
    payloadCount(next.data, 'new_words_left') !== 0 &&
    !block &&
    moreAt !== next.data.state_version;
  // LEARN: якщо scheduler пропонує новий блок і активного немає — створюємо (той самий ключ при повторі).
  // D-41 (власник 26.11 21:00: «коли я клікаю «Вивчити слова», мені має показувати карточки словами і видавати …
  // ігри»): блок створюється лише на «Вчити» — спершу картки, потім гра (замінює 24.11 «так само й на сторінці ігор»).
  useEffect(() => {
    if (page !== 'learn' || block || creating.current || dailyDone) return;
    // D-41: `learn` без відкритого блоку — слова, не вгадані в перевірці: блок повторення.
    const wanted =
      next.status === 'ok' &&
      (next.data.activity_type === 'new_block' ||
        (next.data.activity_type === 'learn' && !next.data.active_block));
    if (!wanted) return;
    creating.current = true;
    blockKey.current ??= newIdempotencyKey();
    void api
      .command<CreateLearningBlockResponse>(
        `${base}/learning-blocks`,
        { expected_state_version: next.data.state_version },
        blockKey.current,
      )
      .then(async (r) => {
        creating.current = false;
        if (r.ok) {
          conflicts.current = 0;
          blockKey.current = null;
          setBlockError(null);
          setBlock(r.data);
          setIndex(0);
          await refresh();
          return;
        }
        if (r.code === 'STATE_VERSION_CONFLICT' && conflicts.current < 1) {
          conflicts.current += 1;
          blockKey.current = null;
          await refresh();
          return;
        }
        setBlockError(
          r.code !== 'ITEM_NOT_ELIGIBLE'
            ? apiMessage(r.code)
            : context.literacy_mode === 'pre_reader'
              ? 'Слова для твого режиму ще готуються (потрібна озвучка). Загляни трохи згодом.'
              : 'Нові слова ще готуються. Загляни трохи згодом.',
        );
      });
  }, [api, base, block, context.literacy_mode, next, page, refresh, dailyDone]);

  const p = progress.status === 'ok' ? progress.data : null;
  const day =
    p && next.status === 'ok'
      ? dayState(next.data, p.daily_target, p.new_items_today)
      : { newToday: 0, note: null };
  const userName = profile.display_name ?? profile.username;

  let body: React.ReactNode;
  if (progress.status === 'error' || next.status === 'error') {
    const message =
      progress.status === 'error' ? progress.message : next.status === 'error' ? next.message : '';
    body = (
      <Card className="st-learn__empty" seed={351}>
        <StatusMarker status="error">{message}</StatusMarker>
        <Button variant="secondary" onClick={() => void refresh()}>
          Спробувати ще раз
        </Button>
      </Card>
    );
  } else if (!p || next.status === 'loading') {
    body = (
      <Text tone="muted" className="st-loading">
        Завантажую…
      </Text>
    );
  } else if (next.data.activity_type === 'assessment' && page !== 'settings') {
    // ТЗ §10, EC-ASMT-001: без завершеного вхідного контролю словниковий прогрес закритий (сервер, ADR-0010).
    body = (
      <AssessmentFlow
        api={api}
        contextId={context.context_id}
        preReader={context.literacy_mode === 'pre_reader'}
        onDone={() => {
          void refresh();
          go('home');
        }}
      />
    );
  } else if (page === 'home') {
    body = (
      <HomeScreen
        data={{
          userName,
          newToday: day.newToday,
          todayNote: day.note,
          // D-45 (власник 27.11): листок — лише після перевірки; зіграні слова — лічильник на «Перевірити».
          greenLeaves: p.leaves.green,
          awaitingCheck: p.leaves.pending ?? 0,
          dayDone:
            next.status === 'ok' &&
            next.data.activity_type === 'new_block' &&
            next.data.payload.targetStatus === 'reached',
          classInfo,
        }}
        go={go}
      />
    );
  } else if (page === 'learn' && dailyDone) {
    // D-52 (власник 02.12): «Обов'язкова десятка — раз на день … завтрашня обов'язкова десятка відкриється завтра.
    // Сьогодні ще можна за бажанням вчити додаткові десятки».
    body = (
      <Card className="st-learn__empty" seed={343}>
        <Text as="h1" variant="h2">
          10 слів на сьогодні вивчено!
        </Text>
        <Text variant="bodyLarge">
          Наступні обов’язкові 10 слів відкриються завтра. А сьогодні можеш за бажанням вивчити ще
          10.
        </Text>
        <Button onClick={() => next.status === 'ok' && setMoreAt(next.data.state_version)}>
          Вчити ще 10 слів
        </Button>
        <Button variant="secondary" onClick={() => go('home')}>
          На головну
        </Button>
      </Card>
    );
  } else if (page === 'learn') {
    body = <LearnScreen data={learnData()} {...learnHandlers()} />;
  } else if (page === 'games') {
    // D-43 (власник 27.11.2026): «кнопка ігри це окрема історія… працюємо на рекорди… сторінка з доступом до всіх
    // ігор незалежно від того скільки гравець вивчив слів». Усі п'ять ігор відкриті завжди, на картці — рекорд гравця
    // розділу «Ігри» (до старту гри). Навчальний цикл (одна гра блоку) — через «Вчити» (D-41).
    const games = {
      checkReady: next.data.activity_type === 'test',
      nextWords:
        (block?.block_id ?? next.data.active_block?.block_id)
          ? undefined
          : next.data.activity_type === 'new_block'
            ? ('new' as const)
            : next.data.activity_type === 'learn' && !next.data.active_block
              ? ('relearn' as const)
              : undefined,
      games: GAMES.games.map((g) => ({
        ...g,
        status: 'open' as const,
        record: recordLabel(context.context_id, g.id as GameOrderId, 'arcade'),
      })),
    };
    body = (
      <GamesScreen
        data={games}
        onPlay={(id) => play(id)}
        onLearn={() => go('learn')}
        onCheck={() => go('tests')}
      />
    );
  } else if (page === 'tests') {
    // D-41 / ADR-0015: перевірка — нові слова блоку + вивчені, до 20; план і питання — із сервера.
    body = (
      <CheckFlow
        key={`${next.data.state_version}:${p.leaves.green}:${p.new_items_today}`}
        api={api}
        contextId={context.context_id}
        onDone={() => {
          void afterCheck();
          go('home');
        }}
        onLearn={() => {
          void afterCheck();
          go('learn');
        }}
      />
    );
  } else {
    body = (
      <Card className="st-learn__empty" seed={371}>
        <Text as="h1" variant="h2">
          Налаштування
        </Text>
        {notice && <StatusMarker status="error">{notice}</StatusMarker>}
        <SoundSetting />
        <Button variant="secondary" onClick={onNewRecoveryCode}>
          Новий код відновлення
        </Button>
        <Button variant="secondary" onClick={onSignOut}>
          Вийти
        </Button>
      </Card>
    );
  }

  function learnData(): LearnData {
    const items = block?.items ?? [];
    const current = items[Math.min(index, Math.max(0, items.length - 1))];
    // Частини дня: блок 1 — слова 1–5, блок 2 — 6–10 (ТЗ §8.4; рішення власника 11.11: «10 = 5 + 5»).
    const introduced = p?.new_items_today ?? 0;
    const partsCount = Math.max(2, Math.ceil((p?.daily_target ?? 10) / BLOCK_SIZE));
    // D-52: додаткові десятки за день — знову «Частина 1 з 2», «Частина 2 з 2».
    const blockNo = ((Math.max(1, Math.ceil(introduced / BLOCK_SIZE)) - 1) % partsCount) + 1;
    const viewedNow = current
      ? cards.viewed.size + (cards.viewed.has(current.learning_item_id) ? 0 : 1)
      : 0;
    // D-41: блок повторення — слова, не вгадані в перевірці; одна частина замість «Частина N з 2».
    const parts =
      block?.block_kind === 'relearn'
        ? [
            {
              label: 'Повторимо слова з перевірки',
              total: items.length,
              done: Math.min(items.length, viewedNow),
            },
          ]
        : Array.from(
            { length: Math.max(2, Math.ceil((p?.daily_target ?? 10) / BLOCK_SIZE)) },
            (_, i) => ({
              label: `Частина ${i + 1} з ${Math.max(2, Math.ceil((p?.daily_target ?? 10) / BLOCK_SIZE))}`,
              total: BLOCK_SIZE,
              // Точки поточної частини — переглянуті картки (ТЗ §9.2: спершу 5 карток, потім ігри).
              done:
                i + 1 < blockNo
                  ? BLOCK_SIZE
                  : i + 1 === blockNo && current
                    ? Math.min(
                        BLOCK_SIZE,
                        cards.viewed.size + (cards.viewed.has(current.learning_item_id) ? 0 : 1),
                      )
                    : 0,
            }),
          );
    return {
      newToday: day.newToday,
      todayNote: day.note,
      parts,
      card: current
        ? {
            en: current.english_form,
            uk: current.ukrainian_meaning,
            transcription: current.transcription ?? undefined,
            pictogram: current.media.image_url ? (
              <WordPictogram src={current.media.image_url} className="st-learn__pict" />
            ) : undefined,
          }
        : null,
      message:
        blockError ??
        (next.status === 'ok' &&
        (next.data.activity_type === 'new_block' ||
          (next.data.activity_type === 'learn' && !next.data.active_block))
          ? 'Готую слова…'
          : next.status === 'ok'
            ? reasonText(next.data)
            : undefined),
    };
  }

  function learnHandlers() {
    const items = block?.items ?? [];
    const n = items.length;
    const move = (to: number) => {
      cards.complete(index);
      setIndex(to);
    };
    const allViewed =
      n > 0 && items.every((it, i) => i === index || cards.viewed.has(it.learning_item_id));
    // Наступна непереглянута картка після поточної (по колу), інакше — наступна за порядком.
    const nextUnseen = () => {
      for (let k = 1; k < n; k++) {
        const j = (index + k) % n;
        if (!cards.viewed.has(items[j]!.learning_item_id)) return j;
      }
      return Math.min(index + 1, n - 1);
    };
    const cur = items[Math.min(index, Math.max(0, n - 1))];
    const audio = cur?.media.audio_en_url;
    return {
      onAudio:
        audio && cur
          ? () => playWordAudio(audio, () => cards.played(cur.learning_item_id))
          : undefined,
      // по колу, як на 02_LEARN: обидві стрілки завжди активні, коли карток більше однієї
      onPrev: n > 1 ? () => move((index - 1 + n) % n) : undefined,
      onNext: n > 1 ? () => move((index + 1) % n) : undefined,
      // Доки не переглянуто всі 5 карток — «Далі»; потім «Почати вивчати» → ігри (ТЗ §9.2).
      startLabel: n === 0 || allViewed ? undefined : 'Далі',
      onStart:
        n === 0 || allViewed
          ? () => {
              if (n > 0) cards.complete(index);
              // ТЗ §9.2: після 5 карток — LEARN-сесія. D-41: одна випадкова гра блоку — не та, що в попередньому
              // блоці, і не та, у яку з цими словами вже грали.
              if (block) markCardsSeen(context.context_id, block.block_id);
              const marks = block ? readGameProgress(context.context_id, block.block_id) : {};
              const own = block
                ? chooseBlockGame(
                    context.context_id,
                    block.block_id,
                    blockMarks(marks, block.items.length),
                    block.played_game_ids ?? [],
                    // D-52: незараховані ігри цього блоку (тут, на цьому пристрої) — дати іншу.
                    failedGames(context.context_id, block.block_id),
                  )
                : null;
              if (own) play(own, true);
              else go('games');
            }
          : () => move(nextUnseen()),
    };
  }

  // Гра — на весь екран, поза AppShell: сцена 390×620 LU масштабується contain (Shared §6).
  if (
    page === 'games' &&
    gameId &&
    !(next.status === 'ok' && next.data.activity_type === 'assessment')
  )
    return (
      <GraphPaper className="ew-root">
        {new URLSearchParams(window.location.search).get('f') !== 'learn' ? (
          // D-43: вільна гра зі сторінки «Ігри» — уся база слів, окремий рекорд, без фактів показів.
          <ArcadeGame
            key={gameId}
            api={api}
            contextId={context.context_id}
            gameId={gameId}
            onExit={() => go('games')}
            onPlay={(id) => play(id)}
          />
        ) : (
          <LiveGame
            // новий блок — новий пакет слів
            // D-52: інша гра того самого блоку («гру не зараховано») — свіжий стан обгортки.
            key={`${
              block?.block_id ??
              (next.status === 'ok' ? next.data.active_block?.block_id : null) ??
              'none'
            }:${gameId}`}
            api={api}
            contextId={context.context_id}
            gameId={gameId}
            onExit={() => {
              void refresh();
              go('games');
            }}
            onLearn={() => go('learn')}
            // Інша гра навчального циклу лишається навчальною (раніше «До гри» відкривала вільну гру).
            onPlay={(id) =>
              play(id, new URLSearchParams(window.location.search).get('f') === 'learn')
            }
            playedGameIds={block?.played_game_ids ?? []}
            learnFlow={new URLSearchParams(window.location.search).get('f') === 'learn'}
            onCheck={() => {
              // D-41: гру блоку пройдено — блок закрито. Далі: 10 слів зіграно → перевірка, інакше наступні 5 слів
              // (або повторення невгаданих).
              void afterCheck().then((kind) => go(kind === 'test' ? 'tests' : 'learn'));
            }}
          />
        )}
      </GraphPaper>
    );

  return (
    <GraphPaper className="ew-root">
      <AppShell
        userName={userName}
        onHome={() => go('home')}
        onBack={page === 'home' ? undefined : () => go('home')}
        onSettings={() => go('settings')}
      >
        <PageTransition routeKey={page}>{body}</PageTransition>
      </AppShell>
    </GraphPaper>
  );
}

/** План 2.9 / 1.1: один перемикач звуку для всього застосунку — ігри, перевірка, звук помилки. */
function SoundSetting() {
  const [on, setOn] = useGameSound();
  return (
    <Button variant="secondary" aria-pressed={on} onClick={() => setOn(!on)}>
      {on ? 'Звук: увімкнено' : 'Звук: вимкнено'}
    </Button>
  );
}
