# SquareOne product upgrade — final report

Branch `exp/product-upgrade` · December 10, 2026 · Stages 3-S1 to 3-S5

## Summary

- The branch fixes 7 product findings and 4 engineering findings from a fake-data audit at 390×844 and 1440×900. It also adds 3 features for the Exeter exchange (January 11 to June 11, 2027).
- An independent review (3-S4) fixed 6 more defects. The final product pass (3-S5) fixed 1 more: Trip's daily average.
- There are no database changes or migrations. Budgets and presets are stored in your browser.
- Verdict: **keep it.** The fixes are real improvements, and Trip/FX and presets are useful every day. Budgets is useful but looks busy (see the review section).

Detail: [audit](EXP_AUDIT.md) · [review](EXP_REVIEW.md) · [feature guide](docs/exp/FEATURES.md) · [handoff log](EXP_PLAN.md)

## Most important fixes (before → after)

1. **Foreign recurring bills were counted at 1:1.** A €50 bill added HK$50 a month. Foreign bills now need a rate (or explicit acceptance of the last logged rate), and Save shows the HKD estimate first.
   [before](docs/exp/before/mobile/16-subscription-one-to-one.png) → [after](docs/exp/after/mobile/15-subscription-no-fx.png)
2. **Two friends called "Alex" could not be told apart in Split.** Split, friend-paid and settle-up chips now show full names that wrap.
   [before](docs/exp/before/mobile/11-split-same-name.png) → [after](docs/exp/after/mobile/11-split-same-name.png)
3. **Add Entry on mobile showed mostly keypad.** The keypad is tighter, categories use 3 columns ("Entertainment" no longer breaks mid-word), and picking a category closes the keypad.
   [before](docs/exp/before/mobile/04-add-entry.png) → [after](docs/exp/after/mobile/04-add-entry.png)
4. **Success toasts stacked over Charts.** Now only the latest plain notice shows, and Undo is kept.
   [before](docs/exp/before/mobile/18-charts-toast-stack.png) → [after](docs/exp/after/mobile/18-charts-toast-stack.png)
5. **Charts lost the selected month after Month → Year → Month.** The selected month is now kept.
   [before](docs/exp/before/mobile/14-charts-month-reset.png) → [after](docs/exp/after/mobile/14-charts-month-reset.png)
6. **Desktop used a 512 px column.** Home, Ledger and Charts now use a wider shell with side-by-side panels.
   [before](docs/exp/before/desktop/01-home.png) → [after](docs/exp/after/desktop/01-home.png)

Also fixed:

- Wallet names were truncated ([before](docs/exp/before/mobile/02-wallet.png) → [after](docs/exp/after/mobile/02-wallet.png)).
- Historical net worth is now valued at the rate recorded by each point. It no longer uses today's rate.
- Saving an entry now reloads only the changed rows. It no longer reloads all history.
- Transfers between wallets in different currencies are now blocked on the client.
- 3-S4 fixed rounding of booked FX at half cents, subscription-edit regressions, edits in another tab overwriting budgets or presets, impossible trip dates, and accessible names on friend buttons.

## Features

**Trip / FX** (Charts → Trip / FX). [mobile](docs/exp/features/mobile/01-trip-fx.png) · [desktop](docs/exp/features/desktop/01-trip-fx.png)

- What: One tap selects Exeter, Jan 11 to Jun 11, 2027, in GBP. You can filter by wallet and category. It shows your GBP share, the HKD total at each entry's booked rate, a daily average, top categories, and the rate used per entry.
- Why: It answers "what is the exchange actually costing me" in both currencies.
- Limits: It covers one currency at a time and does not value wallet balances. It shows the rate but not where the rate came from. Days follow the device's calendar, so a phone set to UK time can move a purchase near midnight to the next or previous day.
- 3-S5 fix: The average used to divide by all 152 days, even mid-trip. On day 20 it showed about 1/8 of the real pace. Mid-trip, it now uses the days so far ("day 10 of 31"), matching how Trend averages.

**Category budgets** (Charts → Budgets). [mobile](docs/exp/features/mobile/02-category-budgets.png) · [desktop](docs/exp/features/desktop/02-category-budgets.png)

- What: Set a monthly HKD limit for each expense category. It shows spent, remaining, bills due, and a month-end projection. The projection uses your share of split expenses and adds unposted recurring bills.
- Why: To keep a monthly spending cap per category in the UK.
- Limits: Budgets are browser-local. They don't sync, aren't backed up, and are lost if you clear browser data. They only cover the current month. Early-month projections swing a lot.

**Pinned expense presets** (Add Entry). [mobile](docs/exp/features/mobile/03-pinned-preset.png) · [desktop](docs/exp/features/desktop/03-pinned-preset.png)

- What: Pin "Campus lunch" (title, amount, category, wallet), then fill a new entry with one tap. The date and FX rate now show above Save.
- Why: It saves the most taps of the three, on the most frequent action.
- Limits: Presets are browser-local, cover expenses only, and carry no splits or rate.

## Review verdict (3-S5, mobile-first)

- **The fixes are real.** The FX and friend-identity fixes prevent wrong numbers, which matters most for a money app. The Add Entry and toast fixes help every day.
- **No visual regressions.** I compared all 18 before/after pairs at both sizes. One cosmetic issue: on mobile, "Campus Bank" now wraps onto 2 lines when it would nearly fit on one. Wrapping is still better than truncating.
- **Trip/FX: keep.** It is the most useful feature from January.
- **Presets: keep.** Low clutter, and the date/FX line above Save is a good safety check.
- **Budgets: keep, but redesign it.** Every category gets a full card with "Set a budget" even when unused. On mobile that is 7 tall cards to scroll.

Bigger follow-ups (not done):

1. Make Budgets compact: one row per budgeted category, with unbudgeted categories collapsed under "Add budget".
2. Show budget and trip status on Home. Right now it is three taps deep in Charts.
3. Sync budgets and presets to Supabase (needs a small table and a migration) so they survive a phone change before Exeter.
4. Keep the Trip/Budgets selection in the URL. Switching tabs resets the Overview period today.
5. Open questions from [EXP_REVIEW.md](EXP_REVIEW.md): wallet value when a foreign wallet has no rate (currently 1:1), moved recurring entries in forecasts, and how to split tiny bills equally.

## What Isaac must check

- **Supabase:** You don't need to apply anything. There are no new migrations or SQL, and nothing under `supabase/` changed. The mock lives in `tests/e2e/mock/` and the build rejects mock mode.
- **Browser-local data:** Budgets and presets live in `localStorage` for each account and browser. Set them up on the phone you will use in Exeter. They won't follow you to another device.
- **Live check after merge:** Sign in with a real account and add one GBP entry and one GBP recurring bill. Check that the rate prompt and HKD estimate look right with real rates. Only the mock was tested here (no live Supabase, realtime, or cron).

## How to review

```bash
git diff main...exp/product-upgrade            # full change (124 files, many are PNGs)
git diff main...exp/product-upgrade -- . ':!*.png'
npm run test:e2e                               # mock walkthrough in installed Chrome
```

To try it by hand, use the mock: run `npm.cmd run dev -- --mode mock` with placeholder env vars, as described in [EXP_AUDIT.md](EXP_AUDIT.md#scope-and-reproduction).

## Keep or discard

- Keep: merge `exp/product-upgrade` into `main` (Vercel deploys from `main`).
- Discard: `git checkout main; git branch -D exp/product-upgrade`

## Gate results (3-S5 final run)

- `npm test`: 12 files, 103 tests passed. That is 102 before, plus 1 new for the trip average.
- `npm run build`: passed.
- `npm run typecheck`: passed. `npm run lint`: 0 errors and 7 warnings, all of which existed before.
- `npm run test:e2e`: 16 of 16 Chrome tests passed on 2 back-to-back full runs. That covers mobile 390×844, desktop 1440×900, and HK and UK calendars.
- Console: every test checks for console errors and uncaught exceptions, and none occurred.
- Note: one earlier run had a desktop walkthrough failure while I was editing files during the run. It passed when rerun alone and on both clean full runs.
