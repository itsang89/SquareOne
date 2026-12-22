-- Run against an isolated database as the DB owner. Fixtures roll back.
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/subscription_fixes.sql
begin;

create function pg_temp.new_owner(h text) returns uuid language plpgsql as $$
declare u uuid := gen_random_uuid();
begin
  insert into auth.users (id, aud, role, email) values (u, 'authenticated', 'authenticated', h || '@example.test');
  insert into public.agent_tokens (user_id, label, token_hash, scopes) values
    (u, 'Agent', decode(repeat(h, 32), 'hex'), array['accounts:write', 'subscriptions:write', 'subscriptions:read', 'stats:read']);
  return u;
end $$;

-- 1. Resuming skips the dates that passed while paused, and keeps the billing day.
do $$
declare
  u uuid := pg_temp.new_owner('a1');
  today date := (now() at time zone 'Asia/Hong_Kong')::date;
  first date := (date_trunc('month', today) - interval '3 months')::date;
  s uuid;
  weekly uuid;
begin
  -- Due on the 31st: next_date is clamped in short months, the anchor is not.
  insert into public.subscriptions (user_id, title, amount, cadence, next_date, active)
    values (u, 'Gym', 100, 'monthly', first, false) returning id into s;
  perform set_config('squareone.cron', 'on', true);
  update public.subscriptions set anchor_day = 31, next_date = (first + interval '1 month' - interval '1 day')::date where id = s;
  perform set_config('squareone.cron', 'off', true);
  insert into public.subscriptions (user_id, title, amount, cadence, next_date, active)
    values (u, 'Paper', 10, 'weekly', today - 21, false) returning id into weekly;

  perform public.run_agent_money(repeat('a1', 32), 'subscriptions.pause',
    jsonb_build_object('id', 'Gym', 'active', true, 'request_id', gen_random_uuid()));
  update public.subscriptions set active = true where id = weekly;
  assert (select active and next_date >= today and anchor_day = 31 from public.subscriptions where id = s), 'resume skips paused months, keeps day 31';
  assert (select next_date = today from public.subscriptions where id = weekly), 'a date due today is kept';
  perform public.post_due_subscriptions();
  perform set_config('squareone.cron', 'off', true);
  assert (select count(*) = 1 from public.entries where subscription_id = weekly), 'only today is posted';

  -- A past date set on purpose, and a rule that was never paused, still catch up.
  update public.subscriptions set active = false where id = weekly;
  update public.subscriptions set active = true, next_date = today - 14 where id = weekly;
  assert (select next_date = today - 14 from public.subscriptions where id = weekly), 'a date set by hand is kept';
  update public.subscriptions set title = 'News' where id = weekly;
  assert (select next_date = today - 14 from public.subscriptions where id = weekly), 'an active rule still catches up';
end $$;

-- 2. An active subscription never points at an archived account, in the app or through the agent.
do $$
declare
  u uuid := pg_temp.new_owner('a2');
  h text := repeat('a2', 32);
  card uuid := gen_random_uuid();
  s uuid;
begin
  insert into public.accounts (id, user_id, name) values (card, u, 'Card');
  insert into public.subscriptions (user_id, title, amount, cadence, next_date, account_id)
    values (u, 'Film', 50, 'monthly', current_date + 5, card) returning id into s;
  begin
    update public.accounts set archived = true where id = card;
    raise exception 'archived an account in use';
  exception when sqlstate 'PT409' then null; end;
  begin
    perform public.run_agent_money(h, 'accounts.archive', jsonb_build_object('id', 'Card', 'request_id', gen_random_uuid()));
    raise exception 'agent archived an account in use';
  exception when sqlstate 'PT409' then null; end;
  update public.accounts set name = 'Card 2' where id = card; -- other edits still work

  update public.subscriptions set active = false where id = s;
  update public.accounts set archived = true where id = card;
  begin
    perform public.run_agent_money(h, 'subscriptions.pause', jsonb_build_object('id', 'Film', 'active', true, 'request_id', gen_random_uuid()));
    raise exception 'resumed on an archived account';
  exception when sqlstate 'PT409' then null; end;
  update public.accounts set archived = false where id = card;
  update public.subscriptions set active = true where id = s;
end $$;

-- 3. A posted subscription's stored rate is not "the latest rate" (mirrors latestFx in utils/entryUi.ts).
do $$
declare
  u uuid := pg_temp.new_owner('a3');
  acct uuid := gen_random_uuid();
begin
  insert into public.accounts (id, user_id, name, currency) values (acct, u, 'Monzo', 'GBP');
  insert into public.subscriptions (user_id, title, amount, currency, fx_rate, account_id, cadence, next_date)
    values (u, 'SIM', 10, 'GBP', 9, acct, 'monthly', (now() at time zone 'Asia/Hong_Kong')::date);
  perform public.post_due_subscriptions();
  perform set_config('squareone.cron', 'off', true);
  assert public.agent_fx_rate(u, 'GBP') = 9, 'a subscription rate is used when it is the only one';
  -- Bank evidence beats it too, even if the posted entry stores a billed amount in its own currency.
  update public.entries set account_amount = amount where user_id = u;
  insert into public.entries (user_id, kind, title, amount, currency, fx_rate, account_id, account_amount, occurred_at)
    values (u, 'expense', 'Online', 110, 'HKD', 1, acct, 10, now() - interval '30 days');
  assert public.agent_fx_rate(u, 'GBP') = 11, 'a bank-implied rate wins over a newer subscription';
  insert into public.entries (user_id, kind, title, amount, currency, fx_rate, account_id, occurred_at)
    values (u, 'income', 'Pay', 100, 'GBP', 10, acct, now() - interval '20 days');
  assert public.agent_fx_rate(u, 'GBP') = 10, 'your own booked rate wins over a newer subscription';
end $$;

-- 4. Changing a subscription's kind drops a category of the other kind.
do $$
declare
  u uuid := pg_temp.new_owner('a4');
  h text := repeat('a4', 32);
  acct uuid := gen_random_uuid();
  food uuid := gen_random_uuid();
  pay uuid := gen_random_uuid();
  s uuid;
begin
  insert into public.accounts (id, user_id, name) values (acct, u, 'Bank');
  insert into public.categories (id, user_id, name, kind) values (food, u, 'Food', 'expense'), (pay, u, 'Pay', 'income');
  insert into public.subscriptions (user_id, title, amount, cadence, next_date, account_id, category_id)
    values (u, 'Thing', 50, 'monthly', current_date + 5, acct, food) returning id into s;
  perform public.run_agent_money(h, 'subscriptions.edit', jsonb_build_object('id', 'Thing', 'kind', 'expense', 'request_id', gen_random_uuid()));
  assert (select category_id = food from public.subscriptions where id = s), 'same kind keeps the category';
  perform public.run_agent_money(h, 'subscriptions.edit', jsonb_build_object('id', 'Thing', 'kind', 'income', 'request_id', gen_random_uuid()));
  assert (select kind = 'income' and category_id is null from public.subscriptions where id = s), 'new kind drops the old category';
  perform public.run_agent_money(h, 'subscriptions.edit', jsonb_build_object('id', 'Thing', 'kind', 'expense', 'category', 'Food', 'request_id', gen_random_uuid()));
  assert (select category_id = food from public.subscriptions where id = s), 'a category given with the kind is used';
end $$;

rollback;
