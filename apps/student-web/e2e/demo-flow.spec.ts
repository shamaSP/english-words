/**
 * Шлях нового учня в прототипі /demo (PGlite у браузері, без сервера):
 * профіль → код відновлення → перевірка читання → вхідний контроль → картки → гра (вихід із підтвердженням, план 1.4)
 * → тест-панель демо (слова до перевірки) → перевірка → результат. Плюс axe (WCAG 2.2 AA) на ключових екранах.
 *
 * Гру навчального циклу обирає сервер випадково (D-41), тож тест не грає її, а перевіряє вихід «Назад до навчання»
 * з підтвердженням; слова переводить до перевірки тест-панель демо. Відповіді в перевірці — перший варіант: тест
 * перевіряє, що цикл проходить до кінця без помилок, а не правильність відповідей.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const QUESTION = /Обери переклад|Обери|Як правильно|Що означає|Послухай|Склади слово/;
const NEXT = ['Продовжити', 'Далі', 'Почати', 'Почати вивчати', 'Почати перевірку'];

async function mainText(page: Page): Promise<string> {
  const main = page.locator('main');
  return (await main.count()) ? main.first().innerText() : page.locator('body').innerText();
}

async function axe(page: Page, screen: string): Promise<void> {
  // @axe-core/playwright тягне свою копію типів playwright-core — поведінка та сама.
  const r = await new AxeBuilder({ page: page as never })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    // Тест-панель демо — службова, не частина продукту.
    .exclude('.demo-bar')
    .analyze();
  const serious = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(
    serious.map((v) => `${v.id}: ${v.nodes.length}`),
    `axe на екрані «${screen}»`,
  ).toEqual([]);
}

/** Відповісти на питання першим доступним варіантом (або скласти слово з усіх букв). */
async function answer(page: Page, text: string): Promise<boolean> {
  const main = page.locator('main');
  if (text.includes('Склади слово')) {
    const check = main.getByRole('button', { name: 'Перевірити', exact: true });
    if (!(await check.count())) return false;
    const letters = page.getByLabel('Букви', { exact: true }).getByRole('button');
    if (!(await letters.and(page.locator(':enabled')).count()) && !(await check.isEnabled()))
      return false;
    for (let i = 0; i < 20; i++) {
      const enabled = letters.and(page.locator(':enabled'));
      if (!(await enabled.count())) break;
      await enabled.first().click();
    }
    await check.click();
    return true;
  }
  const names = (await main.getByRole('button').and(page.locator(':enabled')).allInnerTexts())
    .map((s) => s.trim())
    .filter((s) => s && !['Далі', 'Почати', 'Послухати', 'Перевірити'].includes(s));
  if (names.length < 2) return false;
  await main
    .getByRole('button', { name: names[0]!, exact: true })
    .first()
    .click({ timeout: 2_000 });
  return true;
}

test('новий учень проходить цикл від профілю до результату перевірки', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/demo');
  await expect(page.getByText('Хто ви?')).toBeVisible({ timeout: 60_000 });
  await axe(page, 'профіль');

  let readyBlocks = 0;
  let leftGame = false;
  let panelUsed = false;
  let checked = false;
  let unknown = 0;
  const seen = new Set<string>();

  for (let i = 0; i < 300; i++) {
    const t = await mainText(page);
    if (process.env.E2E_TRACE) console.log(i, t.slice(0, 80).replace(/\n/g, ' | '));
    try {
      if (t.trim().length < 40 && t.trim().endsWith('…')) {
        await page.waitForTimeout(500);
      } else if (t.includes('Хто ви?')) {
        await page.getByLabel('Рік народження').fill('2010');
        await page.getByRole('button', { name: 'Далі', exact: true }).click();
      } else if (t.includes('Я записав(ла) код')) {
        if (!(await page.getByRole('checkbox', { name: 'Я записав(ла) код' }).isChecked()))
          await page.getByText('Я записав(ла) код', { exact: true }).click();
        const next = page.getByRole('button', { name: 'Далі', exact: true });
        await expect(next).toBeEnabled();
        await next.click();
      } else if (t.includes('Знайди такий самий')) {
        const label = await page
          .locator('[aria-label^="Зразок:"]')
          .first()
          .getAttribute('aria-label');
        await page.getByRole('button', { name: label!.split(':')[1]!.trim(), exact: true }).click();
      } else if (t.includes('Напиши так само')) {
        const label = await page
          .locator('[aria-label^="Зразок:"]')
          .first()
          .getAttribute('aria-label');
        await page.getByLabel('Твоя відповідь').fill(label!.split(':')[1]!.replace(/\s/g, ''));
        await page.getByRole('button', { name: 'Далі', exact: true }).click();
      } else if (t.includes('Подивимось, які слова ти вже знаєш')) {
        await page.getByRole('button', { name: 'Почати', exact: true }).click();
      } else if (t.includes('Перевірку завершено')) {
        seen.add('check-result');
        await axe(page, 'результат перевірки');
        break;
      } else if (page.url().includes('/demo') && (await page.getByLabel('Розділи').count())) {
        // HOME
        if (!seen.has('home')) {
          seen.add('home');
          await axe(page, 'дерево');
        }
        const sections = page.getByLabel('Розділи');
        if (readyBlocks < 2) await sections.getByText('Вивчати', { exact: true }).click();
        else if (!checked) {
          checked = true;
          await sections.getByText('Перевірити', { exact: true }).click();
        } else break;
      } else if (
        !leftGame &&
        ((await page.getByRole('button', { name: 'Назад до навчання' }).count()) ||
          ((await page.getByRole('button', { name: 'Назад', exact: true }).count()) &&
            !t.includes('Вивчати слова') &&
            !t.includes('Перевір')))
      ) {
        // Гра навчального циклу: вихід — лише через підтвердження (план 1.4).
        const learnBack = page.getByRole('button', { name: 'Назад до навчання' });
        await (
          (await learnBack.count())
            ? learnBack
            : page.getByRole('button', { name: 'Назад', exact: true })
        )
          .first()
          .click();
        const dialog = page.getByRole('alertdialog', { name: 'Вийти з гри?' });
        await expect(dialog).toBeVisible();
        await dialog.getByRole('button', { name: 'Вийти до навчання' }).click();
        leftGame = true;
        seen.add('game-exit-confirm');
      } else if (leftGame && t.includes('Почати вивчати') && readyBlocks < 2 && !panelUsed) {
        if (!seen.has('cards')) {
          seen.add('cards');
          await axe(page, 'картки');
        }
        await page.getByRole('button', { name: 'Слова блоку — до перевірки' }).click();
        readyBlocks += 1;
        panelUsed = true;
      } else if (panelUsed && t.includes('Вивчати слова')) {
        await page.getByRole('button', { name: 'Назад', exact: true }).first().click();
        panelUsed = false;
      } else if (QUESTION.test(t)) {
        if (!(await answer(page, t))) await page.waitForTimeout(300);
        else if (!seen.has('question')) seen.add('question');
      } else {
        let clicked = false;
        for (const name of NEXT) {
          const b = page.locator('main').getByRole('button', { name, exact: true });
          if ((await b.count()) && (await b.first().isEnabled())) {
            await b.first().click();
            clicked = true;
            break;
          }
        }
        unknown = clicked ? 0 : unknown + 1;
        if (unknown > 40) throw new Error(`Невідомий екран: ${t.slice(0, 300)}`);
        if (!clicked) await page.waitForTimeout(250);
      }
    } catch (e) {
      if (String(e).includes('Невідомий екран')) throw e;
      await page.waitForTimeout(300);
    }
    await page.waitForTimeout(150);
  }

  expect([...seen].sort()).toEqual(
    ['cards', 'check-result', 'game-exit-confirm', 'home', 'question'].sort(),
  );
  expect(errors, 'помилки в консолі').toEqual([]);
  await expect(page.getByText('Щось пішло не так')).toHaveCount(0);
});
