---
name: ship-bugfix
description: Standard bug-fix and PR shipping workflow for SquareOne. Use for automated bug-hunt loops or when reproducing, fixing, verifying, reviewing, and opening a PR for a small, isolated bug.
---

# SquareOne bug-fix & shipping workflow

Follow every step in order. **Never** edit `main` directly or force-push. Always ship through a PR.

1. **Isolate:** Work in a clean worktree branched off `origin/main` (use `bug-hunt/<slug>` for loop runs). Never touch unrelated files.
2. **Confirm & reproduce first:** Trace real callers to confirm the bug. Add a failing test (Vitest under `utils/`, or SQL test under `supabase/tests/` when DB/RPC is involved) that fails *before* changing app code. No deterministic repro → discard scratch edits and report only.
3. **Scope check:** Fix **one** bug per branch/PR with a minimal, reversible diff. Stop and report (no code) if the fix needs a production DB migration, changes UX/product behavior ambiguously, adds a dependency, or spans unrelated modules. If it touches entries, trips, budgets, accounts, categories, subscriptions, friends, multi-currency, stats, or balances, include Agent CLI/RPC parity per `AGENTS.md` or stop and report.
4. **Fix & verify:** Apply the minimal fix, confirm the new test passes, and run `npm run typecheck && npm run lint && npm test && npm run build`. Cap fix-and-recheck retries at 2 rounds.
5. **Independent review:** Spawn a fresh Codex reviewer on this worktree (`room-cli thread spawn --parent-self --project "$ROOM_PROJECT_ID" --environment "$ROOM_ENVIRONMENT_ID" --provider codex --model gpt-6.3-astra --permission-mode auto`) to check `git diff origin/main...HEAD` for regressions, edge cases, and parity gaps. Require an explicit verdict: `APPROVE` (0 blocking/regression findings) or `REQUEST_CHANGES`. If valid findings need code edits, fix them, re-run all Step 4 checks, and run a second Codex pass (2 passes max). Archive reviewer threads when done.
6. **Open PR & conditional auto-merge:** Commit cleanly, push the branch, and open a PR (`gh pr create --base main`) with: what broke, how the test reproduces it, check results, and reviewer verdict. Add `--label bug-hunt` for loop runs.
   - **Auto-merge** (`gh pr merge <num> --squash --delete-branch`) **only when ALL hold** (and the caller permits auto-merge):
     1. **No high-risk files touched:** diff does not touch `supabase/`, `context/AuthContext.tsx`, `context/AppContext.tsx`, `utils/calculations.ts`, `public/sw.js`, or `package.json`.
     2. **Small, isolated diff:** ≤ 150 non-test lines changed (`git diff --numstat origin/main...HEAD`, excluding `*.test.*`) and ≤ 4 non-test files.
     3. **Clean verification:** deterministic failing-before-fix test + all Step 4 checks green on the final commit.
     4. **Hard Codex `APPROVE`:** final diff has an explicit `APPROVE` with 0 blocking/regression findings from the last Codex pass.
   - **Otherwise** (or if `gh pr merge` fails): leave the PR open and wait for Isaac to merge or close.
