/**
 * Єдина точка входу для ручного тестування: /__test.
 * Збирає всі внутрішні сторінки (демо ігор, оболонка, екрани, UI-kit) в одному списку. Без входу й без API.
 * Не є продуктовим екраном і не входить у навігацію (DS v1.3 §5A.3). Нова внутрішня сторінка → новий рядок у SECTIONS.
 */
import { Divider, GraphPaper, Text } from '@ew/design-system';
import './uikit.css';

type Entry = { href: string; label: string; note?: string };
type Section = { title: string; entries: Entry[] };

export const SECTIONS: Section[] = [
  {
    title: 'Прототип без входу (справжні екрани й логіка сервера в браузері)',
    entries: [{ href: '/demo', label: 'Відкрити застосунок', note: 'профіль → навчання → ігри' }],
  },
  {
    title: 'Ігри (демо на синтетичних словах)',
    entries: [
      { href: '/__games/catch', label: 'GAME-01 Catch' },
      { href: '/__games/pop-rush', label: 'GAME-02 Pop Rush' },
      { href: '/__games/lane-runner', label: 'GAME-03 Lane Runner' },
      { href: '/__games/platform-jump', label: 'GAME-04 Platform Jump' },
      { href: '/__games/word-wheels', label: 'GAME-05 Word Wheels' },
    ],
  },
  {
    title: 'Оболонка учня (синтетичні дані)',
    entries: [
      { href: '/__ui-kit/app?p=home', label: 'Головна', note: 'клас' },
      { href: '/__ui-kit/app?p=home&ctx=self', label: 'Головна', note: 'Self Mode' },
      { href: '/__ui-kit/app?p=learn', label: 'Вивчення' },
      { href: '/__ui-kit/app?p=tests', label: 'Тести' },
      { href: '/__ui-kit/app?p=tests&more=open', label: 'Тести', note: '«Ще» відкрито' },
      { href: '/__ui-kit/app?p=games', label: 'Ігри', note: '«Грати» відкриває демо' },
    ],
  },
  {
    title: 'Екрани профілю',
    entries: [
      { href: '/__ui-kit/screens?s=profile', label: 'Профіль' },
      { href: '/__ui-kit/screens?s=profile-error', label: 'Профіль', note: 'помилка мережі' },
      { href: '/__ui-kit/screens?s=literacy', label: 'Перевірка читання' },
      { href: '/__ui-kit/screens?s=ready', label: 'Готово' },
      { href: '/__ui-kit/screens?s=recovery-code', label: 'Код відновлення' },
      { href: '/__ui-kit/screens?s=recover', label: 'Відновлення пароля' },
      { href: '/__ui-kit/screens?s=recover-error', label: 'Відновлення', note: 'помилка' },
      { href: '/__ui-kit/screens?s=teacher', label: 'Вчитель', note: 'очікує підтвердження' },
    ],
  },
  {
    title: 'Дизайн-система',
    entries: [{ href: '/__ui-kit', label: 'UI-kit: атоми й рух' }],
  },
];

/** Ігри чинного набору, яких ще немає в коді. Усі п'ять реалізовано (#63, #64) — перелік порожній. */
export const NOT_READY: string[] = [];

export default function TestHub() {
  return (
    <GraphPaper className="ew-root uikit">
      <main className="uikit__page">
        <Text as="h1" variant="display">
          Тестування
        </Text>
        <Text tone="muted">Усі сторінки для перевірки в одному місці.</Text>
        {SECTIONS.map((section) => (
          <section className="uikit__section" key={section.title}>
            <Divider />
            <Text as="h2" variant="label">
              {section.title}
            </Text>
            <ul className="testhub__list">
              {section.entries.map((e) => (
                <li key={e.href}>
                  <a className="testhub__link" href={e.href}>
                    {e.label}
                    {e.note ? <span className="testhub__note"> · {e.note}</span> : null}
                  </a>
                </li>
              ))}
              {section.title.startsWith('Ігри')
                ? NOT_READY.map((g) => (
                    <li key={g} className="testhub__link testhub__note">
                      {g} · ще не реалізовано
                    </li>
                  ))
                : null}
            </ul>
          </section>
        ))}
      </main>
    </GraphPaper>
  );
}
