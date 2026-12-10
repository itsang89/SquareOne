# SquareOne Stage 3-S1 audit

## Scope and reproduction

Chrome walkthrough at 390×844 and 1440×900, with the browser clock set to December 10, 2026 in Hong Kong. The fake seed covers October through December and includes an HKD bank account, Octopus, cash, Wise GBP, an archived wallet, active and paused recurring items, and friends with positive, negative, and settled balances.

Run `npm run test:e2e` with installed Chrome. It starts a loopback Vite server in mock mode, exercises the regular UI, and writes viewport PNGs to [mobile](docs/exp/before/mobile/) and [desktop](docs/exp/before/desktop/). The walkthrough creates an HK$80 expense with an HK$40 share, checks the friend and kind filters, edits the title, deletes, undoes and deletes again, and exercises chart periods and views. Each run checks console errors and uncaught browser exceptions.

To open the mock manually on Windows, run the following and open the loopback Vite URL. A reload reseeds the in-memory database. The browser walkthrough pins the date for repeatable screenshots. Outside that walkthrough, use Ledger's **All time** view to see the seed if the system month differs.

```powershell
$env:VITE_SUPABASE_URL = 'http://127.0.0.1:9'
$env:VITE_SUPABASE_ANON_KEY = 'mock-only'
npm.cmd run dev -- --mode mock
```

The mock covers the screen and write paths used here. Authentication, RLS, realtime delivery, subscription posting, and the live FX service require separate integration checks. This stage contains no product fixes.

## Ranked findings

1. **High · Subscriptions · First bill in a currency is counted at 1:1.** Add a EUR wallet with no entries. In Subscriptions, create a €50 monthly rail pass on that wallet. The modal offers no rate field. The HKD monthly cost rises from HK$169.40 to HK$219.40, a change of HK$50. The save path uses `latestFx(entries)[currency] ?? 1`; the recurring job consumes the stored rate. Require an explicitly accepted or sourced rate and show the HKD estimate before saving. [Form](docs/exp/before/mobile/15-subscription-no-fx.png) · [Result](docs/exp/before/mobile/16-subscription-one-to-one.png) · [Save path](screens/Subscriptions.tsx) · [Posting job](supabase/migrations/20261121900000_subscription_income.sql)
2. **High · Add Entry · Two friends can be indistinguishable at the point money is assigned.** Enter HK$80 for Meals and open Split with friends. Alex Chan and Alex Wong appear as the same “A Alex” control with default avatars. Choosing the first reveals Alex Chan's full name in the share breakdown and allocates HK$40, which the Ledger friend filter and Edit form confirm. Show full, wrapping display names and accessible names on the split, friend-paid, and settlement choices themselves. [Picker](docs/exp/before/mobile/11-split-same-name.png) · [Ledger filter](docs/exp/before/mobile/12-ledger-filtered.png) · [Picker source](components/AddEntry/SplitEditor.tsx)
3. **Medium · Charts · Month → Year → Month drops the selected month.** Step from December to November, tap Year, then Month. Charts lands in December. For a historical year, the same handler picks January. Remember the selected month when changing granularity and reset it only when the selected year requires it. [November](docs/exp/before/mobile/17-charts-november.png) · [Return to December](docs/exp/before/mobile/14-charts-month-reset.png) · [Period state](screens/Charts.tsx)
4. **Medium · Wallet · Common account names truncate on mobile.** At 390 px, Campus Bank is shortened while two separate action controls and a full HKD balance take fixed width. Similar account names can be hard to distinguish. Give the account name a second line or consolidate edit and reconcile under one row action. [Mobile](docs/exp/before/mobile/02-wallet.png) · [Desktop](docs/exp/before/desktop/02-wallet.png)
5. **Medium · Add Entry · Initial mobile layout hides common fields.** Open Add Entry at 390×844. The keypad takes most of the initial screen, the fixed Save bar sits below a partial category list, and wallet, date, and split controls require scrolling. “Entertainment” wraps mid-word. Keep calculator entry, use a more compact keypad state after typing, and let category labels wrap at word boundaries or use fewer columns. [Mobile form](docs/exp/before/mobile/04-add-entry.png)
6. **Medium · Ledger → Charts · Success notices cover the chart breakdown.** On mobile, create, edit, and delete an entry in quick succession, then open Charts. Multiple notices stack over the category list while the delete undo action remains active. Replace prior plain success notices with the latest notice or reserve a single slot for non-action messages. Keep Undo accessible. [Toast stack](docs/exp/before/mobile/18-charts-toast-stack.png) · [Toast renderer](components/Toast.tsx)
7. **Low · Home, Ledger and Charts · Desktop space does little work.** Open these screens at 1440×900. The content uses a centered 512 px shell and navigation spans the viewport. Ledger and Charts remain in single columns, so the extra width cannot show more results alongside filters or chart details. Keep the mobile layout and use a wider desktop shell with adjacent controls and data where useful. [Home](docs/exp/before/desktop/01-home.png) · [Ledger](docs/exp/before/desktop/03-ledger.png) · [Charts](docs/exp/before/desktop/05-charts.png) · [Shell](App.tsx)

## Engineering findings

- **High · Historical FX is recalculated using today's latest logged rate.** Charts passes one `latestFx(entries)` map to all points in `netWorthSeries`. Logging a later GBP entry can revalue earlier HKD chart points even when their historical holdings are unchanged. Confirm with an as-of valuation test using two GBP rates, then provide period-specific rates or label the chart explicitly as valued at a single rate. This is a code finding. [Chart calculation](screens/Charts.tsx) · [Series calculation](utils/calculations.ts)
- **Medium · Entry refresh cost grows with all history.** AppContext pages all five collections on each write, then refreshes again on realtime events. Ledger's 150-row display cap only limits rendering. Measure with a large fake history and split initial hydration from targeted write and realtime updates before adding more history or statement imports. [Provider](context/AppContext.tsx) · [Ledger](screens/Ledger.tsx)
- **Medium · Transfer currency validation differs across layers.** The form filters destination wallets to the source currency. The database shape constraint checks account presence and distinct IDs, while account movement math applies the same nominal amount on both sides. Audit all RPC and import callers before enabling FX transfers. Enforce same-currency and owner invariants at the write boundary until the model supports a separate destination amount. This is a code finding. [Form](screens/AddEntry.tsx) · [Constraint and RPC](supabase/migrations/20261121100000_money_tracker.sql) · [Account movement](utils/calculations.ts)
- **Low · The old improvement backlog mixes current requests with retired screens and guest mode.** Date or retire obsolete entries so future audits do not re-file fixed issues or assume features that no longer exist. [Old backlog](improvement.md) · [Current routes](docs/architecture.md)

## Feature candidates ranked for Isaac

Effort assumes one developer familiar with SquareOne and includes tests. The exchange runs January 11 to June 11, 2027.

1. **Exeter trip and FX summary · Very high value · M (3–5 days).** Group exchange costs by date range and selected wallets or categories. Show GBP spend and booked HKD equivalent, with an explicit valuation date for wallet balances. Start with fixtures and existing entry data.
2. **Category budgets and burn rate · Very high · M (3–5 days).** Set monthly HKD amounts for groceries, food, transport, and leisure. Show remaining funds and expected end-of-month spend using Isaac's share of split expenses and recurring bills due in the rest of the period.
3. **Faster Add Entry · High · S (1–2 days).** Pin a few presets such as campus lunch and transit. Reuse account and category with a visible date and FX check before saving. This targets daily friction on mobile.
4. **Statement import and dedupe · High · L (1–2 weeks).** Start with a Wise CSV preview, wallet mapping, and repeat-import detection. Reconcile split expenses and existing records before committing a batch.
5. **Charts comparisons and drill-through · Medium-high · M (3–5 days).** Compare equal elapsed periods, distinguish exceptional travel purchases from routine spend, and open the matching Ledger filters directly from each category.
6. **Recurring cash-flow calendar · Medium · S–M (2–4 days).** Show upcoming GBP and HKD obligations in the next 30 days grouped by wallet. Include due income and rate provenance so rent, mobile and tutoring can be planned before they post.
