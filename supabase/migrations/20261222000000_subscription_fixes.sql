-- Four subscription fixes. The rules live in triggers, so the app and the agent CLI both follow them.

-- 1. Resuming a paused subscription skips the dates that passed while it was paused, instead of
--    posting them all on the next run. A next_date set in the same update is kept.
create or replace function public.subscriptions_set_anchor() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.next_date is distinct from old.next_date then
    if coalesce(current_setting('squareone.cron', true), '') <> 'on' then
      new.anchor_day := extract(day from new.next_date);
    end if;
  elsif new.active and not old.active then
    while new.next_date < (now() at time zone 'Asia/Hong_Kong')::date loop
      new.next_date := public.next_due_date(new.next_date, new.cadence, new.anchor_day);
    end loop;
  end if;
  return new;
end;
$$;

-- 2. An active subscription never points at an archived account (it kept billing it). Same rule as
--    deleting an account. PT409 reaches the app and the agent as a readable error.
create function public.accounts_block_subscription_archive() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from public.subscriptions s where s.account_id = new.id and s.user_id = new.user_id and s.active) then
    raise exception 'An active subscription uses this account. Pause or move the subscription first.' using errcode = 'PT409';
  end if;
  return new;
end;
$$;
create trigger accounts_block_subscription_archive before update on public.accounts
  for each row when (new.archived and not old.archived) execute function public.accounts_block_subscription_archive();

create function public.subscriptions_block_archived_account() returns trigger
language plpgsql set search_path = '' as $$
declare
  is_archived boolean;
begin
  -- The lock makes a simultaneous archive wait for this change, or this change wait for it.
  select a.archived into is_archived from public.accounts a where a.id = new.account_id and a.user_id = new.user_id for share;
  if is_archived then
    raise exception 'That subscription''s account is archived. Restore it or choose another account first.' using errcode = 'PT409';
  end if;
  return new;
end;
$$;
create trigger subscriptions_block_archived_account before insert or update of active, account_id on public.subscriptions
  for each row when (new.active and new.account_id is not null) execute function public.subscriptions_block_archived_account();
-- Subscriptions already on an archived account are paused; they show as paused in the app. Runs after
-- the triggers exist: they lock out other writes until commit, so none slips in between.
update public.subscriptions s set active = false
  from public.accounts a where a.id = s.account_id and a.user_id = s.user_id and a.archived and s.active;

-- 3. A posted subscription carries the rate saved on its rule, which may be old. Use it only when
--    there is no other evidence. Mirrors latestFx in utils/entryUi.ts.
create or replace function public.agent_fx_rate(p_user uuid, p_currency text) returns numeric
language sql stable set search_path = '' as $$
  select case when p_currency = 'HKD' then 1 else coalesce(
    (select e.fx_rate from public.entries e where e.user_id = p_user and e.currency = p_currency and e.fx_rate <> 1
       and e.subscription_id is null
     order by e.occurred_at desc, e.id limit 1),
    (select round(e.amount * e.fx_rate / x.amt, 6) from public.entries e
     cross join lateral (values (e.account_id, e.account_amount, 0), (e.to_account_id, e.to_amount, 1)) x(account_id, amt, side)
     join public.accounts a on a.id = x.account_id and a.user_id = p_user and a.currency = p_currency
     where e.user_id = p_user and e.currency <> p_currency and x.amt > 0 and round(e.amount * e.fx_rate / x.amt, 6) > 0
     order by e.occurred_at desc, e.id, x.side limit 1),
    (select e.fx_rate from public.entries e where e.user_id = p_user and e.currency = p_currency and e.fx_rate <> 1
     order by e.occurred_at desc, e.id limit 1)) end;
$$;

-- 4. subscriptions.edit --kind drops a category of the old kind, as the app does.
do $patch$
declare
  definition text := pg_get_functiondef('public.run_agent_money(text,text,jsonb)'::regprocedure);
  old_fragment text := $q$category_id = case when p_payload ? 'category' then cat else category_id end,
          account_id = case when p_payload ? 'account' then acct else account_id end,
          cadence =$q$;
  new_fragment text := $q$category_id = case when p_payload ? 'category' then cat
            when p_payload->>'kind' <> subscriptions.kind then null else category_id end,
          account_id = case when p_payload ? 'account' then acct else account_id end,
          cadence =$q$;
  n integer := (length(definition) - length(replace(definition, old_fragment, ''))) / length(old_fragment);
begin
  if n <> 1 then raise exception 'subscription kind patch matched % times', n; end if;
  execute replace(definition, old_fragment, new_fragment);
end
$patch$;
