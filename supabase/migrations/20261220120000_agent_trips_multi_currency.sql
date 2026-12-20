-- Agent parity for trips, foreign-currency card spend and cross-currency transfers.
-- Fixes agent_account_balance (accounts.reconcile, balances) to use account_amount / to_amount,
-- adds trip / account_amount / to_amount to entries, adds trips.* operations and trip scoping to
-- entries.list and stats.get. Existing agent scopes are reused: no re-approval is needed.
-- Operation scopes: trips.list entries:read, trips.add|edit|archive entries:write, trips.stats stats:read.

-- Trips are nameable things: add them to the name resolver (agent_pick).
create or replace function public.agent_candidates(p_user uuid, p_what text, p_kind text, p_archived boolean)
returns table (id uuid, name text)
language sql stable set search_path = ''
as $$
  select a.id, a.name from public.accounts a where p_what = 'account' and a.user_id = p_user and (p_archived or not a.archived)
  union all
  select c.id, c.name from public.categories c where p_what = 'category' and c.user_id = p_user
    and (p_archived or not c.archived) and (p_kind is null or c.kind = p_kind)
  union all
  select f.id, f.name from public.friends f where p_what = 'friend' and f.user_id = p_user
  union all
  select s.id, s.title from public.subscriptions s where p_what = 'subscription' and s.user_id = p_user
  union all
  select t.id, t.name from public.trips t where p_what = 'trip' and t.user_id = p_user and (p_archived or not t.archived);
$$;

-- Account balance in the account's own currency. Mirrors utils/calculations.ts accountDeltas:
-- foreign spend uses account_amount, cross-currency transfers credit to_amount.
create or replace function public.agent_account_balance(p_user uuid, p_account uuid) returns numeric
language sql stable set search_path = '' as $$
  select coalesce(sum(
    case when e.account_id = p_account then
      case e.kind when 'transfer' then -e.amount
        when 'expense' then -coalesce(e.account_amount, e.amount)
        else coalesce(e.account_amount, e.amount) end
    else 0 end + case when e.to_account_id = p_account then coalesce(e.to_amount, e.amount) else 0 end), 0)
  from public.entries e
  where e.user_id = p_user and (e.account_id = p_account or e.to_account_id = p_account);
$$;
revoke execute on function public.agent_account_balance(uuid, uuid) from public, anon, authenticated, service_role;

-- One entry as the agent sees it, now with trip, account_amount and to_amount.
create or replace function public.agent_entry_json(e public.entries, p_notes boolean)
returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'id', e.id, 'kind', e.kind,
    'date', (e.occurred_at at time zone public.agent_tz())::date, 'occurred_at', e.occurred_at,
    'title', e.title, 'amount', e.amount, 'currency', e.currency, 'fx_rate', e.fx_rate,
    'account_amount', e.account_amount, 'to_amount', e.to_amount,
    'account', (select jsonb_build_object('id', a.id, 'name', a.name) from public.accounts a where a.id = e.account_id and a.user_id = e.user_id),
    'to_account', (select jsonb_build_object('id', a.id, 'name', a.name) from public.accounts a where a.id = e.to_account_id and a.user_id = e.user_id),
    'category', (select jsonb_build_object('id', c.id, 'name', c.name) from public.categories c where c.id = e.category_id and c.user_id = e.user_id),
    'friend', (select jsonb_build_object('id', f.id, 'name', f.name) from public.friends f where f.id = e.friend_id and f.user_id = e.user_id),
    'trip', (select jsonb_build_object('id', t.id, 'name', t.name, 'icon', t.icon) from public.trips t where t.id = e.trip_id and t.user_id = e.user_id),
    'shares', coalesce((select jsonb_agg(jsonb_build_object('friend_id', s.friend_id, 'friend', f.name, 'amount', s.amount) order by f.name)
      from public.entry_shares s join public.friends f on f.id = s.friend_id and f.user_id = s.user_id
      where s.entry_id = e.id and s.user_id = e.user_id), '[]'),
    'my_share', case when e.kind = 'expense' then e.amount - coalesce((select sum(s.amount) from public.entry_shares s
      where s.entry_id = e.id and s.user_id = e.user_id), 0) end
  ) || case when p_notes then jsonb_build_object('note', e.note) else '{}'::jsonb end;
$$;

-- Add or edit one entry. New: --trip / clear_trip (expenses), account_amount (foreign spend on an account), to_amount (cross-currency transfer).
create or replace function public.agent_save_entry(agent public.agent_tokens, p_edit boolean, p_payload jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := agent.user_id;
  notes boolean := 'entries:notes' = any(agent.scopes);
  dry boolean := coalesce((p_payload->>'dry_run')::boolean, false);
  old public.entries;
  fresh public.entries;
  eid uuid;
  k text;
  amt numeric;
  cur text;
  fx numeric := 1;
  occurred timestamptz := now();
  ttl text := '';
  nt text;
  acct uuid;
  to_acct uuid;
  cat uuid;
  fr uuid;
  shares jsonb;
  seen uuid[] := '{}';
  ref jsonb;
  fid uuid;
  share numeric;
  n integer;
  cat_created boolean := false;
  cat_name text;
  active_accounts uuid[];
  cname text;
  out jsonb;
  trip uuid;
  aa numeric;
  ta numeric;
  acct_cur text;
  to_cur text;
  fld text;
begin
  if p_edit then
    eid := (p_payload->>'id')::uuid;
    select * into old from public.entries where id = eid and user_id = uid for update;
    if not found then raise sqlstate 'PT404' using message = 'Entry not found.'; end if;
    k := old.kind; amt := old.amount; cur := old.currency; fx := old.fx_rate; occurred := old.occurred_at;
    ttl := old.title; nt := old.note; acct := old.account_id; to_acct := old.to_account_id;
    cat := old.category_id; fr := old.friend_id;
    trip := old.trip_id; aa := old.account_amount; ta := old.to_amount;
  else
    k := coalesce(p_payload->>'kind', 'expense');
    if k not in ('expense', 'income', 'transfer', 'settlement') then
      raise sqlstate 'PT400' using message = 'Kind must be expense, income, transfer or settlement.';
    end if;
  end if;

  if p_payload ? 'amount' then
    if p_payload->>'amount' !~ '^[0-9]{1,9}(\.[0-9]{1,2})?$' or (p_payload->>'amount')::numeric <= 0 then
      raise sqlstate 'PT400' using message = 'Use a positive amount with up to two decimals, e.g. 1200 or 12.50.';
    end if;
    amt := (p_payload->>'amount')::numeric;
  end if;
  if amt is null then raise sqlstate 'PT400' using message = 'An amount is required.'; end if;
  if p_payload ? 'title' then
    ttl := btrim(coalesce(p_payload->>'title', ''));
    if length(ttl) > 120 then raise sqlstate 'PT400' using message = 'Title is limited to 120 characters.'; end if;
  end if;
  if p_payload ? 'note' then
    nt := p_payload->>'note';
    if length(nt) > 500 then raise sqlstate 'PT400' using message = 'Note is limited to 500 characters.'; end if;
  end if;
  if p_payload ? 'date' then occurred := public.agent_when(p_payload->>'date'); end if;

  -- Trip (expenses only). clear_trip detaches it on edit.
  if p_payload ? 'trip' and coalesce((p_payload->>'clear_trip')::boolean, false) then
    raise sqlstate 'PT400' using message = 'Use --trip or --clear-trip, not both.';
  end if;
  if p_payload ? 'trip' then
    if k <> 'expense' then raise sqlstate 'PT400' using message = 'Only expenses can be tagged with a trip.'; end if;
    trip := public.agent_pick(uid, 'trip', p_payload->>'trip');
  elsif coalesce((p_payload->>'clear_trip')::boolean, false) then
    trip := null;
  end if;
  foreach fld in array array['account_amount', 'to_amount'] loop
    if p_payload ? fld and (coalesce(p_payload->>fld, '') !~ '^[0-9]{1,9}(\.[0-9]{1,2})?$' or (p_payload->>fld)::numeric <= 0) then
      raise sqlstate 'PT400' using message = format('%s must be a positive number with up to two decimals.', replace(fld, '_', '-'));
    end if;
  end loop;

  -- Friend: required for settlements; optional on expenses (paid by friend, deducts from their loan).
  if p_payload ? 'friend' then
    if k not in ('settlement', 'expense') then
      raise sqlstate 'PT400' using message = '--friend is only for settlements and friend-paid expenses.';
    end if;
    if k = 'expense' and lower(btrim(p_payload->>'friend')) = 'none' then
      fr := null;
    else
      fr := public.agent_pick(uid, 'friend', p_payload->>'friend');
    end if;
  end if;
  if k = 'settlement' and fr is null then
    raise sqlstate 'PT400' using message = 'A settlement needs --friend.';
  end if;

  -- Accounts. `none` means no account (friend-paid expense, receivable-only expense, or offset settlement).
  if p_payload ? 'account' then
    acct := case when lower(btrim(p_payload->>'account')) = 'none' then null
      else public.agent_pick(uid, 'account', p_payload->>'account') end;
    if k = 'expense' and acct is not null then
      if p_payload ? 'friend' and fr is not null then
        raise sqlstate 'PT400' using message = 'An expense cannot have both --account and --friend.';
      end if;
      fr := null;
    end if;
  elsif k = 'expense' and fr is not null then
    acct := null;
  elsif not p_edit and k <> 'transfer' then
    select array_agg(a.id) into active_accounts from public.accounts a where a.user_id = uid and not a.archived;
    if cardinality(active_accounts) = 1 then
      acct := active_accounts[1];
    elsif cardinality(active_accounts) > 1 then
      raise sqlstate 'PT400' using message = 'Say which account with --account. Available: ' ||
        (select string_agg(a.name, ', ' order by a.sort, a.name) from public.accounts a where a.user_id = uid and not a.archived)
        || '. Use --account none for no account.';
    end if;
  end if;
  if p_payload ? 'to_account' then
    to_acct := case when lower(btrim(p_payload->>'to_account')) = 'none' then null
      else public.agent_pick(uid, 'account', p_payload->>'to_account') end;
  end if;
  if k = 'transfer' and (acct is null or to_acct is null or acct = to_acct) then
    raise sqlstate 'PT400' using message = 'A transfer needs two different accounts: --account FROM --to-account TO.';
  end if;
  if k = 'income' and acct is null then
    raise sqlstate 'PT400' using message = 'Income needs an account (--account).';
  end if;
  if k not in ('transfer') and p_payload ? 'to_account' and to_acct is not null then
    raise sqlstate 'PT400' using message = '--to-account is only for transfers.';
  end if;
  select a.currency into acct_cur from public.accounts a where a.id = acct and a.user_id = uid;
  select a.currency into to_cur from public.accounts a where a.id = to_acct and a.user_id = uid;

  -- Currency: defaults to the account's; anything but HKD needs a rate to HKD.
  if p_payload ? 'currency' then
    cur := upper(btrim(p_payload->>'currency'));
    if cur !~ '^[A-Z]{3}$' then raise sqlstate 'PT400' using message = 'Currency must be a 3-letter code like HKD.'; end if;
  elsif cur is null then
    select a.currency into cur from public.accounts a where a.id = acct and a.user_id = uid;
    cur := coalesce(cur, 'HKD');
  end if;
  if p_payload ? 'fx_rate' then
    if p_payload->>'fx_rate' !~ '^[0-9]{1,6}(\.[0-9]{1,6})?$' or (p_payload->>'fx_rate')::numeric <= 0 then
      raise sqlstate 'PT400' using message = 'fx-rate must be a positive number (rate to HKD).';
    end if;
    fx := (p_payload->>'fx_rate')::numeric;
  elsif cur = 'HKD' then
    fx := 1;
  elsif k <> 'transfer' and p_payload ? 'account_amount' and acct_cur = 'HKD' then
    -- Same convention as the app (screens/AddEntry.tsx): billed HKD / amount, 6 decimals.
    fx := round((p_payload->>'account_amount')::numeric / amt, 6);
  elsif k = 'transfer' and p_payload ? 'to_amount' and to_cur = 'HKD' then
    fx := round((p_payload->>'to_amount')::numeric / amt, 6);
  elsif not p_edit or p_payload ? 'currency' then
    raise sqlstate 'PT400' using message = format('%s is not HKD: add --fx-rate (HKD per 1 %s).', cur, cur);
  end if;
  if fx <= 0 then raise sqlstate 'PT400' using message = 'fx-rate must be a positive number (rate to HKD).'; end if;

  -- account_amount: what the account is charged when the entry currency differs from the account's.
  -- A stale value is dropped when the amount, currency, account or rate changes.
  if p_payload ? 'account_amount' then
    aa := (p_payload->>'account_amount')::numeric;
  elsif p_edit and p_payload ?| array['amount', 'currency', 'account', 'fx_rate'] then
    aa := null;
  end if;
  if k = 'transfer' or acct is null or cur = acct_cur then
    if p_payload ? 'account_amount' then
      raise sqlstate 'PT400' using message = '--account-amount is only for entries on an account in a different currency than that account.';
    end if;
    aa := null;
  elsif aa is null then
    if acct_cur <> 'HKD' then
      raise sqlstate 'PT400' using message = format('%s differs from the account currency %s: add --account-amount (the %s amount charged).', cur, acct_cur, acct_cur);
    end if;
    aa := round(amt * fx, 2);
  end if;

  -- to_amount: the amount received when a transfer crosses currencies.
  if p_payload ? 'to_amount' then
    ta := (p_payload->>'to_amount')::numeric;
  elsif p_edit and p_payload ?| array['amount', 'currency', 'account', 'to_account'] then
    ta := null;
  end if;
  if k <> 'transfer' or acct_cur = to_cur then
    if p_payload ? 'to_amount' then
      raise sqlstate 'PT400' using message = '--to-amount is only for transfers between accounts in different currencies.';
    end if;
    ta := null;
  elsif ta is null then
    raise sqlstate 'PT400' using message = format('Moving %s to %s needs --to-amount (the %s amount received).', acct_cur, to_cur, to_cur);
  end if;

  -- Category (expense/income only). `none` clears it. --create-category makes a missing one.
  if k in ('transfer', 'settlement') then
    if p_payload ? 'category' and lower(btrim(p_payload->>'category')) <> 'none' then
      raise sqlstate 'PT400' using message = 'Transfers and settlements have no category.';
    end if;
    cat := null;
  elsif p_payload ? 'category' then
    if lower(btrim(p_payload->>'category')) = 'none' then
      cat := null;
    else
      cat := public.agent_pick(uid, 'category', p_payload->>'category', k, false,
        coalesce((p_payload->>'create_category')::boolean, false));
      if cat is null then
        -- Created below, inside the block a dry run rolls back.
        if not ('categories:write' = any(agent.scopes)) then
          raise sqlstate 'PT403' using message = 'Creating a category needs the categories:write permission.';
        end if;
        cat_name := btrim(p_payload->>'category');
        if length(cat_name) not between 1 and 60 then
          raise sqlstate 'PT400' using message = 'Category name must be 1 to 60 characters.';
        end if;
      end if;
    end if;
  end if;

  -- Splits: exact amounts (--split) or equal among me + friends (--split-equal). I keep the remainder.
  if p_payload ? 'splits' or p_payload ? 'split_equal' or coalesce((p_payload->>'no_split')::boolean, false) then
    if k <> 'expense' then raise sqlstate 'PT400' using message = 'Only expenses can be split.'; end if;
    if fr is not null and (p_payload ? 'splits' or p_payload ? 'split_equal') then
      raise sqlstate 'PT400' using message = 'Expenses paid by a friend cannot be split.';
    end if;
    if (p_payload ? 'splits')::int + (p_payload ? 'split_equal')::int + coalesce((p_payload->>'no_split')::boolean, false)::int > 1 then
      raise sqlstate 'PT400' using message = 'Use only one of --split, --split-equal, --no-split.';
    end if;
    shares := '[]';
    if p_payload ? 'splits' then
      if jsonb_typeof(p_payload->'splits') <> 'array' or jsonb_array_length(p_payload->'splits') > 20 then
        raise sqlstate 'PT400' using message = 'splits must be a list of up to 20 friend:amount pairs.';
      end if;
      for ref in select * from jsonb_array_elements(p_payload->'splits') loop
        if jsonb_typeof(ref) <> 'object' or ref->>'amount' !~ '^[0-9]{1,9}(\.[0-9]{1,2})?$' or (ref->>'amount')::numeric <= 0 then
          raise sqlstate 'PT400' using message = 'Each split needs a friend and a positive amount, e.g. --split Alex:500.';
        end if;
        fid := public.agent_pick(uid, 'friend', ref->>'friend');
        if fid = any(seen) then raise sqlstate 'PT400' using message = 'A friend appears twice in the split.'; end if;
        seen := seen || fid;
        shares := shares || jsonb_build_object('friend_id', fid, 'amount', (ref->>'amount')::numeric);
      end loop;
    elsif p_payload ? 'split_equal' then
      if jsonb_typeof(p_payload->'split_equal') <> 'array' or jsonb_array_length(p_payload->'split_equal') not between 1 and 20 then
        raise sqlstate 'PT400' using message = 'split-equal needs 1 to 20 friends, e.g. --split-equal Alex,Ben.';
      end if;
      n := jsonb_array_length(p_payload->'split_equal') + 1;
      share := round(amt / n, 2);
      if share <= 0 then raise sqlstate 'PT400' using message = 'Amount is too small to split.'; end if;
      for ref in select * from jsonb_array_elements(p_payload->'split_equal') loop
        fid := public.agent_pick(uid, 'friend', ref #>> '{}');
        if fid = any(seen) then raise sqlstate 'PT400' using message = 'A friend appears twice in the split.'; end if;
        seen := seen || fid;
        shares := shares || jsonb_build_object('friend_id', fid, 'amount', share);
      end loop;
    end if;
    if (select coalesce(sum((s->>'amount')::numeric), 0) from jsonb_array_elements(shares) s) > amt then
      raise sqlstate 'PT400' using message = 'Friend shares add up to more than the amount.';
    end if;
  elsif k = 'expense' and fr is not null then
    shares := '[]';
  end if;

  if ttl = '' then
    ttl := case when k = 'settlement' then 'Settlement'
      else coalesce((select c.name from public.categories c where c.id = cat and c.user_id = uid), cat_name, '') end;
  end if;

  begin
    if cat is null and cat_name is not null then
      insert into public.categories (user_id, name, kind, sort)
      values (uid, cat_name, k, coalesce((select max(c.sort) + 1 from public.categories c where c.user_id = uid), 0))
      returning id into cat;
      cat_created := true;
    end if;
    if p_edit then
      update public.entries set amount = amt, currency = cur, fx_rate = fx, occurred_at = occurred, title = ttl, note = nt,
        account_id = acct, to_account_id = to_acct, category_id = cat, friend_id = fr,
        trip_id = trip, account_amount = aa, to_amount = ta
      where id = eid and user_id = uid;
    else
      insert into public.entries (user_id, kind, occurred_at, title, note, amount, currency, fx_rate,
        account_id, to_account_id, category_id, friend_id, trip_id, account_amount, to_amount)
      values (uid, k, occurred, ttl, nt, amt, cur, fx, acct, to_acct, cat, fr, trip, aa, ta)
      returning id into eid;
    end if;
    if shares is not null then
      delete from public.entry_shares where entry_id = eid and user_id = uid;
      insert into public.entry_shares (entry_id, friend_id, user_id, amount)
      select eid, (s->>'friend_id')::uuid, uid, (s->>'amount')::numeric from jsonb_array_elements(shares) s;
    end if;
    set constraints all immediate;
    select * into fresh from public.entries where id = eid and user_id = uid;
    out := jsonb_build_object('id', eid, 'entry', public.agent_entry_json(fresh, notes));
    if cat_created then out := out || jsonb_build_object('category_created', cat_name); end if;
    if dry then raise sqlstate 'PT0DR'; end if;
  exception
    when sqlstate 'PT0DR' then
      out := out || jsonb_build_object('dry_run', true);
    when check_violation then
      get stacked diagnostics cname = constraint_name;
      raise sqlstate 'PT400' using message = case cname
        when 'entries_transfer_shape' then 'A transfer needs two different accounts and no category or friend.'
        when 'entries_income_shape' then 'Income needs an account and no friend or to-account.'
        when 'entries_expense_shape' then 'An expense takes either an account or a friend, not both, and no to-account.'
        when 'entries_settlement_shape' then 'A settlement needs a friend and takes no to-account or category.'
        when 'entries_currency_match' then 'A transfer must be in its source account''s currency (cross-currency transfers need --to-amount); other entries in a different currency than their account need --account-amount.'
        when 'entries_trip_expense_only' then 'Only expenses can be tagged with a trip.'
        else 'Friend shares exceed the entry amount, or the entry is invalid.' end;
    when unique_violation then
      raise sqlstate 'PT409' using message = 'That name already exists (it may be archived).';
  end;
  return out;
end;
$$;
revoke execute on function public.agent_save_entry(public.agent_tokens, boolean, jsonb) from public, anon, authenticated, service_role;

-- 20261220000000 redefined clear_user_data without the agent undo snapshots and the ledger lock
-- (see 20261122000000). Restore both and keep deleting trips.
create or replace function public.clear_user_data(p_user uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare removed integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('agent-ledger:' || p_user::text, 0));
  delete from public.agent_deleted_entries where user_id = p_user;
  delete from public.entries where user_id = p_user;
  get diagnostics removed = row_count;
  delete from public.subscriptions where user_id = p_user;
  delete from public.trips where user_id = p_user;
  delete from public.friends where user_id = p_user;
  delete from public.transactions where user_id = p_user; -- frozen legacy snapshot goes too
  return removed;
end;
$$;
revoke execute on function public.clear_user_data(uuid) from public, anon, authenticated, service_role;

-- Spend scope for entries.list / stats.get, same meaning as utils/trips.ts filterByScope.
-- `trip` (or `scope`) names one trip; `scope` also takes normal | all | trips. Result: 'all' | 'normal' | 'trips' | trip id.
create function public.agent_scope(p_user uuid, p_payload jsonb) returns text
language plpgsql stable set search_path = '' as $$
declare
  ref text := btrim(coalesce(p_payload->>'trip', p_payload->>'scope'));
begin
  if p_payload ? 'trip' and p_payload ? 'scope' then
    raise sqlstate 'PT400' using message = 'Use --trip or --scope, not both.';
  end if;
  if ref is null then return 'all'; end if;
  if not (p_payload ? 'trip') and lower(ref) in ('all', 'normal', 'trips') then return lower(ref); end if;
  return public.agent_pick(p_user, 'trip', ref, null, true)::text;
end;
$$;

create function public.agent_in_scope(p_trip uuid, p_scope text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(case p_scope when 'all' then true when 'normal' then p_trip is null
    when 'trips' then p_trip is not null else p_trip = p_scope::uuid end, false);
$$;

create function public.agent_trip_json(t public.trips) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', t.id, 'name', t.name, 'icon', t.icon, 'start_date', t.start_date, 'end_date', t.end_date,
    'default_currency', t.default_currency, 'budget_hkd', t.budget_hkd, 'archived', t.archived);
$$;

-- Same numbers as utils/trips.ts computeTripStats (my share only, HKD = my share x fx_rate per entry).
-- "Today" and entry days use the given time zone.
create function public.agent_trip_stats(p_user uuid, p_trip public.trips, p_tz text) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  today date := (now() at time zone p_tz)::date;
  cnt integer;
  v_total numeric; v_pre numeric; v_in numeric;
  total_cur jsonb; in_cur jsonb;
  in_days integer;
  total_days integer;
  elapsed integer;
  days_left integer;
  denom integer;
  native_default numeric;
begin
  select count(*) into cnt from public.entries e where e.user_id = p_user and e.trip_id = p_trip.id;
  with r as (
    select x.currency as cur, x.native, round(x.native * x.fx_rate, 2) as hkd, x.day,
      (p_trip.start_date is not null and x.day < p_trip.start_date) as is_pre
    from (select e.currency, e.fx_rate, (e.occurred_at at time zone p_tz)::date as day,
        round(e.amount - coalesce((select sum(s.amount) from public.entry_shares s
          where s.entry_id = e.id and s.user_id = p_user), 0), 2) as native
      from public.entries e where e.user_id = p_user and e.trip_id = p_trip.id and e.kind = 'expense') x),
  v as (select * from r where hkd > 0)
  select coalesce(sum(hkd), 0), coalesce(sum(hkd) filter (where is_pre), 0), coalesce(sum(hkd) filter (where not is_pre), 0),
    count(distinct day) filter (where not is_pre),
    coalesce((select jsonb_object_agg(a.cur, a.s) from (select cur, sum(native) s from v group by cur) a), '{}'),
    coalesce((select jsonb_object_agg(a.cur, a.s) from (select cur, sum(native) s from v where not is_pre group by cur) a), '{}')
  into v_total, v_pre, v_in, in_days, total_cur, in_cur from v;

  total_days := case when p_trip.start_date is not null and p_trip.end_date is not null and p_trip.end_date >= p_trip.start_date
    then p_trip.end_date - p_trip.start_date + 1 end;
  if p_trip.start_date is null then
    elapsed := in_days;
  elsif today < p_trip.start_date then
    elapsed := 0; days_left := total_days;
  elsif p_trip.end_date is not null and today > p_trip.end_date then
    elapsed := coalesce(total_days, in_days); days_left := 0;
  else
    elapsed := today - p_trip.start_date + 1;
    days_left := case when p_trip.end_date is not null then greatest(0, p_trip.end_date - today) end;
  end if;
  denom := case when elapsed > 0 then elapsed else in_days end;
  native_default := coalesce((in_cur->>p_trip.default_currency)::numeric, 0);

  return jsonb_build_object(
    'count', cnt, 'total_hkd', v_total, 'pre_trip_hkd', v_pre, 'in_trip_hkd', v_in,
    'total_by_currency', total_cur, 'in_trip_by_currency', in_cur,
    'daily_avg_hkd', case when denom > 0 and v_in > 0 then round(v_in / denom, 2) end,
    'daily_avg_default_currency', case when denom > 0 and native_default > 0 then round(native_default / denom, 2) end,
    'elapsed_days', elapsed, 'total_days', total_days, 'days_left', days_left,
    'budget_hkd', p_trip.budget_hkd,
    'budget_pct', case when p_trip.budget_hkd > 0 then round(v_total * 100 / p_trip.budget_hkd) end,
    'budget_left_hkd', case when p_trip.budget_hkd > 0 then round(p_trip.budget_hkd - v_total, 2) end);
end;
$$;

create function public.agent_trips_read(p_agent public.agent_tokens, p_operation text, p_payload jsonb, p_tz text)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  uid uuid := p_agent.user_id;
  t public.trips;
begin
  if p_operation = 'trips.list' then
    return jsonb_build_object('items', coalesce((select jsonb_agg(public.agent_trip_json(r)
        order by r.archived, r.start_date desc nulls last, r.name)
      from public.trips r where r.user_id = uid and (not r.archived or coalesce((p_payload->>'all')::boolean, false))), '[]'));
  end if;
  select * into t from public.trips r
  where r.id = public.agent_pick(uid, 'trip', p_payload->>'id', null, true) and r.user_id = uid;
  return jsonb_build_object('trip', public.agent_trip_json(t)) || public.agent_trip_stats(uid, t, p_tz);
end;
$$;

create function public.agent_trips_write(p_agent public.agent_tokens, p_operation text, p_payload jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  uid uuid := p_agent.user_id;
  tid uuid;
  nm text := btrim(p_payload->>'name');
  ic text := btrim(p_payload->>'icon');
  sd date;
  ed date;
  bud numeric;
  cc text := upper(btrim(p_payload->>'default_currency'));
  f text;
begin
  if p_operation = 'trips.archive' then
    tid := public.agent_pick(uid, 'trip', p_payload->>'id', null, true);
    update public.trips set archived = coalesce((p_payload->>'archived')::boolean, true) where id = tid and user_id = uid;
    return jsonb_build_object('status', 'updated', 'id', tid);
  end if;

  if p_operation = 'trips.edit' then
    tid := public.agent_pick(uid, 'trip', p_payload->>'id', null, true);
    if p_payload - array['id', 'request_id'] = '{}' then
      raise sqlstate 'PT400' using message = 'Provide at least one field to change.';
    end if;
  elsif nm is null then
    raise sqlstate 'PT400' using message = 'Name is required.';
  end if;
  if p_payload ? 'name' and length(nm) not between 1 and 60 then
    raise sqlstate 'PT400' using message = 'Trip name must be 1 to 60 characters.';
  end if;
  if p_payload ? 'icon' and length(ic) > 16 then
    raise sqlstate 'PT400' using message = 'Icon is limited to 16 characters.';
  end if;
  if p_payload ? 'default_currency' and cc !~ '^[A-Z]{3}$' then
    raise sqlstate 'PT400' using message = 'Currency must be a 3-letter code like GBP.';
  end if;
  foreach f in array array['start_date', 'end_date'] loop
    if p_payload ? f and coalesce(p_payload->>f, '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise sqlstate 'PT400' using message = format('Use %s as YYYY-MM-DD.', replace(f, '_', '-'));
    end if;
  end loop;
  if p_payload ? 'budget_hkd' then
    if coalesce(p_payload->>'budget_hkd', '') !~ '^[0-9]{1,10}(\.[0-9]{1,2})?$' or (p_payload->>'budget_hkd')::numeric <= 0 then
      raise sqlstate 'PT400' using message = 'Budget must be a positive HKD amount with up to two decimals.';
    end if;
    bud := (p_payload->>'budget_hkd')::numeric;
  end if;
  foreach f in array array['budget', 'start_date', 'end_date'] loop
    if coalesce((p_payload->>('clear_' || f))::boolean, false) and p_payload ? (case f when 'budget' then 'budget_hkd' else f end) then
      raise sqlstate 'PT400' using message = format('Use --%s or --clear-%s, not both.', replace(f, '_', '-'), replace(f, '_', '-'));
    end if;
  end loop;
  sd := (p_payload->>'start_date')::date;
  ed := (p_payload->>'end_date')::date;
  if exists (select 1 from public.trips t where t.user_id = uid and lower(t.name) = lower(nm) and t.id is distinct from tid) then
    raise sqlstate 'PT409' using message = 'A trip with that name already exists (it may be archived).';
  end if;

  if p_operation = 'trips.add' then
    insert into public.trips (user_id, name, icon, start_date, end_date, default_currency, budget_hkd)
    values (uid, nm, ic, sd, ed, coalesce(cc, 'GBP'), bud)
    returning id into tid;
    return jsonb_build_object('status', 'created', 'id', tid);
  end if;
  update public.trips set name = coalesce(nm, name), icon = coalesce(ic, icon), default_currency = coalesce(cc, default_currency),
    start_date = case when coalesce((p_payload->>'clear_start_date')::boolean, false) then null else coalesce(sd, start_date) end,
    end_date = case when coalesce((p_payload->>'clear_end_date')::boolean, false) then null else coalesce(ed, end_date) end,
    budget_hkd = case when coalesce((p_payload->>'clear_budget')::boolean, false) then null else coalesce(bud, budget_hkd) end
  where id = tid and user_id = uid;
  return jsonb_build_object('status', 'updated', 'id', tid);
exception when check_violation then
  raise sqlstate 'PT400' using message = 'The end date must not be before the start date.';
end;
$$;

revoke execute on function public.agent_scope(uuid, jsonb), public.agent_in_scope(uuid, text),
  public.agent_trip_json(public.trips), public.agent_trip_stats(uuid, public.trips, text),
  public.agent_trips_read(public.agent_tokens, text, jsonb, text), public.agent_trips_write(public.agent_tokens, text, jsonb)
  from public, anon, authenticated, service_role;

-- Extend the dispatcher in place (same technique as 20261122000000), keeping its scope checks,
-- write deduplication and activity log. Each fragment must match exactly once.
do $patch$
declare
  definition text := pg_get_functiondef('public.run_agent_money(text,text,jsonb)'::regprocedure);
  old_fragments text[] := array[
    E'  search_text text;\nbegin',
    $q$when 'data.export' then 'data:export' when 'data.clear' then 'data:clear'$q$,
    $q$when 'stats.get' then array['month', 'from', 'to', 'tz']$q$,
    $q$'search', 'limit', 'offset', 'tz']$q$,
    $q$'split_equal', 'create_category', 'dry_run']$q$,
    $q$'split_equal', 'no_split', 'create_category', 'dry_run']$q$,
    $q$is_read := p_operation ~ '\.(list|get)$';$q$,
    E'      when ''balances.get'' then\n        --',
    E'        subject := case when p_payload ? ''friend'' then public.agent_pick(uid, ''friend'', p_payload->>''friend'') end;\n',
    E'            and (cat is null or e.category_id = cat)\n',
    E'        t_to := (d_to + 1)::timestamp at time zone tz;\n',
    $q$where e.user_id = uid and e.kind in ('expense', 'income') and e.occurred_at >= t_from and e.occurred_at < t_to),$q$,
    E'    when ''accounts.add'' then\n      if name_text'
  ];
  new_fragments text[] := array[
    E'  search_text text;\n  scope_key text := ''all'';\nbegin',
    $q$when 'trips.list' then 'entries:read' when 'trips.add' then 'entries:write'
    when 'trips.edit' then 'entries:write' when 'trips.archive' then 'entries:write' when 'trips.stats' then 'stats:read'
    when 'data.export' then 'data:export' when 'data.clear' then 'data:clear'$q$,
    $q$when 'stats.get' then array['month', 'from', 'to', 'tz', 'trip', 'scope']
    when 'trips.list' then array['all']
    when 'trips.add' then array['name', 'icon', 'start_date', 'end_date', 'default_currency', 'budget_hkd']
    when 'trips.edit' then array['id', 'name', 'icon', 'start_date', 'end_date', 'default_currency', 'budget_hkd',
      'clear_budget', 'clear_start_date', 'clear_end_date']
    when 'trips.archive' then array['id', 'archived']
    when 'trips.stats' then array['id', 'tz']$q$,
    $q$'search', 'limit', 'offset', 'tz', 'trip', 'scope']$q$,
    $q$'split_equal', 'create_category', 'dry_run', 'trip', 'account_amount', 'to_amount']$q$,
    $q$'split_equal', 'no_split', 'create_category', 'dry_run', 'trip', 'clear_trip', 'account_amount', 'to_amount']$q$,
    $q$is_read := p_operation ~ '\.(list|get|stats)$';$q$,
    E'      when ''trips.list'', ''trips.stats'' then\n        result := public.agent_trips_read(agent, p_operation, p_payload, tz);\n      when ''balances.get'' then\n        --',
    E'        subject := case when p_payload ? ''friend'' then public.agent_pick(uid, ''friend'', p_payload->>''friend'') end;\n        scope_key := public.agent_scope(uid, p_payload);\n',
    E'            and (cat is null or e.category_id = cat)\n            and public.agent_in_scope(e.trip_id, scope_key)\n',
    E'        t_to := (d_to + 1)::timestamp at time zone tz;\n        scope_key := public.agent_scope(uid, p_payload);\n',
    $q$where e.user_id = uid and e.kind in ('expense', 'income') and e.occurred_at >= t_from and e.occurred_at < t_to
            and public.agent_in_scope(e.trip_id, scope_key)),$q$,
    E'    when ''trips.add'', ''trips.edit'', ''trips.archive'' then\n      result := public.agent_trips_write(agent, p_operation, p_payload);\n      subject := (result->>''id'')::uuid;\n    when ''accounts.add'' then\n      if name_text'
  ];
  n integer;
begin
  for i in 1..cardinality(old_fragments) loop
    n := (length(definition) - length(replace(definition, old_fragments[i], ''))) / length(old_fragments[i]);
    if n <> 1 then
      raise exception 'run_agent_money trips patch % matched % times', i, n;
    end if;
    definition := replace(definition, old_fragments[i], new_fragments[i]);
  end loop;
  execute definition;
end
$patch$;
