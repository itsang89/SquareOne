---
name: ship-bugfix
description: Standard bug-fix and PR shipping workflow for SquareOne. Use for automated bug-hunt loops or when reproducing, fixing, verifying, reviewing, and opening a PR for a small, isolated bug.
---

# SquareOne bug-fix & shipping workflow

Follow every step in order. **Never** edit `main` directly or auto-merge a PR.

1. **Isolate:** Work in a clean worktree branched off `origin/main` (use `bug-hunt/<slug>` for loop runs). Never touch unrelated files.
2. **Confirm & reproduce first:** Trace real callers to confirm the bug. Add a failing test (Vitest under `utils/`, or SQL test under `supabase/tests/` when DB/RPC is involved) that fails *before* changing app code. No deterministic repro → discard scratch edits and report only.
3. **Scope check:** Fix **one** bug per branch/PR with a minimal, reversible diff. Stop and report (no code) if the fix needs a production DB migration, changes UX/product behavior ambiguously, adds a dependency, or spans unrelated modules. If it touches entries, trips, budgets, accounts, categories, subscriptions, friends, multi-currency, stats, or balances, include Agent CLI/RPC parity per `AGENTS.md` or stop and report.
4. **Fix & verify:** Apply the minimal fix, confirm the new test passes, and run `npm run typecheck && npm run lint && npm test && npm run build`. Cap fix-and-recheck retries at 2 rounds.
5. **Independent review:** Spawn a fresh Codex reviewer on this worktree (`room-cli thread spawn --parent-self --project "$ROOM_PROJECT_ID" --environment "$ROOM_ENVIRONMENT_ID" --provider codex --model gpt-6.2-sol --permission-mode auto`) to check `git diff origin/main...HEAD` for regressions, edge cases, and parity gaps. Fix valid findings and re-run checks (1 review pass max).
6. **Open PR & wait:** Commit cleanly, push the branch, and open a PR (`gh pr create --base main`) with: what broke, how the test reproduces it, check results, and reviewer verdict. Add `--label bug-hunt` for loop runs. Wait for Isaac to merge or close.
