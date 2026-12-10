# SquareOne experiment handoff

## Stage 3-S1

- Added the dev-only mock and Chrome walkthrough. Run `npm run test:e2e` to reproduce the 390×844 and 1440×900 baselines.
- Before screenshots are in [docs/exp/before](docs/exp/before/). Findings and the ranked product shortlist are in [EXP_AUDIT.md](EXP_AUDIT.md).
- Start the next stage with recurring FX accuracy and friend-picker identity. Use a separate destination for after screenshots to preserve this baseline.

## Stage 3-S2

- Closed the seven ranked findings and four engineering findings. See [audit status and regression coverage](EXP_AUDIT.md).
- Re-ran the mock Chrome walkthrough and saved matching screenshots in [docs/exp/after](docs/exp/after/).
- Subscription FX uses the accepted rate. Entry edits now read changed rows, with full hydration retained for startup and cascade recovery.

## Stage 3-S3

- Charts now includes Exeter trip spending at booked FX and current-month category budgets with a recurring-bill forecast.
- Add Entry supports named expense presets and shows the date and FX next to Save. Budget limits and presets are per-user browser preferences.
- See [feature guide](docs/exp/FEATURES.md) and [mobile and desktop captures](docs/exp/features/). The fake Chrome fixtures run only in mock mode.

## Stage 3-S4

- Independently reviewed the full non-PNG branch diff. Fixed booked FX rounding, subscription edit regressions, stale preferences, date validation and friend button accessibility.
- See [review and ranked judgment calls](EXP_REVIEW.md). Chrome coverage includes Hong Kong and UK device calendars and saves new captures under `test-results/`.

## Stage 3-S5

- Product/UX pass on all before/after and feature screenshots. Fixes hold up with no visual regressions. Budgets UI is busy; follow-ups are listed in [EXP_REPORT.md](EXP_REPORT.md).
- Fixed the Trip daily average to use elapsed days mid-trip, with a Vitest and an e2e check. Final gates are green: 103 Vitest tests, build, and 16 of 16 Playwright tests.
