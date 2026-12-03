/**
 * Розділ «Ігри» (D-43, D-49): кожна з 5 ігор відкривається, стартує, переживає кілька секунд введення (клавіші й
 * дотики) без помилок у консолі й без екрана «Щось зламалося». Що саме гра рахує — перевіряють юніт-тести ігор.
 */
import { expect, test } from '@playwright/test';
import { collectErrors, onboard } from './helpers';

const GAMES = [
  'Лови слова',
  'Швидкий вибір',
  'Доріжки слів',
  'Стрибки по платформах',
  'Словесні кола',
];

test('усі 5 ігор розділу «Ігри» запускаються й грають без помилок', async ({ page }) => {
  const errors = collectErrors(page);
  await onboard(page);
  for (const [n, game] of GAMES.entries()) {
    await page.goto('/demo');
    await page.getByLabel('Розділи').getByText('Ігри', { exact: true }).click();
    await expect(page.getByText(`${n + 1}. ${game}`)).toBeVisible();
    await page.getByRole('button', { name: `Грати: ${game}` }).click();
    // Екран старту гри → «Почати».
    const start = page.getByRole('button', { name: 'Почати', exact: true });
    await expect(start, game).toBeVisible({ timeout: 20_000 });
    await start.click();
    const box = page.viewportSize()!;
    for (let k = 0; k < 12; k++) {
      await page.keyboard.press(k % 3 === 0 ? 'ArrowLeft' : k % 3 === 1 ? 'ArrowRight' : 'Space');
      await page.mouse.click(box.width * (0.25 + 0.25 * (k % 3)), box.height * 0.55);
      await page.waitForTimeout(250);
    }
    await expect(page.getByText('Щось зламалося'), game).toHaveCount(0);
    expect(errors, `помилки в консолі після «${game}»`).toEqual([]);
  }
});
