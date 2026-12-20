-- Run against an isolated database as the DB owner. Fixtures roll back.
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/agent_fx_fallback.sql
begin;

do $$
declare
  owner_id uuid := gen_random_uuid();
  hsbc uuid := gen_random_uuid();   -- HKD
  monzo uuid := gen_random_uuid();  -- GBP
  eur uuid := gen_random_uuid();
  sim uuid;
  today text := (now() at time zone 'Asia/Hong_Kong')::date::text;
  h text := repeat('ef', 32);
  r jsonb;
begin
  insert into auth.users (id, aud, role, email) values (owner_id, 'authenticated', 'authenticated', 'fx@example.test');
  insert into public.agent_tokens (user_id, label, token_hash, scopes) values
    (owner_id, 'Agent', decode(h, 'hex'), array['entries:read', 'entries:write', 'stats:read', 'accounts:write', 'categories:write', 'subscriptions:write']);
  insert into public.accounts (id, user_id, name, currency) values (hsbc, owner_id, 'HSBC', 'HKD'), (monzo, owner_id, 'Monzo', 'GBP');

  -- Only an HKD → GBP top-up: no entry is booked in GBP.
  insert into public.entries (user_id, kind, title, amount, currency, fx_rate, account_id, to_account_id, to_amount)
    values (owner_id, 'transfer', 'Top up', 10000, 'HKD', 1, hsbc, monzo, 985.5);
  assert public.agent_fx_rate(owner_id, 'GBP') = 10.147133, 'implied rate';
  assert public.agent_fx_rate(owner_id, 'HKD') = 1, 'HKD is 1';
  assert public.agent_fx_rate(owner_id, 'USD') is null, 'no evidence, no rate';

  r := public.run_agent_money(h, 'balances.get', '{}');
  -- -10000 HKD + 985.5 GBP at the implied rate: the top-up is worth what it cost, not 985.50.
  assert r->>'net_worth' in ('0', '0.00'), 'net worth is rounded by the RPC: ' || (r->>'net_worth');

  r := public.run_agent_money(h, 'accounts.reconcile',
    jsonb_build_object('id', 'Monzo', 'balance', '990', 'dry_run', true));
  assert (r->>'fx_rate')::numeric = 10.147133, 'reconcile rate: ' || r::text;

  -- A booked GBP entry wins over the implied rate.
  insert into public.entries (user_id, kind, title, amount, currency, fx_rate, account_id, occurred_at)
    values (owner_id, 'expense', 'Coffee', 1, 'GBP', 10, monzo, now() - interval '1 day');
  assert public.agent_fx_rate(owner_id, 'GBP') = 10, 'booked rate first';

  -- Reconcile for real, not just a preview: £984.50 expected, £990 actual.
  r := public.run_agent_money(h, 'accounts.reconcile', jsonb_build_object('id', 'Monzo', 'balance', '990',
    'request_id', 'cccccccc-0000-0000-0000-000000000001'));
  assert r->>'status' = 'reconciled', 'reconciled: ' || r::text;
  assert (select amount = 5.5 and currency = 'GBP' and fx_rate = 10 from public.entries where id = (r->>'id')::uuid), 'reconcile entry';
  assert public.agent_account_balance(owner_id, monzo) = 990, 'balance after reconcile';

  -- Billed-amount fallback: HKD spent from a EUR account, nothing booked in EUR.
  insert into public.accounts (id, user_id, name, currency) values (eur, owner_id, 'Euro', 'EUR');
  insert into public.entries (user_id, kind, title, amount, currency, fx_rate, account_id, account_amount)
    values (owner_id, 'expense', 'Online', 1024.04, 'HKD', 1, eur, 128);
  assert public.agent_fx_rate(owner_id, 'EUR') = 8.000313, 'billed rate, tie rounds up';

  -- Subscriptions: currency comes from the account, and the daily job can post it.
  r := public.run_agent_money(h, 'subscriptions.add', jsonb_build_object('title', 'SIM', 'amount', '10', 'cadence', 'monthly',
    'next_date', today, 'account', 'Monzo', 'request_id', 'cccccccc-0000-0000-0000-000000000002'));
  sim := (r->>'id')::uuid;
  assert (select currency = 'GBP' and fx_rate = 10 from public.subscriptions where id = sim), 'currency and rate from the account';

  begin
    perform public.run_agent_money(h, 'subscriptions.add', jsonb_build_object('title', 'Bad', 'amount', '10', 'cadence', 'monthly',
      'next_date', today, 'account', 'Monzo', 'currency', 'HKD', 'request_id', 'cccccccc-0000-0000-0000-000000000003'));
    raise exception 'mismatched currency accepted';
  exception when sqlstate 'PT400' then null; end;
  begin
    perform public.run_agent_money(h, 'subscriptions.add', jsonb_build_object('title', 'Yen', 'amount', '10', 'cadence', 'monthly',
      'next_date', today, 'currency', 'JPY', 'request_id', 'cccccccc-0000-0000-0000-000000000004'));
    raise exception 'foreign rule with no rate accepted';
  exception when sqlstate 'PT400' then null; end;

  -- Detaching the account keeps the currency; moving to another account adopts it.
  perform public.run_agent_money(h, 'subscriptions.edit', jsonb_build_object('id', 'SIM', 'account', 'none',
    'request_id', 'cccccccc-0000-0000-0000-000000000005'));
  assert (select currency = 'GBP' and fx_rate = 10 and account_id is null from public.subscriptions where id = sim), 'detach keeps GBP';
  perform public.run_agent_money(h, 'subscriptions.edit', jsonb_build_object('id', 'SIM', 'account', 'Euro',
    'request_id', 'cccccccc-0000-0000-0000-000000000006'));
  assert (select currency = 'EUR' and fx_rate = 8.000313 from public.subscriptions where id = sim), 'new account, new currency';
  perform public.run_agent_money(h, 'subscriptions.edit', jsonb_build_object('id', 'SIM', 'account', 'Monzo',
    'request_id', 'cccccccc-0000-0000-0000-000000000007'));

  perform public.post_due_subscriptions();
  assert (select count(*) = 1 and min(currency) = 'GBP' and min(fx_rate) = 10 from public.entries where subscription_id = sim), 'cron posted it';

  -- An old rule stored at 1:1 posts with the known rate, and that entry never becomes "the rate".
  perform set_config('squareone.cron', 'off', true); -- the run above left it on, which skips the anchor_day trigger
  insert into public.subscriptions (user_id, title, amount, currency, fx_rate, account_id, cadence, next_date)
    values (owner_id, 'Old SIM', 10, 'GBP', 1, monzo, 'monthly', today::date) returning id into sim;
  perform public.post_due_subscriptions();
  assert (select min(fx_rate) = 10 from public.entries where subscription_id = sim), 'legacy rule posted at the known rate';
  assert public.agent_fx_rate(owner_id, 'GBP') = 10, 'booked rate unchanged';
end
$$;

rollback;
