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
  await page.screenshot({ path: info.outputPath(name + '.png'), animations: 'disabled' });
}

test('Exeter trip shows booked FX and supports wallet, category and date filters', async ({ page }, info) => {
  await nav(page, 'Charts').click();
  await page.getByRole('link', { name: 'Trip / FX' }).click();
  await expect(page.getByLabel('Start date')).toHaveValue('2027-01-11');
  await expect(page.getByLabel('End date')).toHaveValue('2027-06-11');
  await expect(page.getByText('£77.00', { exact: true })).toBeVisible();
  await expect(page.getByText('HK$782.00', { exact: true })).toBeVisible();
  await page.getByText('Wallets · All', { exact: true }).click();
  await page.getByRole('checkbox', { name: 'Wise GBP' }).check();
  await expect(page.getByText('£72.00', { exact: true })).toBeVisible();
  await expect(page.getByText('HK$732.00', { exact: true })).toBeVisible();
  await page.getByText('Wallets · 1', { exact: true }).click();
  await page.getByText('Categories · All', { exact: true }).click();
  await page.getByRole('checkbox', { name: 'Meals' }).check();
  await expect(page.getByText('£12.00', { exact: true })).toBeVisible();
  await page.getByLabel('End date').fill('2027-01-11');
  await expect(page.getByText('No matching GBP expenses.')).toBeVisible();
  await page.getByLabel('Start date').fill('2026-12-01');
  await page.getByLabel('End date').fill('2026-12-31');
  await expect(page.getByText('Daily average · day 10 of 31', { exact: true })).toBeVisible();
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
  const rate = page.getByRole('textbox', { name: 'GBP to HKD rate' });
  await rate.fill('20');
  await pinned.getByRole('button', { name: 'Campus lunch', exact: true }).click();
  await expect(review).toContainText('1 GBP = 10.14 HKD (ECB 2026-12-10)');
  const save = button(page, /^Save expense.*£8\.00/);
  await expect(save).toBeEnabled();
  await capture(page, info, '03-pinned-preset');
  await save.click();
  await expect(page.getByRole('link', { name: /Campus lunch/ })).toBeVisible();
});

test('budget edits preserve another tab’s saved categories and keep the current draft', async ({ page, context }) => {
  await page.goto('/?featureFixtures#/charts?view=budgets');
  const other = await context.newPage();
  const otherErrors = errors.get(page)!;
  other.on('pageerror', (error) => otherErrors.push(error.message));
  other.on('console', (message) => { if (message.type() === 'error') otherErrors.push(message.text()); });
  await other.goto('/?featureFixtures#/charts?view=budgets');
  const editor = (tab: Page, name: string) => tab.getByRole('heading', { name, exact: true }).locator('..');
  const meals = editor(page, 'Meals');
  await meals.getByRole('textbox').fill('400');
  const groceries = editor(other, 'Groceries');
  await groceries.getByRole('textbox').fill('100');
  await groceries.getByRole('button', { name: 'Save budget' }).click();
  await expect(editor(page, 'Groceries').getByRole('textbox')).toHaveValue('100');
  await expect(meals.getByRole('textbox')).toHaveValue('400');
  await meals.getByRole('button', { name: 'Save budget' }).click();
  await expect(editor(other, 'Meals').getByRole('textbox')).toHaveValue('400');
  await other.reload();
  await expect(groceries.getByRole('textbox')).toHaveValue('100');
  await expect(editor(other, 'Meals').getByRole('textbox')).toHaveValue('400');
});

test('editing an accountless GBP bill preserves FX and a date advanced by the scheduler', async ({ page }) => {
  await page.goto('/?featureFixtures#/settings/subscriptions');
  await button(page, /^Walletless GBP bill /).click();
  const rate = page.getByLabel('Exchange rate (HKD per GBP)');
  await expect(rate).toHaveValue('11');
  const amount = page.getByLabel('Amount', { exact: true });
  for (const invalid of ['0.001', '-10', '10000000000']) {
    await amount.fill(invalid);
    await expect(button(page, 'Save')).toBeDisabled();
  }
  await amount.fill('10');
  await page.evaluate(async (moduleUrl) => {
    const { supabase } = await import(moduleUrl);
    await supabase.from('subscriptions').update({ next_date: '2027-01-15' }).eq('id', 'walletless');
  }, '/tests/e2e/mock/supabase.ts');
  await page.getByLabel('Title', { exact: true }).fill('Renamed GBP bill');
  await button(page, 'Save').click();
  await button(page, /^Renamed GBP bill /).click();
  await expect(rate).toHaveValue('11');
  await expect(page.getByLabel('Next date')).toHaveValue('2027-01-15');
});

test.describe('UK device calendar', () => {
  test.use({ timezoneId: 'Europe/London' });

  test('uses the local trip boundary and counts dates across the spring clock change', async ({ page }) => {
    await page.goto('/?featureFixtures#/charts?view=trip');
    await expect(page.getByText('£17.00', { exact: true })).toBeVisible();
    await page.getByLabel('Start date').fill('2027-01-10');
    await expect(page.getByText('£77.00', { exact: true })).toBeVisible();
    await page.getByLabel('Start date').fill('2027-03-27');
    await page.getByLabel('End date').fill('2027-03-29');
    await expect(page.getByText('Daily average · 3 days', { exact: true })).toBeVisible();
  });
});
