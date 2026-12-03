/** Спільні кроки e2e /demo: швидкий онбординг нового учня до дерева (HOME). */
import { expect, type Page } from '@playwright/test';

export async function mainText(page: Page): Promise<string> {
  const main = page.locator('main');
  return (await main.count()) ? main.first().innerText() : page.locator('body').innerText();
}

/** Збирає помилки консолі й необроблені винятки сторінки. */
export function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

/** Профіль → код → перевірка читання → вхідний контроль (перший варіант) → HOME. */
export async function onboard(page: Page): Promise<void> {
  await page.goto('/demo');
  await expect(page.getByText('Хто ви?')).toBeVisible({ timeout: 60_000 });
  for (let i = 0; i < 200; i++) {
    if (await page.getByLabel('Розділи').count()) return;
    const t = await mainText(page);
    try {
      if (t.includes('Хто ви?')) {
        await page.getByLabel('Рік народження').fill('2010');
        await page.getByRole('button', { name: 'Далі', exact: true }).click();
      } else if (t.includes('Я записав(ла) код')) {
        if (!(await page.getByRole('checkbox', { name: 'Я записав(ла) код' }).isChecked()))
          await page.getByText('Я записав(ла) код', { exact: true }).click();
        const next = page.getByRole('button', { name: 'Далі', exact: true });
        await expect(next).toBeEnabled();
        await next.click();
      } else if (t.includes('Знайди такий самий')) {
        const l = await page.locator('[aria-label^="Зразок:"]').first().getAttribute('aria-label');
        await page.getByRole('button', { name: l!.split(':')[1]!.trim(), exact: true }).click();
      } else if (t.includes('Напиши так само')) {
        const l = await page.locator('[aria-label^="Зразок:"]').first().getAttribute('aria-label');
        await page.getByLabel('Твоя відповідь').fill(l!.split(':')[1]!.replace(/\s/g, ''));
        await page.getByRole('button', { name: 'Далі', exact: true }).click();
      } else if (t.includes('Подивимось, які слова ти вже знаєш')) {
        await page.getByRole('button', { name: 'Почати', exact: true }).click();
      } else {
        const main = page.locator('main');
        const names = (await main.getByRole('button').and(page.locator(':enabled')).allInnerTexts())
          .map((s) => s.trim())
          .filter(Boolean);
        const next = names.find((n) => ['Продовжити', 'Далі'].includes(n));
        if (next) await main.getByRole('button', { name: next, exact: true }).first().click();
        else if (names.length >= 2)
          await main
            .getByRole('button', { name: names[0]!, exact: true })
            .first()
            .click({ timeout: 2_000 });
        else await page.waitForTimeout(300);
      }
    } catch {
      await page.waitForTimeout(300);
    }
    await page.waitForTimeout(150);
  }
  throw new Error('онбординг не дійшов до HOME');
}
