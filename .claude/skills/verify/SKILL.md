---
name: verify
description: Prove a SquareOne change really works before shipping by running tiered checks, SQL/CLI tests, and the built app in a browser on the isolated local demo. Report-only (PASS, FAIL, or NOT FULLY CHECKED) with targeted screenshots. Never fixes, commits, or pushes.
---

# Verify SquareOne

Report only. The caller fixes. Run once on candidate-final code, and again only if code changed since.

**Never** touch `.env.local`, `~/.config/squareone`, or the live app/database — they hold real money data. Use only the isolated demo via `run-live.sh`.

## 1. Pick the tier from `git diff`

- **Docs or skills only** (`*.md`, `.claude/skills/`, `docs/`): stop and report `PASS — nothing to verify`.
- **Tests only** (`utils/*.test.ts`): run only the touched Vitest file(s). Done.
- **Pure logic only** (`utils/` only, no UI, DB, CLI, or config changes): run **Step 2 (Static checks)** only. Skip Docker/browser.
- **UI, state, styles, routing, or build config** (`screens/`, `components/`, `context/`, `hooks/`, `App.tsx`, `index.tsx`, `index.html`, `types.ts`, `public/`, `*.css`, `vite.config.ts`, `tailwind.config.js`, `package.json`): run **Step 2** and **Step 3**.
- **Database or CLI** (`supabase/`, `cli/`): run **Step 2** and **Step 3 with `--sql`**, plus a change-specific script exercising the touched SQL/CLI/UI path.

## 2. Static checks (run in parallel, quiet output)

Fresh worktree with no `node_modules`: run `npm ci` first.

```bash
npm run typecheck && npm run lint && npm test && npm run build
```

If any check fails, stop immediately and report `FAIL` — do not boot Docker on a broken build.

## 3. Live verification on the built app (when Tier requires it)

`run-live.sh` handles everything with guaranteed cleanup on exit:
- Checks ports `54321` / `3010` (exits `2` if busy — never kills another agent's demo).
- Starts Docker only if needed (and stops it on exit if it started it).
- Boots `supabase/demo/start.sh`, optionally runs all `supabase/tests/*.sql`, builds the **production bundle** into a temp `--outDir` with `demo.env` (never touching repo `dist/`), verifies no `supabase.co`/`supabase.in` URL is bundled, serves it with `vite preview`, runs `smoke.cjs`, runs your change-specific script, and cleans everything up.

1. **Write a short change-specific script** in `$TMPDIR/sq1-check.cjs` (or `.sh` for CLI-only checks) that tests:
   - the **exact user flow or bug repro** for this diff, plus
   - **one negative or edge case** (how it could break).
   - Available env vars inside `--script`: `BASE` (`http://127.0.0.1:3010`), `OUT` (screenshot dir), `PLAYWRIGHT_PATH`, `PLAYWRIGHT_CHANNEL` (pass `{ channel: process.env.PLAYWRIGHT_CHANNEL }` if set), `SQUAREONE_DEMO_EMAIL`, `SQUAREONE_DEMO_PASSWORD`, `SQUAREONE_URL` (`http://127.0.0.1:54321`), `DB_URL`, `SQUAREONE_CONFIG_DIR` (isolated temp dir for `node cli/squareone.mjs`).
   - Always copy the live-DB route block from `.claude/skills/verify/smoke.cjs` (`context.route(/supabase\.(co|in)\//, ...)`).
2. **Run it in one command:**
   ```bash
   # UI / app change:
   bash .claude/skills/verify/run-live.sh --script "$TMPDIR/sq1-check.cjs"

   # DB or CLI change (also runs all supabase/tests/*.sql against the demo DB):
   bash .claude/skills/verify/run-live.sh --sql --script "$TMPDIR/sq1-check.cjs"
   ```
   - Exit `0` = live checks passed; exit `1` = `FAIL`; exit `2` = `NOT FULLY CHECKED` (Docker unavailable or demo busy).
3. **Inspect screenshots (strict token budget):**
   - Open **only 1–3 screenshots** using `medium` resolution: the specific screen(s) this diff changed (mobile + desktop) plus any `FAIL-*.png` or custom screenshot from your script.
   - **Never** open all 17 smoke screenshots — `smoke.cjs` already checks every screen for crashes, HTTP `>= 400` errors, error boundaries, and horizontal overflow.
   - Delete `$TMPDIR/sq1-check.cjs` when done.

## Report

Keep it under 15 lines:
- **Line 1:** `PASS`, `FAIL`, or `NOT FULLY CHECKED` + short reason. Never report `PASS` if a required tier didn't run.
- **Scope & checks:** tier chosen, static checks result, SQL/CLI/smoke result, and what the change-specific check proved.
- **Failures (if any):** failing step, expected vs actual, and screenshot path.
- **Unchecked (if any):** exact gap and why.
