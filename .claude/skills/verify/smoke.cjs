/* eslint-disable no-undef, @typescript-eslint/no-require-imports */
// Core-flow smoke test against the isolated built SquareOne demo.
// Normally invoked by .claude/skills/verify/run-live.sh.
const os = require('os');
const path = require('path');
const fs = require('fs');

function loadPlaywright() {
  const candidates = [
    process.env.PLAYWRIGHT_PATH,
    'playwright',
    path.join(os.homedir(), '.claude/skills/playwright-skill/node_modules/playwright'),
    path.join(os.homedir(), '.agents/skills/playwright-skill/node_modules/playwright'),
    path.join(os.homedir(), '.gemini/skills/playwright-skill/node_modules/playwright'),
  ].filter(Boolean);

  for (const candidate of candidates) {
    try {
      return require(candidate);
    } catch {
      // try next candidate
    }
  }
  throw new Error('Playwright not found. Set PLAYWRIGHT_PATH or install playwright-skill.');
}

const { chromium } = loadPlaywright();

const BASE = process.env.BASE || 'http://127.0.0.1:3010';
const OUT = process.env.OUT || path.join(os.tmpdir(), 'squareone-verify');
const { SQUAREONE_DEMO_EMAIL: email, SQUAREONE_DEMO_PASSWORD: password } = process.env;
if (!email || !password) throw new Error('Source demo.env first (missing SQUAREONE_DEMO_EMAIL/PASSWORD).');
fs.mkdirSync(OUT, { recursive: true });

const SCREENS = [
  'dashboard',
  'ledger',
  'charts',
  'wallet',
  'trips',
  'friends',
  'settings/subscriptions',
  'profile',
];
const tag = Date.now().toString(36).slice(-5);
const account = `Bank ${tag}`;
const title = `Lunch ${tag}`;
const problems = [];

async function launchBrowser() {
  if (process.env.PLAYWRIGHT_CHANNEL) {
    return chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL });
  }
  try {
    return await chromium.launch();
  } catch (err) {
    if (String(err.message || '').includes("Executable doesn't exist")) {
      return chromium.launch({ channel: 'chrome' });
    }
    throw err;
  }
}

(async () => {
  const browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });

  // Hard block: never let a misconfigured build reach the live Supabase database.
  await context.route(/supabase\.(co|in)\//, (route) => {
    problems.push(`LIVE DATABASE REQUEST BLOCKED: ${new URL(route.request().url()).host}`);
    return route.abort();
  });

  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const loc = m.location()?.url || '';
    if (loc.endsWith('/favicon.ico')) return;
    problems.push(`console error: ${m.text().slice(0, 200)}${loc ? ` (${loc})` : ''}`);
  });
  page.on('response', (res) => {
    const status = res.status();
    if (status < 400) return;
    const url = res.url();
    if (url.endsWith('/favicon.ico')) return;
    if (url.startsWith('http://127.0.0.1:54321') || url.startsWith(BASE)) {
      problems.push(`HTTP ${status}: ${res.request().method()} ${url.split('?')[0]}`);
    }
  });

  const shot = (name) => page.screenshot({ path: path.join(OUT, `${name}.png`) });
  const step = async (name, run) => {
    try {
      await run();
      console.log(`PASS ${name}`);
    } catch (e) {
      await shot(`FAIL-${name.replace(/\W+/g, '-')}`).catch(() => {});
      throw new Error(`${name}: ${e.message.split('\n')[0]}`);
    }
  };

  try {
    await step('sign in', async () => {
      await page.goto(`${BASE}/#/login`);
      await page.locator('input[type=email]').fill(email);
      await page.locator('input[type=password]').fill(password);
      await page.locator('button[type=submit]').click();
      await page.waitForURL(/#\/dashboard/);
    });

    await step('add account', async () => {
      await page.goto(`${BASE}/#/wallet`);
      await page.getByRole('button', { name: 'Add account' }).first().click();
      await page.getByPlaceholder(/Bank, Octopus/).fill(account);
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await page.getByRole('button', { name: `Edit ${account}` }).waitFor();
    });

    await step('add expense 12+8', async () => {
      await page.goto(`${BASE}/#/add`);
      await page.getByRole('group', { name: 'Entry type' }).waitFor();
      await page.keyboard.type('12+8');
      await page.getByRole('button', { name: account }).first().click();
      await page.getByRole('button', { name: 'New category' }).click();
      await page.getByPlaceholder('Category name').fill(`Food ${tag}`);
      await page.keyboard.press('Enter');
      await page.getByRole('button', { name: `Food ${tag}` }).waitFor();
      await page.getByRole('textbox', { name: 'Title' }).fill(title);
      await shot('add-expense');
      await page.getByRole('button', { name: /^Save expense.*20\.00/ }).click();
      await page.waitForURL((u) => !u.hash.startsWith('#/add'));
    });

    await step('expense persists in ledger after reload', async () => {
      await page.goto(`${BASE}/#/ledger`);
      await page.reload();
      await page.getByText(title).first().waitFor();
    });

    await step('account balance reflects -20.00', async () => {
      await page.goto(`${BASE}/#/wallet`);
      const card = page
        .getByRole('listitem')
        .filter({ has: page.getByRole('button', { name: `Edit ${account}` }) });
      await card.getByText(/[-−].*20\.00/).first().waitFor();
    });

    for (const [size, viewport] of [
      ['mobile', { width: 390, height: 844 }],
      ['desktop', { width: 1440, height: 900 }],
    ]) {
      await page.setViewportSize(viewport);
      await step(`all screens load (${size})`, async () => {
        for (const screen of SCREENS) {
          await page.goto(`${BASE}/#/${screen}`);
          await page.waitForLoadState('networkidle').catch(() => {});
          await page.waitForTimeout(350);
          if (await page.getByText(/something went wrong/i).count()) {
            throw new Error(`${screen} shows the error screen`);
          }
          const extra = await page.evaluate(
            () => document.documentElement.scrollWidth - window.innerWidth
          );
          if (extra > 1) {
            throw new Error(`${screen} overflows horizontally by ${extra}px`);
          }
          await shot(`${size}-${screen.replace('/', '-')}`);
        }
      });
    }
  } catch (e) {
    problems.unshift(e.message);
  }

  await browser.close();
  for (const p of new Set(problems)) console.log(`FAIL ${p}`);
  console.log(`Screenshots: ${OUT}`);
  process.exit(problems.length ? 1 : 0);
})();
