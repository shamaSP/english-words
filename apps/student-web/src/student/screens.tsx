/**
 * Екрани учня HOME / LEARN / TESTS / GAMES за затвердженими PNG (DS v1.4, D-16). Лише відображення:
 * дані й рішення (замок, кількість слів, листки) приходять пропсами; екрани нічого не рахують і не зберігають.
 * Ілюстрації — графіка з самих PNG (scripts/ui-art), не перемальована.
 */
import {
  ArtIcon,
  Button,
  Card,
  IconButton,
  Motion,
  NavCard,
  StepDots,
  Sticker,
  Text,
  uiArt,
} from '@ew/design-system';
import { LearnCardFrame, LearnDeck, Tape } from './learn-deck';
import { useCallback, useEffect, useId, useState } from 'react';
import {
  demoPictogram,
  gameArt,
  gamesIntroArt,
  homeArt,
  learnStackArt,
  navArt,
  testArt,
  testsArt,
} from './art';
import { HomeScene } from './home-scene';
import type { GamesData, HomeData, LearnData, StudentPage, TestsData } from './types';
import { useMedia } from './use-media';
import { fitWord } from './word-fit';
import './student.css';

export { demoPictogram };

type Go = (page: StudentPage) => void;

/** «1 нове слово», «3 нові слова», «10 нових слів». */
export function newWords(n: number): string {
  const d = n % 10;
  const h = n % 100;
  if (d === 1 && h !== 11) return `${n} нове слово`;
  if (d >= 2 && d <= 4 && (h < 12 || h > 14)) return `${n} нові слова`;
  return `${n} нових слів`;
}

const todayLine = (n: number) => (n > 0 ? `Сьогодні ${newWords(n)}` : 'На сьогодні все вивчено');

/** D-45: «1 слово чекає перевірки», «3 слова чекають перевірки», «10 слів чекають перевірки». */
export function awaitingLine(n: number): string {
  const d = n % 10;
  const h = n % 100;
  if (d === 1 && h !== 11) return `${n} слово чекає перевірки`;
  if (d >= 2 && d <= 4 && (h < 12 || h > 14)) return `${n} слова чекають перевірки`;
  return `${n} слів чекають перевірки`;
}

/** Посилання, що працює і як звичайний href, і як перехід без перезавантаження. */
function nav(go: Go, page: StudentPage) {
  return {
    href: `?p=${page}`,
    onClick: (e: { preventDefault(): void }) => {
      e.preventDefault();
      go(page);
    },
  };
}

const WIDE = '(min-width: 720px)';

function Art({ src, className }: { src: string; className?: string }) {
  return <img src={src} alt="" aria-hidden="true" draggable={false} className={className} />;
}

// ---------------------------------------------------------------- HOME
export function HomeScreen({ data, go }: { data: HomeData; go: Go }) {
  const wide = useMedia(WIDE);
  return (
    <div className="st-home">
      <div className="st-home__stage">
        <HomeScene
          art={wide ? homeArt.desktop : homeArt.mobile}
          leaves={data.greenLeaves}
          classInfo={data.classInfo}
          leafSize={wide ? 30 : 32}
        />
      </div>
      <nav className="st-home__nav" aria-label="Розділи">
        {[
          <NavCard
            key="learn"
            size="large"
            tint="green"
            title="Вивчати"
            subtitle="Нові слова на картках"
            // План 2.4 (оцінка 02.12): стан дня — лічильником, видимим і на телефоні (підзаголовок там схований).
            badge={
              data.dayDone
                ? 'День зараховано — можна вчити ще'
                : (data.todayNote ?? todayLine(data.newToday))
            }
            media={<Art src={navArt.learn} />}
            {...nav(go, 'learn')}
          />,
          <NavCard
            key="games"
            tint="yellow"
            title="Ігри"
            subtitle={'Грай на рекорд\nз різними словами'}
            media={<Art src={navArt.games} />}
            {...nav(go, 'games')}
          />,
          <NavCard
            key="tests"
            tint="blue"
            title="Перевірити"
            subtitle={'Перевір, які слова\nти вже знаєш'}
            badge={data.awaitingCheck ? awaitingLine(data.awaitingCheck) : undefined}
            media={<Art src={navArt.tests} />}
            {...nav(go, 'tests')}
          />,
        ].map((card, i) => (
          <Motion pattern="enter" index={i + 1} key={card.key} className="st-home__navitem">
            {card}
          </Motion>
        ))}
      </nav>
    </div>
  );
}

// ---------------------------------------------------------------- LEARN
export function LearnScreen({
  data,
  onPrev,
  onNext,
  onAudio,
  onStart,
  startLabel,
}: {
  data: LearnData;
  onPrev?: () => void;
  onNext?: () => void;
  onAudio?: () => void;
  onStart?: () => void;
  /** Підпис великої кнопки, доки не переглянуто всі картки (напр. «Далі»). */
  startLabel?: string;
}) {
  const { card } = data;
  // Анімація зміни картки: попередня картка відлітає (вперед — ліворуч геть, назад — у колоду),
  // нова піднімається з колоди або повертається зліва. Стан навчання анімація не несе (DS §10).
  // Зміна картки: кожна картка отримує клас входу один раз — при появі — і більше його не змінює
  // (інакше анімація повторювалась би). Попередня картка живе, доки не дограє вихід (або запасний таймер).
  type Dir = 'next' | 'prev';
  const [pendingDir, setPendingDir] = useState<Dir>('next');
  const [view, setView] = useState<{
    card: LearnData['card'];
    enter: 'first' | Dir;
    seq: number;
    leaving: { card: NonNullable<LearnData['card']>; dir: Dir; id: number } | null;
  }>({ card, enter: 'first', seq: 0, leaving: null });
  if ((card?.en ?? null) !== (view.card?.en ?? null)) {
    const both = Boolean(view.card && card);
    setPendingDir('next'); // «Далі» та інші переходи без стрілки — вперед
    setView({
      card,
      enter: both ? pendingDir : 'first',
      seq: view.seq + 1,
      leaving: both && view.card ? { card: view.card, dir: pendingDir, id: view.seq + 1 } : null,
    });
  }
  const leaving = view.leaving;
  const dropLeaving = useCallback(
    (id: number) => setView((v) => (v.leaving?.id === id ? { ...v, leaving: null } : v)),
    [],
  );
  useEffect(() => {
    if (!leaving) return;
    // запасний вихід: якщо animationend не прийде (вкладку сховали, «менше руху»)
    const t = window.setTimeout(() => dropLeaving(leaving.id), 900);
    return () => window.clearTimeout(t);
  }, [leaving, dropLeaving]);
  const go = (d: Dir, fn?: () => void) =>
    fn &&
    (() => {
      setPendingDir(d);
      fn();
    });
  return (
    <div className="st-learn">
      <header className="st-learn__head">
        <Art src={navArt.learn} className="st-learn__sprout" />
        <div>
          <Text as="h1" variant="h1" className="st-title">
            Вивчати слова
          </Text>
          <Text variant="bodyLarge" className="st-subtitle">
            {data.todayNote ?? todayLine(data.newToday)}
          </Text>
        </div>
      </header>
      <div className="st-learn__parts">
        {data.parts.map((part) => (
          <div className="st-learn__part" key={part.label}>
            <Text variant="label" className="st-learn__partlabel">
              {part.label}
            </Text>
            <StepDots
              total={part.total}
              filled={part.done}
              label={`${part.label}: ${part.done} з ${part.total}`}
              seed={part.label.length * 3}
            />
          </div>
        ))}
      </div>
      {card ? (
        <div className="st-learn__deck">
          <IconButton
            icon="art:prev"
            label="Попереднє слово"
            onClick={go('prev', onPrev)}
            disabled={!onPrev}
            className="st-learn__nav st-learn__nav--prev"
          />
          <div
            className="st-learn__stack"
            style={{ aspectRatio: `${learnStackArt.width} / ${learnStackArt.height}` }}
          >
            <LearnDeck />
            {leaving && (
              <LearnCard
                key={`out-${leaving.id}`}
                card={leaving.card}
                className={`st-card--out-${leaving.dir}`}
                inert
                onAnimationEnd={() => dropLeaving(leaving.id)}
              />
            )}
            <LearnCard
              key={card.en}
              card={card}
              className={view.enter === 'first' ? 'st-card--first' : `st-card--in-${view.enter}`}
              onAudio={onAudio}
            />
          </div>
          <IconButton
            icon="art:next"
            label="Наступне слово"
            onClick={go('next', onNext)}
            disabled={!onNext}
            className="st-learn__nav st-learn__nav--next"
          />
        </div>
      ) : (
        <Card className="st-learn__empty" seed={341}>
          <Text variant="bodyLarge">{data.message ?? 'Нових слів зараз немає.'}</Text>
        </Card>
      )}
      {(card || onStart) && (
        <Button
          tint="green"
          iconEnd="art:arrowRight"
          className="st-learn__start st-bigbtn"
          onClick={onStart}
        >
          {startLabel ?? (card ? 'Почати вивчати' : 'До ігор')}
        </Button>
      )}
    </div>
  );
}

/** Лицьова картка слова: рамка ручкою + стікер зі скотчем + слово (3 кеглі, D-42), транскрипція, переклад, озвучка. */
function LearnCard({
  card,
  className,
  inert,
  onAudio,
  onAnimationEnd,
}: {
  card: NonNullable<LearnData['card']>;
  className: string;
  inert?: boolean;
  onAudio?: () => void;
  onAnimationEnd?: () => void;
}) {
  const [fx, fy, fw, fh] = learnStackArt.field;
  // D-42: один із трьох кеглів за шириною слова — слово завжди в межах картки.
  const fit = fitWord(card.en);
  return (
    <div
      className={`st-card ${className}`}
      aria-hidden={inert || undefined}
      inert={inert || undefined}
      onAnimationEnd={(e) => e.target === e.currentTarget && onAnimationEnd?.()}
    >
      <LearnCardFrame />
      <div
        className="st-learn__field"
        style={{ left: `${fx}%`, top: `${fy}%`, width: `${fw}%`, height: `${fh}%` }}
      >
        {card.pictogram && (
          <div className="st-learn__stickerwrap">
            <Sticker className="st-learn__sticker">{card.pictogram}</Sticker>
            <Tape />
          </div>
        )}
        <p
          className={`st-learn__word st-learn__word--s${fit.size}${fit.wraps ? ' st-learn__word--wrap' : ''}`}
          style={{ fontSize: `${fit.fontCqi}cqi` }}
          lang="en"
        >
          {card.en}
        </p>
        {card.transcription && (
          <p className="st-learn__ipa" lang="en">
            {card.transcription}
          </p>
        )}
        <p className="st-learn__uk">{card.uk}</p>
        {/* кнопка озвучки є на макеті завжди; поки аудіо слова немає — неактивна з поясненням */}
        <IconButton
          icon="art:speaker"
          label={onAudio ? `Прослухати слово ${card.en}` : `Озвучка слова ${card.en} ще готується`}
          onClick={onAudio}
          disabled={!onAudio}
          className="st-learn__audio"
        />
      </div>
    </div>
  );
}

/** «2 частини по 5 слів» або «частини: 5 і 3 слова», якщо частини різні. */
function partsLabel(parts: number[]): string {
  const n = parts.length;
  const word = n >= 2 && n <= 4 ? 'частини' : 'частин';
  return parts.every((p) => p === parts[0])
    ? `${n} ${word} по ${parts[0]} слів`
    : `Частини: ${parts.join(' + ')} слів`;
}

// ---------------------------------------------------------------- TESTS
export function TestsScreen({
  data,
  onRepeat,
  onMore,
}: {
  data: TestsData;
  onRepeat?: (testId: string) => void;
  onMore?: () => void;
}) {
  const reasonId = useId();
  const wide = useMedia(WIDE);
  const { more } = data;
  return (
    <div className="st-tests">
      <Text as="h1" variant="h1" className="ew-visually-hidden">
        Перевірити
      </Text>
      <ul className="st-tests__grid">
        {data.tests.map((t, i) => (
          <Motion as="li" pattern="enter" index={i} key={t.id}>
            <Card tint="blue" className="st-test" seed={420 + i * 9}>
              <div className="st-test__top">
                {testArt[t.id] && <Art src={testArt[t.id] ?? ''} className="st-test__icon" />}
                <Text as="h2" variant="h3" className="st-test__title">
                  {t.title}
                </Text>
                {t.done && (
                  <img
                    src={uiArt.done}
                    alt="Пройдено"
                    className="st-test__done"
                    draggable={false}
                  />
                )}
              </div>
              <Text className="st-test__desc">{t.description}</Text>
              <StepDots
                total={t.total}
                filled={t.score}
                tone="success"
                label={`Правильних відповідей: ${t.score} з ${t.total}`}
                seed={430 + i * 11}
              />
              <p className="st-test__score" aria-hidden="true">
                <span className="st-test__num">{t.score}</span>
                <span className="st-test__of"> / {t.total}</span>
              </p>
              <Button tint="mint" icon="art:repeat" onClick={() => onRepeat?.(t.id)}>
                Повторити
              </Button>
            </Card>
          </Motion>
        ))}
      </ul>
      <section className="st-tests__results" aria-labelledby="st-results">
        {wide ? (
          <details className="st-results-box" open={wide}>
            <summary className="st-results-box__head">
              <Art src={testsArt.results} className="st-results-box__icon" />
              <Text as="h2" variant="h2" id="st-results" className="st-title">
                Результати
              </Text>
              <ArtIcon name="chevron" size={28} className="st-results-box__chev" />
            </summary>
            <ol className="st-results">
              {data.tests.map((t, i) => (
                <li key={t.id}>
                  <span className="st-results__n">{i + 1}.</span>
                  <span>{t.title}</span>
                  <span className="st-results__v">
                    <strong>{t.score}</strong> / {t.total}
                  </span>
                </li>
              ))}
            </ol>
          </details>
        ) : (
          <Card tint="blue" className="st-results-card" seed={470}>
            <details className="st-results-box">
              <summary className="st-results-box__head">
                <Art src={testsArt.results} className="st-results-box__icon" />
                <Text as="h2" variant="h2" id="st-results" className="st-title">
                  Результати
                </Text>
                <ArtIcon name="chevron" size={28} className="st-results-box__chev" />
              </summary>
              <ol className="st-results">
                {data.tests.map((t, i) => (
                  <li key={t.id}>
                    <span className="st-results__n">{i + 1}.</span>
                    <span>{t.title}</span>
                    <span className="st-results__v">
                      <strong>{t.score}</strong> / {t.total}
                    </span>
                  </li>
                ))}
              </ol>
            </details>
          </Card>
        )}
      </section>
      <section className="st-tests__more" aria-labelledby="st-more">
        <Art src={testsArt.moreCards} className="st-more__art" />
        <div className="st-more__body">
          <Text as="h2" variant="h2" id="st-more" className="st-title">
            Вивчити ще {more.count} слів
          </Text>
          {more.parts.length > 1 && (
            <Text className="st-more__parts">{partsLabel(more.parts)}</Text>
          )}
          {/* DS v1.4 §2.5: один компонент, два стани; замок і текст причини несуть стан разом */}
          {more.locked ? (
            <>
              <Text id={reasonId} className="st-more__reason">
                {more.reason}
              </Text>
              <Button
                tint="blue"
                icon="art:lock"
                disabled
                aria-describedby={reasonId}
                className="st-bigbtn"
              >
                Вивчити ще {more.count} слів
              </Button>
            </>
          ) : (
            <Motion pattern="enter">
              <Button tint="mint" icon="art:play" onClick={onMore} className="st-bigbtn">
                Почати
              </Button>
            </Motion>
          )}
        </div>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------- GAMES
export function GamesScreen({
  data,
  onPlay,
  onLearn,
  onCheck,
}: {
  data: GamesData;
  onPlay?: (gameId: string) => void;
  /** Перехід до карток, коли ігри ще закриті (D-37). */
  onLearn?: () => void;
  /** D-41: до перевірки, коли слова блоку зіграно. */
  onCheck?: () => void;
}) {
  return (
    <div className="st-games">
      <header className="st-games__intro">
        <Text as="h1" variant="h1" className="st-title">
          Грай і вивчай
        </Text>
        <Text variant="bodyLarge" className="st-subtitle">
          {data.single
            ? 'Для цих слів випала гра. Після кожних 10 слів — перевірка: правильні відповіді стануть листками на дереві.'
            : 'Ігри допомагають краще запам’ятовувати нові слова. Обирай гру, тренуйся і відкривай слова у цікавий спосіб.'}
        </Text>
        <Art src={gamesIntroArt} className="st-games__introart" />
        {data.checkReady && (
          <div className="st-games__gate">
            <Text variant="bodyLarge">10 слів зіграно — час перевірити, що запам’яталось.</Text>
            {onCheck && <Button onClick={onCheck}>До перевірки</Button>}
          </div>
        )}
        {data.nextWords && !data.checkReady && (
          <div className="st-games__gate">
            <Text variant="bodyLarge">
              {data.nextWords === 'relearn'
                ? 'Деякі слова в перевірці не вдалися — повторимо їх на картках і в іншій грі.'
                : 'Далі — нові слова на картках, потім гра.'}
            </Text>
            {onLearn && <Button onClick={onLearn}>Вчити далі</Button>}
          </div>
        )}
        {data.cardsPending && (
          <div className="st-games__gate">
            <Text variant="bodyLarge">
              Спершу прогорни всі картки з новими словами — тоді відкриються ігри.
            </Text>
            {onLearn && <Button onClick={onLearn}>До карток</Button>}
          </div>
        )}
      </header>
      {data.games.map((g, i) => (
        <Motion pattern="enter" index={i + 1} key={g.id} className="st-games__item">
          <Card tint="blue" className="st-game" seed={510 + i * 9}>
            {gameArt[g.id] && <Art src={gameArt[g.id] ?? ''} className="st-game__art" />}
            <Text as="h2" variant="h3" className="st-game__title">
              {i + 1}. {g.title}
            </Text>
            <Text className="st-game__desc">{g.description}</Text>
            {g.record !== undefined && (
              <Text className="st-game__record" variant="label" tone="muted">
                {g.record === null ? 'Рекорду ще немає' : `Твій рекорд: ${g.record}`}
              </Text>
            )}
            {g.status === 'done' && <Text className="st-game__status">✓ Пройдено</Text>}
            {g.available === false ? (
              <Button disabled aria-label={`${g.title}: скоро`}>
                Скоро
              </Button>
            ) : g.status === 'skipped' ? (
              <Text className="st-game__status" tone="muted">
                Пропущено: не підходить до слів цього блоку
              </Text>
            ) : g.status === 'locked' ? (
              <Text className="st-game__status" tone="muted">
                {data.cardsPending
                  ? 'Відкриється після карток нових слів'
                  : `Відкриється після гри «${data.games[i - 1]?.title}»`}
              </Text>
            ) : (
              <Button
                tint="mint"
                icon="art:play"
                onClick={() => onPlay?.(g.id)}
                aria-label={`${g.status === 'done' ? 'Зіграти ще раз' : 'Грати'}: ${g.title}`}
              >
                {g.status === 'done' ? 'Зіграти ще раз' : 'Грати'}
              </Button>
            )}
          </Card>
        </Motion>
      ))}
    </div>
  );
}
