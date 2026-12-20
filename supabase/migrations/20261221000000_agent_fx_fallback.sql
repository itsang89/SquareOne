-- Agent parity with utils/entryUi.ts latestFx: when nothing is booked in a currency (e.g. only an
-- HKD → GBP top-up), use the newest rate implied by account_amount / to_amount instead of 1:1.
-- Changes balances.get net_worth (now rounded to cents) and accounts.reconcile.
-- Also: subscriptions.add/edit take their currency from the account and can fill in the rate,
-- so the daily job no longer rejects a rule on a foreign account. No new flags or scopes.
-- The daily job posts an old foreign rule stored at 1:1 with your known rate; with none known it
-- still posts at 1:1 (the app flags the rule until a rate is saved).

create function public.agent_fx_rate(p_user uuid, p_currency text) returns numeric
language sql stable set search_path = '' as $$
  select case when p_currency = 'HKD' then 1 else coalesce(
    (select e.fx_rate from public.entries e where e.user_id = p_user and e.currency = p_currency and e.fx_rate <> 1
     order by e.occurred_at desc, e.id limit 1),
    (select round(e.amount * e.fx_rate / x.amt, 6) from public.entries e
     cross join lateral (values (e.account_id, e.account_amount, 0), (e.to_account_id, e.to_amount, 1)) x(account_id, amt, side)
     join public.accounts a on a.id = x.account_id and a.user_id = p_user and a.currency = p_currency
     where e.user_id = p_user and x.amt > 0 and round(e.amount * e.fx_rate / x.amt, 6) > 0
     order by e.occurred_at desc, e.id, x.side limit 1)) end;
$$;
revoke execute on function public.agent_fx_rate(uuid, text) from public, anon, authenticated, service_role;

-- Currency and HKD rate for subscriptions.add / edit. A stored foreign rate of 1 counts as unset.
create function public.agent_subscription_money(p_user uuid, p_id uuid, p_account uuid, p_payload jsonb,
  out currency text, out fx_rate numeric)
language plpgsql stable set search_path = '' as $$
declare
  old public.subscriptions;
  account_currency text;
begin
  select * into old from public.subscriptions s where s.id = p_id and s.user_id = p_user;
  select a.currency into account_currency from public.accounts a where a.user_id = p_user
    and a.id = case when p_payload ? 'account' then p_account else old.account_id end;
  -- Adding, or moving to another account, adopts that account's currency. A plain edit keeps the rule's.
  currency := coalesce(upper(p_payload->>'currency'),
    case when old.id is null or p_payload ? 'account' then account_currency end, old.currency, 'HKD');
  if account_currency <> currency then
    raise sqlstate 'PT400' using message = format(
      'That account is in %s, not %s. Use --currency %s (check --amount) or another --account.', account_currency, currency, account_currency);
  end if;
  fx_rate := case
    when currency = 'HKD' then 1
    when p_payload ? 'fx_rate' then (p_payload->>'fx_rate')::numeric
    when old.currency = currency and old.fx_rate <> 1 then old.fx_rate
    else nullif(public.agent_fx_rate(p_user, currency), 1) end;
  if fx_rate is null then
    raise sqlstate 'PT400' using message = format('No %s rate yet: add --fx-rate (HKD per 1 %s).', currency, currency);
  end if;
end;
$$;
revoke execute on function public.agent_subscription_money(uuid, uuid, uuid, jsonb) from public, anon, authenticated, service_role;

do $patch$
declare
  target regprocedure;
  definition text;
  old_fragment text;
  new_fragment text;
  n integer;
begin
  for target, old_fragment, new_fragment in values
    ('public.run_agent_money(text,text,jsonb)'::regprocedure,
     $q$coalesce((select sum(acc.balance * case when acc.currency = 'HKD' then 1 else coalesce(
            (select e.fx_rate from public.entries e where e.user_id = uid and e.currency = acc.currency
             order by e.occurred_at desc limit 1), 1) end) from acc), 0) + coalesce((select sum(balance) from fr where balance > 0), 0),$q$,
     $q$round(coalesce((select sum(acc.balance * coalesce(public.agent_fx_rate(uid, acc.currency), 1)) from acc), 0)
            + coalesce((select sum(balance) from fr where balance > 0), 0), 2),$q$),
    ('public.run_agent_money(text,text,jsonb)'::regprocedure,
     $q$      elsif cur is not null and cur <> 'HKD' then
        raise sqlstate 'PT400' using message = 'A non-HKD subscription needs --fx-rate.';
      end if;$q$,
     $q$      end if;$q$),
    ('public.run_agent_money(text,text,jsonb)'::regprocedure,
     $q$      if p_operation = 'subscriptions.add' then$q$,
     $q$      select m.currency, m.fx_rate into cur, fx from public.agent_subscription_money(uid, subject, acct, p_payload) m;
      if p_operation = 'subscriptions.add' then$q$),
    ('public.run_agent_money(text,text,jsonb)'::regprocedure,
     $q$amount = coalesce((p_payload->>'amount')::numeric, amount), currency = coalesce(cur, currency),
          fx_rate = case when p_payload ? 'fx_rate' or cur = 'HKD' then fx else fx_rate end,$q$,
     $q$amount = coalesce((p_payload->>'amount')::numeric, amount), currency = cur, fx_rate = fx,$q$),
    ('public.agent_reconcile_account(public.agent_tokens,jsonb)'::regprocedure,
     $q$select e.fx_rate into rate from public.entries e where e.user_id = uid and e.currency = account.currency
    order by e.occurred_at desc, e.id limit 1;$q$,
     $q$rate := public.agent_fx_rate(uid, account.currency);$q$),
    ('public.post_due_subscriptions()'::regprocedure,
     $q$s.amount, s.currency, s.fx_rate, s.account_id,$q$,
     $q$s.amount, s.currency,
            case when s.currency <> 'HKD' and s.fx_rate = 1 then coalesce(public.agent_fx_rate(s.user_id, s.currency), 1) else s.fx_rate end,
            s.account_id,$q$)
  loop
    definition := pg_get_functiondef(target);
    n := (length(definition) - length(replace(definition, old_fragment, ''))) / length(old_fragment);
    if n <> 1 then
      raise exception 'fx fallback patch of % matched % times: %', target, n, old_fragment;
    end if;
    execute replace(definition, old_fragment, new_fragment);
  end loop;
end
$patch$;
