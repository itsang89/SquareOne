# Mac UI/UX and multi-currency audit (#79), 2026-12-21

Base: `main` `9819e69`. Demo mode only, pointed at a dead local Supabase URL. Production was never contacted.
Headless Chromium on macOS at 390×844 and 1440×900. Safari was not tested.

## Findings and fixes, ranked

### High: wrong money

1. **Net worth counted £ as HK$** when an account was only funded by an HKD → GBP top-up. In the repro, net worth read HK$50,145 instead of HK$59,160.
   - `latestFx` now falls back to the rate implied by `to_amount` / `account_amount`. A booked rate still wins.
   - SQL parity: `agent_fx_rate` in `20261221000000_agent_fx_fallback.sql`.
2. **Editing a foreign-card expense kept the old billed HKD.** £35 → £40 still charged HK$354.20 and silently rewrote the rate to 8.855. A copied billed amount now resets when the amount changes.
3. **Half cents rounded down.** £0.20 × 10.675 gave HK$2.13, while Postgres gives 2.14. Fixed in `round2`.
4. **Subscriptions:** a foreign bill with no booked rate saved at 1:1, editing a no-account GBP rule turned it into HKD, and saving an open editor could rewind the due date. All three fixed. The rate now falls back to the rule's own, then ECB, and Save is blocked if neither exists. Found by reading the code; covered by unit tests only for currency choice.

### Medium: daily friction

5. Changing a transfer's destination currency kept the typed received amount (£98.55 became €98.55).
6. Editing a transfer counted it twice in the balance preview.
7. ⌘1, ⌘−, ⌘R on the add screen typed into the amount and blocked the browser shortcut.
8. Trip and pre-trip badges cut titles to "HKG …". Badges moved to the line below; Wallet names no longer truncate.
9. Charts tab and period reset on back. Both are now in the URL (`?tab=trend&p=2026-11`).
10. Small tap targets: currency switch, chips, scope tabs, trip switches and text links enlarged.
11. FX clarity: Wallet shows `≈ HK$` for foreign balances; Home trip card shows countdown and rate; subscription form shows the currency.

### Low

12. A settled friend read "Owes you HK$0.00".
13. The delete-friend dialog claimed it deletes their entries; the database refuses.
14. A tiny split could say "shares exceed the total"; it now says "Too small to split equally".
15. CSV export omitted billed amount, received amount and trip.
16. Friend history showed "of 35.00" without a currency.
17. "Side trips" renamed "Other trips" (it includes Exeter when you view Paris).
18. Recharts console warnings removed.

### Demo mode only

Adding friends or subscriptions, Settings and Agent access all tried to reach Supabase. They now stay local. The seed has one subscription.

## Codex Review Fixes

An independent review found 9 issues. All are fixed.

1. **Foreign-account subscriptions from the CLI were stored as HKD**, then skipped by the daily job. The currency now comes from the account, a mismatched `--currency` is refused, and a missing `--fx-rate` uses your known rate.
2. **Transfer edits could keep a stale received amount.** It now clears when the sent amount changes. Foreign → HKD derives the rate from both bank amounts, as the RPC does.
3. **Old foreign rules stored at 1:1** are flagged in the app and need a rate before saving. The daily job posts them at your known rate, and a stored 1 is never treated as a booked rate.
4. **Removing a subscription's account** keeps its currency. A Currency picker appears.
5. **Closing the editor during a rate lookup** no longer saves or closes another editor. The lookup now runs before Save, and the rate is shown.
6. **Billed amounts** are tied to the entry amount they were typed against, not compared as text.
7. **FX rounding** matches Postgres (integer maths), zero rates are rejected and `net_worth` is rounded in SQL.
8. **The Charts nav button** keeps the tab and period.
9. **Demo mode** sends nothing to Supabase. Agent access and Profile say so.

Caveats:

- An old 1:1 rule in a currency with no known rate still posts at 1:1 until you save a rate.
- Entries already posted at 1:1 are not rewritten.
- A rule whose currency differs from its account is still skipped until edited. Check the amount when you do.

## `EXP_REVIEW.md` on `main`

- **Applied and fixed:** half-cent rounding, subscription currency and due date, missing-rate fallback, tiny-split message, chart state.
- **Already fine:** friend chips read name and balance.
- **Not applicable** (feature not on `main`): budgets, presets, recurrence forecasting, equal-time rate conflict, trip date normalisation.
- **Unchanged:** trip days follow the device's time zone.

## Deploy note

Apply `supabase/migrations/20261221000000_agent_fx_fallback.sql` to production. **Not applied.** The CLI's `balances`, `reconcile` and `subscriptions` and the daily job depend on it; the web app does not. It patches three live functions and aborts if any anchor does not match. No flags or scopes changed, so Jarvis's squareone skill needs no update.

## Screenshots

`/tmp/sq1-audit-2026-12-21/screenshots/before/` and `after/`, named `<mobile|desktop>-<screen>.png` (`/tmp` is cleared on reboot).

- Includes `*-bug-*`, `*-empty-*`, `*-loading-*`. The before versions of these are mobile only.
- Full-page captures draw the fixed bars mid-page. That is a capture artifact.

## Verification

- `npm test`: 114 passed.
- `npm run typecheck`: clean.
- `npm run lint`: 0 errors, 7 warnings (none in new code).
- `npm run build`: passed. `dist/` has no demo identities, seed data or demo flag.
- SQL: every migration and all 5 `supabase/tests/*.sql` passed on a throwaway Postgres 17 with stubbed Supabase roles and schemas. Docker was off, so this was **not** a real local Supabase run.
- After the review fixes: 9 changed flows pass at both sizes, 0 console errors or warnings, 0 requests to the Supabase URL.
- Browser walkthrough (before the review fixes): 47 screens and states per size, 0 console errors or warnings, 0 horizontal overflow. Bugs 1, 2, 5, 6, 7, 9 and 12 reproduced on an untouched copy of `main` and were gone after.

## Deferred: your call

- **Auto-tag before the trip starts** defaults Hong Kong purchases to GBP while Exeter auto-tag is on. Option: auto-tag only between trip dates.
- **Net worth history** values every past month at today's rate.
- **Still under 44 px:** toast dismiss, Money+ file picker, Agent access refresh and checkbox.
- **Slow route changes** keep the previous screen with no spinner.
- Home week and Friends sort still reset on navigation.
