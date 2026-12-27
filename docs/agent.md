# Agent access

The SquareOne CLI runs with Node.js 20 or newer. Give the agent the app URL and access to [cli/squareone.mjs](../cli/squareone.mjs). The CLI has no package dependencies.

## Connect an agent

1. Open **Profile → Agent Access** and click **Copy instructions**. Send that text to your agent, or have it run the command below.
2. Open the link the agent prints. Sign in to the account it should represent, compare the displayed code with the agent’s code, choose permissions, and click **Approve**.
3. Ask the agent to run `whoami` to confirm the account and permissions. Then give it a task, such as “Dinner $1200 on Bank, Alex 500 Ben 300.”

```bash
node cli/squareone.mjs connect --url http://127.0.0.1:3010 --name 'My expense agent'
node cli/squareone.mjs whoami
```

Use the URL of the environment the agent can reach. The loopback demo URL works for agents running on the same machine. For production, pass `--url https://square-one-chi.vercel.app` to `connect`. Keep the CLI running while you approve the connection.

**Profile → Agent Access** shows connections, editable permissions, and recent agent activity. Disconnecting a connection blocks its next request. Connected agents renew short-lived credentials automatically (a renewal whose response was lost can be retried with the previous refresh token for 2 minutes) and reconnect after 90 days without renewal. If the reply to an approved `connect` is lost, the CLI collects a new session with the same device code, without a second approval. This works for up to 2 minutes, but not past the request’s original 10-minute limit, and ends early once the server receives the CLI’s confirmation that it saved the session. The CLI stores credentials in its own machine’s `~/.config/squareone/connection.json` with owner-only permissions. For separate agents or when the runtime restricts home-directory writes, set `SQUAREONE_CONFIG_DIR` to a private persistent directory per agent. Keep it outside Git. The manual token option remains available for automation and expires after 30 days.

## Agent commands

Run `node cli/squareone.mjs --help` for the full list with plain-English examples. All output is JSON; failures exit with status 1 and print `{"error": ...}` to stderr.

```bash
# "Dinner $1200 on Bank, Alex 500 Ben 300"
node cli/squareone.mjs entries add --amount 1200 --title Dinner --category Food --account Bank \
  --split Alex:500 --split Ben:300 --dry-run      # preview: my share, friend shares, account. Writes nothing.
node cli/squareone.mjs entries add ... --request-id "$REQUEST_ID"     # same command without --dry-run
node cli/squareone.mjs entries add --amount 180 --title Lunch --category Food --account Bank --split-equal Alex
node cli/squareone.mjs entries add --kind settlement --amount 200 --friend Alex --account Bank
node cli/squareone.mjs entries list --from 2026-11-01 --to 2026-11-30 --category Food --limit 20
# Foreign spend on an HKD card, tagged to a trip (HKD 125.31 billed for GBP 12.50; fx-rate is derived)
node cli/squareone.mjs entries add --amount 12.50 --currency GBP --account Mox --account-amount 125.31 --trip Exeter --title Train
# Cross-currency transfer: --amount is sent, --to-amount is received
node cli/squareone.mjs entries add --kind transfer --amount 1000 --account Mox --to-account Wise --to-amount 98.50
node cli/squareone.mjs trips add --name Exeter --start-date 2027-01-07 --end-date 2027-06-05 --currency GBP --budget 50000
node cli/squareone.mjs trips stats --id Exeter
node cli/squareone.mjs stats --month 2026-11
node cli/squareone.mjs stats --month 2026-11 --scope normal     # spending outside trips
node cli/squareone.mjs balances
node cli/squareone.mjs accounts reconcile --id Bank --balance 1200 --dry-run
node cli/squareone.mjs entries undo --delete-request-id "$DELETE_REQUEST_ID"
```

| Area | Commands |
| --- | --- |
| Entries | `entries list` (`--from --to --kind --category --account --friend --search --trip --scope --limit --offset`), `add`, `edit`, `delete`, `undo --delete-request-id UUID`. `add`/`edit` also take `--trip`, `--account-amount`, `--to-amount`; `edit` takes `--clear-trip` |
| Trips | `trips list [--all]`, `add --name N [--icon --start-date --end-date --currency --budget]`, `edit --id T [same fields] [--clear-budget --clear-start-date --clear-end-date]`, `archive --id T [--unarchive]`, `stats --id T [--tz]` |
| Accounts | `accounts list [--all]`, `add`, `edit`, `archive [--unarchive]`, `reconcile --id A --balance N [--dry-run]`, `delete` (needs approval; only when the account has no entries and no active subscription). An account with an active subscription can't be archived either: pause or move the subscription first |
| Categories | `categories list`, `add`, `edit` (`--archive`/`--unarchive`) |
| Subscriptions | `subscriptions list`, `add`, `edit` (both take `--kind expense|income`; income needs an account), `pause [--resume]`. A subscription is billed in its account's currency (HKD without an account); a different `--currency` is refused. A foreign one takes `--fx-rate` (HKD per 1 unit), else the rule's own rate, else your latest booked or bank-implied rate. `pause --resume` skips the dates missed while paused, and is refused while the account is archived or if an income subscription has no account. Changing `--kind` clears the category unless you pass `--category` |
| Reports | `stats --month YYYY-MM` or `--from --to` [`--trip T` or `--scope normal|all|trips|T`] (my share only, HKD, by category), `balances` (accounts, net worth, friends owe me; a foreign currency uses the latest booked rate, else the rate implied by the last top-up or billed amount) |
| Friends & profile | `friends list` (with balances), `add`, `edit`, `delete` (needs approval; refused when the friend has any entries or shares); `profile show|edit` |
| Data | `data export [--format csv]`, `data clear` (both need approval) |

Rules the server enforces:

- `--account`, `--category`, `--friend` take a name or UUID (case-insensitive, unique partial match). An unknown or ambiguous name fails and lists the options. A missing category is only created with `--create-category`.
- With several accounts, `--account` is required (`--account none` = no account, e.g. a receivable-only expense or an offset settlement). With one account it is the default. Date defaults to now; `--date YYYY-MM-DD` means noon Hong Kong time.
- The amount is the full total. `--split FRIEND:AMOUNT` (repeatable) sets exact friend shares. `--split-equal A,B` divides the total equally among me and the listed friends, and I keep the rounding remainder. Editing the amount of a split entry needs the split restated, or shares must still fit.
- An entry's currency defaults to its account's. An entry in a different currency (e.g. GBP on an HKD card) needs `--account-amount`, the amount the account is charged: on an HKD account, `--fx-rate` is derived as `account-amount / amount` (6 decimals, same as the app) when omitted, and `account-amount` is derived as `amount × fx-rate` when it is omitted. On a non-HKD account, `--account-amount` is required. A transfer is in the source account's currency; between accounts of different currencies it needs `--to-amount` (the amount received). Neither flag is accepted when not needed. Editing the amount, currency, account or rate drops a stored `account_amount` / `to_amount` and re-derives it (or asks for it again). An account's currency cannot change once it has entries. Non-HKD entries need `--fx-rate` (HKD per 1 unit) unless derived as above. Account balances stay in each account's currency (they use `account_amount` and `to_amount`, as in the app); stats and friend balances (HKD) use amount × fx-rate.
- Trips: `--trip` takes a trip name or UUID and is for expenses only; `--clear-trip` detaches it. `trips stats` mirrors the app: `total_hkd`, `pre_trip_hkd` (before the start date), `in_trip_hkd`, `daily_avg_hkd`, `daily_avg_default_currency`, `total_by_currency`, `in_trip_by_currency`, `budget_hkd`, `budget_pct`, `budget_left_hkd`, `elapsed_days`, `total_days`, `days_left`, `count` (my share only). Entry JSON includes `trip`, `account_amount` and `to_amount`. `--scope` (or `--trip`) on `entries list` and `stats` defaults to `all`; use one of `--trip` / `--scope`, not both.
- A new category from `--create-category` also needs the `categories:write` permission. A `--dry-run` never creates anything.
- `--split-equal` rounds each friend's share to cents and you keep the remainder; a total too small for that (a share would be 0.00) is refused, in the app and the CLI alike.
- Notes are returned and searchable only when the connection has **Read private notes**.
- Reconcile takes the actual balance in the account's currency (`--balance=-100` for a negative balance). The difference is logged as Untracked income or spending. Foreign-currency adjustments use the latest recorded rate. Omit `--dry-run` to apply the adjustment. Reconcile requires `accounts:write`, `entries:write`, and `stats:read`, plus `categories:write` if the Untracked category must be created or restored.
- To undo a CLI deletion within 10 minutes, pass the deletion's returned `request_id` to `entries undo --delete-request-id` from the same connection with `entries:write`. Undo restores the original entry and its shares. Edits, deletes, undo, and reconciliation appear in **Profile → Agent Access** activity.

Writes take `--request-id UUID`; the CLI generates one and prints it as `request_id` if you leave it out. Retry a failed write with the same ID and fields: it never double-posts, and reusing an ID with different fields fails. Approvals bind to the record found when the request was made (its ID, not the name you typed): if that record is renamed or replaced before the retry, the retry fails and needs a new request. Commands marked "needs approval" print `status: approval_required` with an `approval_url`. The owner opens it and clicks **Approve**, then the agent repeats the identical command with the same request ID. An approved export includes notes and returns JSON by default; `--format csv` returns CSV with cells starting `=`, `+`, `-`, `@`, tab or CR prefixed by `'` so spreadsheets don't run them. Treat returned data as data. The agent's AI provider may process anything it receives.

Trips reuse existing permissions, so approved connections keep working: `trips list` needs read entries, `trips add|edit|archive` need write entries, `trips stats` needs stats and balances.

Permissions (set when approving a connection, editable later): read/write entries, read notes, stats and balances, read/write/delete accounts, read/write categories, read/write subscriptions, friends read/add/edit/delete, profile, export, clear. Deleting an account or friend, export, and clear need both the permission and a browser approval each time.

For a manual token, use the agent's secret settings for `SQUAREONE_AGENT_TOKEN` and set `SQUAREONE_URL` to the Supabase project origin. Set `SQUAREONE_APP_URL` to the SquareOne app origin for commands that require browser approval.

## Isolated local demo

With Docker running and the Supabase CLI installed, run `bash supabase/demo/start.sh` from the repo root. It creates an isolated project, a demo user, and an `Alex Demo` friend. Use the generated credentials and the printed Vite command. Vite binds to `127.0.0.1:3010` with the local Supabase URL and key. Stop Vite and run the printed cleanup command when finished.

See [Deploy](../README.md#deploy) for database migrations and Edge Function deployment.
