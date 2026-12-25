-- Run against an isolated database as the DB owner. Fixtures roll back.
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/subscription_income_account.sql
begin;

create function pg_temp.new_owner(h text) returns uuid language plpgsql as $$
declare u uuid := gen_random_uuid();
begin
  insert into auth.users (id, aud, role, email) values (u, 'authenticated', 'authenticated', h || '@example.test');
  insert into public.agent_tokens (user_id, label, token_hash, scopes) values
    (u, 'Agent', decode(repeat(h, 32), 'hex'), array['accounts:write', 'accounts:delete', 'subscriptions:write', 'subscriptions:read']);
  return u;
end $$;

-- Active income subscriptions must have an account; paused ones detached by account deletion
-- cannot be resumed until a replacement account is chosen.
do $$
declare
  u uuid := pg_temp.new_owner('b1');
  h text := repeat('b1', 32);
  a1 uuid := gen_random_uuid();
  a2 uuid := gen_random_uuid();
  s uuid;
  exp uuid;
  today date := (now() at time zone 'Asia/Hong_Kong')::date;
begin
  insert into public.accounts (id, user_id, name) values (a1, u, 'Old Bank'), (a2, u, 'New Bank');

  -- Inserting an active income subscription without an account fails with PT409.
  begin
    insert into public.subscriptions (user_id, kind, title, amount, cadence, next_date, active, account_id)
      values (u, 'income', 'Salary', 1000, 'monthly', today, true, null);
    raise exception 'inserted active accountless income subscription';
  exception when sqlstate 'PT409' then null; end;

  -- Active expense subscription without an account still works, but switching it to income fails.
  insert into public.subscriptions (user_id, kind, title, amount, cadence, next_date, active, account_id)
    values (u, 'expense', 'Cloud', 20, 'monthly', today + 5, true, null) returning id into exp;
  begin
    update public.subscriptions set kind = 'income' where id = exp;
    raise exception 'switched active accountless expense to income';
  exception when sqlstate 'PT409' then null; end;

  -- Active income subscription with an account succeeds; pausing + deleting account detaches it.
  insert into public.subscriptions (user_id, kind, title, amount, cadence, next_date, active, account_id)
    values (u, 'income', 'Paycheck', 5000, 'monthly', today, true, a1) returning id into s;
  update public.subscriptions set active = false where id = s;
  delete from public.accounts where id = a1;
  assert (select not active and account_id is null from public.subscriptions where id = s), 'paused income should be detached';

  -- Editing while still paused is allowed.
  update public.subscriptions set title = 'Monthly Paycheck' where id = s;

  -- Resuming via SQL or Agent RPC without choosing a new account fails with PT409.
  begin
    update public.subscriptions set active = true where id = s;
    raise exception 'resumed detached income subscription via SQL';
  exception when sqlstate 'PT409' then null; end;

  begin
    perform public.run_agent_money(h, 'subscriptions.pause',
      jsonb_build_object('id', 'Monthly Paycheck', 'active', true, 'request_id', gen_random_uuid()));
    raise exception 'resumed detached income subscription via agent RPC';
  exception when sqlstate 'PT409' then null; end;

  -- Assigning a replacement account and resuming works, and cron posts the income entry.
  update public.subscriptions set account_id = a2, active = true where id = s;
  perform public.post_due_subscriptions();
  perform set_config('squareone.cron', 'off', true);
  assert (select count(*) = 1 and bool_and(account_id = a2 and kind = 'income') from public.entries where subscription_id = s),
    'resumed income subscription should post cleanly';

  raise notice 'subscription_income_account: all assertions passed';
end $$;

rollback;
