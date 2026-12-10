# Stage 3-S3 features

## Trip / FX summary

Open **Charts → Trip / FX**. The Exeter shortcut sets January 11 through June 11, 2027 and GBP. Change either date, choose a foreign currency found in your wallets or entries, and select any number of wallets or expense categories. An empty filter includes all options.

The summary shows your share of expenses in that currency, the booked HKD total, the daily average (over the days so far while the trip is in progress, otherwise the whole inclusive range), and the five biggest categories by booked HKD. Expand **Booked rates by entry** to inspect the entry dates and rates behind the total. This keeps exchange spending comparable with the ledger. Amounts in different currencies stay in separate views. SquareOne stores the rate on each entry, so the view can show the rate used but cannot identify its original provider or quote date. It does not value wallet balances.

## Category budgets

Open **Charts → Budgets**, enter a monthly HKD limit beside an expense category, and save it. Save a blank or zero amount to remove the limit. Remaining is the budget minus spending to date, with a negative number indicating overspend.

The month-end estimate starts with booked personal spend to date. For the remaining days, it uses the month-to-date pace for non-recurring expenses, or future-dated booked non-recurring spend if that is higher. It adds future-dated and unposted recurring bills due this month, using their saved rates. Posted recurring expenses count once and stay out of the daily pace. The forecast covers the device's current calendar month. Early-month estimates can change sharply and bills overdue from earlier months are outside the forecast.

Limits repeat monthly and are stored per signed-in user in this browser. They do not sync or travel with backups. This uses the existing schema, including the existing subscription anchor day when available.

## Pinned expense presets

In **Add Entry**, enter an amount, active wallet, expense category and title, then tap **Pin expense preset**. Pinning a title again updates that preset. Tap a preset at the top of a new ordinary expense to fill the draft, or tap its × to unpin it. The date and FX source stay visible beside Save so you can check the draft before submitting.

Presets are browser-local and account-scoped. They store the title, amount, category and wallet. A preset leaves your selected date and note in place and carries no rate or splits. If its wallet or category becomes unavailable, the preset can still be removed. A fresh foreign expense uses the existing dated rate lookup or shows the last-used or manual rate.

## Verification

Run `npm test`, `npm run build`, and `npm run test:e2e`. The new Chrome flows use fake data and assert zero page or console errors.

- Trip / FX [mobile](features/mobile/01-trip-fx.png) · [desktop](features/desktop/01-trip-fx.png)
- Category budgets [mobile](features/mobile/02-category-budgets.png) · [desktop](features/desktop/02-category-budgets.png)
- Pinned presets [mobile](features/mobile/03-pinned-preset.png) · [desktop](features/desktop/03-pinned-preset.png)
