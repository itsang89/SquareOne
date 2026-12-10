import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { demoDate } from './mock/seed';

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true });
const nav = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main Navigation' }).getByRole('link', { name });
const errors = new WeakMap<Page, string[]>();

test.beforeEach(async ({ page, context, baseURL }) => {
  await page.clock.setFixedTime(new Date(demoDate));
  const messages: string[] = [];
  errors.set(page, messages);
  page.on('pageerror', (error) => messages.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') messages.push(message.text()); });
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === baseURL || ['fonts.googleapis.com', 'fonts.gstatic.com'].includes(url.hostname)) {
      await route.continue();
    } else if (url.hostname === 'api.frankfurter.dev') {
      await route.fulfill({ json: { base: 'GBP', date: url.pathname.split('/').at(-1), rates: { HKD: 10.14 } } });
    } else {
      await route.abort();
      messages.push('Unexpected request to ' + url.origin);
    }
  });
  await page.goto('/?featureFixtures');
});

test.afterEach(({ page }) => expect(errors.get(page)).toEqual([]));

async function capture(page: Page, info: TestInfo, name: string) {
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  expect(fits).toBe(true);
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `docs/exp/features/${info.project.name}/${name}.png`, animations: 'disabled' });
}

test('Exeter trip shows booked FX and supports wallet, category and date filters', async ({ page }, info) => {
  await nav(page, 'Charts').click();
  await page.getByRole('link', { name: 'Trip / FX' }).click();
  await expect(page.getByLabel('Start date')).toHaveValue('2027-01-11');
  await expect(page.getByLabel('End date')).toHaveValue('2027-06-11');
  await expect(page.getByText('£72.00', { exact: true })).toBeVisible();
  await expect(page.getByText('HK$732.00', { exact: true })).toBeVisible();
  await page.getByText('Wallets · All', { exact: true }).click();
  await page.getByRole('checkbox', { name: 'Wise GBP' }).check();
  await page.getByText('Wallets · 1', { exact: true }).click();
  await page.getByText('Categories · All', { exact: true }).click();
  await page.getByRole('checkbox', { name: 'Meals' }).check();
  await expect(page.getByText('£12.00', { exact: true })).toBeVisible();
  await page.getByLabel('End date').fill('2027-01-11');
  await expect(page.getByText('No matching GBP expenses.')).toBeVisible();
  await button(page, /Exeter/).click();
  await page.getByText('Categories · All', { exact: true }).click();
  await page.getByText('Booked rates by entry', { exact: true }).click();
  const bookedRate = page.getByText(/Exeter campus lunch · 1 GBP = 11 HKD/);
  await expect(bookedRate).toBeVisible();
  if (info.project.name === 'mobile') await page.getByText('Booked rates by entry', { exact: true }).click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await capture(page, info, '01-trip-fx');
});

test('category budget persists and projects personal spend plus a scheduled bill', async ({ page }, info) => {
  await nav(page, 'Charts').click();
  await page.getByRole('link', { name: 'Budgets' }).click();
  const meals = page.getByRole('heading', { name: 'Meals', exact: true }).locator('..');
  await meals.getByRole('textbox').fill('1000');
  await meals.getByRole('button', { name: 'Save budget' }).click();
  await expect(meals.getByRole('status')).toHaveText('Budget saved');
  await page.reload();
  await expect(meals.getByRole('textbox')).toHaveValue('1000');
  await expect(meals.getByText('HK$700.00', { exact: true })).toBeVisible();
  await expect(meals.getByText('HK$110.00', { exact: true })).toBeVisible();
  await expect(meals.getByText('HK$1,040.00', { exact: true })).toBeVisible();
  await capture(page, info, '02-category-budgets');
  await meals.getByRole('textbox').clear();
  await meals.getByRole('button', { name: 'Save budget' }).click();
  await expect(meals.getByRole('status')).toHaveText('Budget removed');
});

test('pin and reuse an expense with the new date and FX visible before saving', async ({ page }, info) => {
  await nav(page, 'Add entry').click();
  await button(page, '8').click();
  await button(page, 'Meals').click();
  await button(page, 'Wise GBP').click();
  await button(page, 'Yesterday').click();
  await page.getByRole('textbox', { name: 'Title', exact: true }).fill('Campus lunch');
  await button(page, 'Pin expense preset').click();
  await expect(page.getByText('Preset pinned', { exact: true })).toBeVisible();

  await page.reload();
  const pinned = page.getByRole('region', { name: 'Pinned presets' });
  await pinned.getByRole('button', { name: 'Campus lunch', exact: true }).click();
  await expect(button(page, 'Meals')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(page, 'Wise GBP')).toHaveAttribute('aria-pressed', 'true');
  const review = page.getByLabel('Date and FX check');
  await expect(review.locator('time')).toHaveAttribute('datetime', '2026-12-10');
  await expect(review).toContainText('1 GBP = 10.14 HKD (ECB 2026-12-10)');
  const save = button(page, /^Save expense.*£8\.00/);
  await expect(save).toBeEnabled();
  await capture(page, info, '03-pinned-preset');
  await save.click();
  await expect(page.getByRole('link', { name: /Campus lunch/ })).toBeVisible();
});
