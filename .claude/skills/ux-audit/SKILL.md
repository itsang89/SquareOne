---
name: ux-audit
description: Hands-on UI/UX audit of SquareOne as a real first-time user with Playwright on the isolated demo. Report only. Use when Isaac asks to click-test, UX audit, "use the app like a real user", or test flows before a cutover.
---

# SquareOne UX audit (report only)

**Never** edit app code, commit, push, or use `.env.local` / the live DB.

1. **Setup:** read `docs/agent.md` ("Isolated local demo") and AGENTS.md. Docker must be running. Run `bash supabase/demo/start.sh`, then the printed Vite command (serves 127.0.0.1:3010). Use the printed demo credentials.
2. **Browser:** Playwright with its own `--user-data-dir` in `$TMPDIR`. Mobile 390x844 first, then one desktop pass at 1440x900. Screenshot each step to `$TMPDIR/ux-audit/`.
3. **Walk:** login, first landing, empty states. Add accounts, categories, friends. Add every entry kind (expense with arithmetic like 12+8, split with friends, other currency; income; transfer; settlement), using the Today/Yesterday/Pick date chips. Edit, delete, ledger search and filter, charts, wallet, subscriptions, friends and friend detail, settle, global search, profile, import, agent access, dark mode, offline (`context.setOffline`) and reconnect. If Isaac names flows, do only those.
4. **Break it:** empty submit, bad amounts, share > amount, back mid-form, double-tap save. Note console errors and slow loads.
5. **Per issue:** screen, action, result, why it's wrong, suggested fix, screenshot path.
6. **Deliver:** `docs/evals/{YYYY-MM-DD}-ux-walkthrough.md`, ranked P0 broken / P1 friction / P2 polish, 1-2 lines each. Final message: the same list, very concise.
7. **Cleanup:** stop Vite (own PID only), then run the demo cleanup command.
