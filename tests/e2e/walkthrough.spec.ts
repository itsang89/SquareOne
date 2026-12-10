import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { demoDate } from './mock/seed';

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true });
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true });
const nav = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main Navigation' }).getByRole('link', { name });

async function capture(page: Page, info: TestInfo, name: string) {
  await page.mouse.move(0, 0);
  await page.screenshot({
    path: `docs/exp/before/${info.project.name}/${name}.png`,
    animations: 'disabled',
  });
}

async function dismissToasts(page: Page) {
  const dismiss = button(page, 'Dismiss');
  while (await dismiss.count()) {
    const count = await dismiss.count();
    await dismiss.last().click();
    await expect(dismiss).not.toHaveCount(count);
  }
}

test.beforeEach(async ({ page, context, baseURL }) => {
  await page.clock.setFixedTime(new Date(demoDate));
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === baseURL || url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
      await route.continue();
    } else if (url.hostname === 'api.frankfurter.dev') {
      await route.fulfill({ json: { rates: { HKD: 10.14 } } });
    } else {
      await route.abort();
      throw new Error(`Unexpected external request: ${url.origin}`);
    }
  });
});

test('seeded screens, entry lifecycle, ledger filters and chart ranges', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));

  try {
    await page.goto('/');
    await expect(heading(page, 'SquareOne')).toBeVisible();
    await expect(page.getByText('Alex paid back dinner', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => [innerWidth, innerHeight])).toEqual(
      info.project.name === 'mobile' ? [390, 844] : [1440, 900],
    );
    await capture(page, info, '01-home');

    await nav(page, 'Wallet').click();
    await expect(heading(page, 'Wallet')).toBeVisible();
    await expect(page.getByText('Wise GBP', { exact: true })).toBeVisible();
    await capture(page, info, '02-wallet');

    await nav(page, 'Ledger').click();
    await expect(heading(page, 'Ledger')).toBeVisible();
    await expect(page.getByText('Exeter room reservation', { exact: true })).toBeVisible();
    await capture(page, info, '03-ledger');

    await nav(page, 'Add entry').click();
    await expect(heading(page, 'New entry')).toBeVisible();
    await capture(page, info, '04-add-entry');
    await button(page, '8').click();
    await button(page, '0').click();
    await button(page, 'Hide keypad').click();
    await button(page, 'Meals').click();
    await button(page, 'Split with friends').click();
    const alexChoices = button(page, 'A Alex');
    await expect(alexChoices).toHaveCount(2);
    await alexChoices.first().click();
    await alexChoices.first().scrollIntoViewIfNeeded();
    await capture(page, info, '11-split-same-name');
    await page.getByRole('textbox', { name: 'Title' }).fill('Walkthrough noodles');
    await button(page, /^Save expense/).click();
    await expect(heading(page, 'Ledger')).toBeVisible();

    const search = page.getByRole('searchbox', { name: 'Search entries' });
    await search.fill('Walkthrough noodles');
    const entry = page.getByRole('link', { name: /Walkthrough noodles/ });
    await expect(entry).toHaveCount(1);
    await button(page, 'Filters').click();
    await page.getByLabel('Kind', { exact: true }).selectOption('expense');
    await page.getByLabel('Friend', { exact: true }).selectOption({ label: 'Alex Chan' });
    await expect(entry).toBeVisible();
    await page.getByLabel('Friend', { exact: true }).selectOption({ label: 'Alex Wong' });
    await expect(page.getByText('No entries match')).toBeVisible();
    await page.getByLabel('Friend', { exact: true }).selectOption({ label: 'Alex Chan' });
    await capture(page, info, '12-ledger-filtered');
    await entry.click();
    await expect(heading(page, 'Edit entry')).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Alex Chan owes' })).toHaveValue('40');
    await page.getByRole('textbox', { name: 'Title' }).fill('Walkthrough noodles edited');
    await button(page, /^Save changes/).click();
    await expect(entry).toContainText('Walkthrough noodles edited');
    await entry.click();
    await button(page, 'Delete entry').click();
    await button(page, 'Confirm delete').click();
    await expect(page.getByText('Entry deleted', { exact: true })).toBeVisible();
    await expect(entry).toHaveCount(0);
    await button(page, 'Undo').click();
    await expect(entry).toBeVisible();
    await entry.click();
    await button(page, 'Delete entry').click();
    await button(page, 'Confirm delete').click();
    await expect(page.getByText('No entries match')).toBeVisible();

    await nav(page, 'Charts').click();
    await expect(heading(page, 'Charts')).toBeVisible();
    await expect(page.getByRole('button', { name: /Exchange prep/ })).toBeVisible();
    await capture(page, info, '18-charts-toast-stack');
    await dismissToasts(page);
    await capture(page, info, '05-charts');
    await button(page, 'Previous period').click();
    await expect(page.getByText('Nov 2026', { exact: true })).toBeVisible();
    await capture(page, info, '17-charts-november');
    const tab = (name: string) => page.getByRole('tab', { name, exact: true });
    await tab('Year').click();
    await expect(page.getByText('2026', { exact: true })).toBeVisible();
    await tab('Income').click();
    await expect(page.getByRole('button', { name: /Exchange grant/ })).toBeVisible();
    await tab('Trend').click();
    await expect(page.locator('.recharts-bar-rectangle path').first()).toBeVisible();
    await capture(page, info, '13-charts-year-trend');
    await tab('Net worth').click();
    await expect(page.locator('.recharts-area-area')).toBeVisible();
    await tab('Month').click();
    await expect(page.getByText('Dec 2026', { exact: true })).toBeVisible();
    await capture(page, info, '14-charts-month-reset');

    await nav(page, 'Home').click();
    await page.locator('a[href="#/friends"]').first().click();
    await expect(heading(page, 'Friends')).toBeVisible();
    await expect(page.getByText('Alex Wong', { exact: true })).toBeVisible();
    await capture(page, info, '06-friends');
    await page.locator('a[href="#/friends/alex-chan"]').click();
    await expect(page.getByText('Alex Chan', { exact: true })).toBeVisible();
    await expect(page.getByText('Alex paid back dinner', { exact: true })).toBeVisible();
    await capture(page, info, '07-friend-detail');

    await nav(page, 'Home').click();
    await page.locator('a[href="#/profile"]').click();
    await expect(heading(page, 'Settings')).toBeVisible();
    await expect(page.getByText('Demo Student', { exact: true })).toBeVisible();
    await capture(page, info, '08-profile');
    await page.getByRole('link', { name: /Categories/ }).click();
    await expect(heading(page, 'Categories')).toBeVisible();
    await expect(page.getByText('Exchange prep', { exact: true })).toBeVisible();
    await capture(page, info, '09-categories');
    await page.goBack();
    await page.getByRole('link', { name: /Subscriptions/ }).click();
    await expect(heading(page, 'Subscriptions')).toBeVisible();
    await expect(page.getByText('UK mobile plan', { exact: true })).toBeVisible();
    await capture(page, info, '10-subscriptions');

    // First subscription in a currency with no entry history.
    await nav(page, 'Wallet').click();
    await button(page, 'Add account').click();
    await page.getByLabel('Name', { exact: true }).fill('Euro cash');
    await page.getByLabel('Currency', { exact: true }).fill('EUR');
    await button(page, 'Save').click();
    await expect(page.getByText('Euro cash', { exact: true })).toBeVisible();
    await dismissToasts(page);
    await nav(page, 'Home').click();
    await page.locator('a[href="#/profile"]').click();
    await page.getByRole('link', { name: /Subscriptions/ }).click();
    await button(page, 'Add subscription').click();
    await page.getByLabel('Title', { exact: true }).fill('Audit rail pass');
    await page.getByLabel('Amount', { exact: true }).fill('50');
    await page.getByLabel('Account', { exact: true }).selectOption({ label: 'Euro cash' });
    await expect(page.getByText('HK$169.40', { exact: true })).toBeVisible();
    await button(page, 'Save').scrollIntoViewIfNeeded();
    await capture(page, info, '15-subscription-no-fx');
    await button(page, 'Save').click();
    await expect(page.getByText('Audit rail pass', { exact: true })).toBeVisible();
    await expect(page.getByText('HK$219.40', { exact: true })).toBeVisible();
    await dismissToasts(page);
    await capture(page, info, '16-subscription-one-to-one');
  } finally {
    await info.attach('browser-errors', { body: JSON.stringify(errors, null, 2), contentType: 'application/json' });
    expect(errors, 'Browser console errors and uncaught exceptions').toEqual([]);
  }
});
