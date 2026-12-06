-- Pay by friend: allow an expense to be paid by a friend (deducting from their loan)
-- instead of one of the user's accounts. Uses existing entries.friend_id with account_id IS NULL.

alter table public.entries drop constraint entries_expense_shape;
alter table public.entries add constraint entries_expense_shape check (
  kind <> 'expense' or (to_account_id is null and not (account_id is not null and friend_id is not null))
);

create or replace function public.check_entry_shares() returns trigger
language plpgsql set search_path = '' as $$
declare
  eid uuid := coalesce(to_jsonb(new)->>'entry_id', to_jsonb(new)->>'id')::uuid;
  e public.entries;
  total numeric;
begin
  select * into e from public.entries where id = eid;
  if not found then return null; end if;
  select coalesce(sum(amount), 0) into total from public.entry_shares where entry_id = eid;
  if total > 0 and e.kind <> 'expense' then
    raise exception 'Only expenses can have friend shares' using errcode = 'check_violation';
  end if;
  if total > 0 and e.friend_id is not null then
    raise exception 'Expenses paid by a friend cannot have friend shares' using errcode = 'check_violation';
  end if;
  if total > e.amount then
    raise exception 'Friend shares (%) exceed the entry amount (%)', total, e.amount using errcode = 'check_violation';
  end if;
  return null;
end;
$$;

drop trigger if exists entries_shares_check on public.entries;
create constraint trigger entries_shares_check after update of amount, kind, friend_id on public.entries
  deferrable initially deferred for each row execute function public.check_entry_shares();

-- Friend balance in HKD: shares they owe me minus settlements and expenses they paid for me.
create or replace function public.agent_friend_balance(p_user uuid, p_friend uuid) returns numeric
language sql stable set search_path = '' as $$
  select coalesce((select sum(round(s.amount * e.fx_rate, 2)) from public.entry_shares s
      join public.entries e on e.id = s.entry_id and e.user_id = s.user_id
      where s.friend_id = p_friend and s.user_id = p_user), 0)
    - coalesce((select sum(round(e.amount * e.fx_rate, 2)) from public.entries e
      where e.user_id = p_user and e.friend_id = p_friend and e.kind in ('settlement', 'expense')), 0);
$$;
revoke execute on function public.agent_friend_balance(uuid, uuid) from public, anon, authenticated, service_role;

-- Allow --friend on expenses (paid by friend, deducting from their loan; no account, no splits).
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
begin
  if p_edit then
    eid := (p_payload->>'id')::uuid;
    select * into old from public.entries where id = eid and user_id = uid for update;
    if not found then raise sqlstate 'PT404' using message = 'Entry not found.'; end if;
    k := old.kind; amt := old.amount; cur := old.currency; fx := old.fx_rate; occurred := old.occurred_at;
    ttl := old.title; nt := old.note; acct := old.account_id; to_acct := old.to_account_id;
    cat := old.category_id; fr := old.friend_id;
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
  elsif not p_edit or p_payload ? 'currency' then
    raise sqlstate 'PT400' using message = format('%s is not HKD: add --fx-rate (HKD per 1 %s).', cur, cur);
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
        account_id = acct, to_account_id = to_acct, category_id = cat, friend_id = fr
      where id = eid and user_id = uid;
    else
      insert into public.entries (user_id, kind, occurred_at, title, note, amount, currency, fx_rate,
        account_id, to_account_id, category_id, friend_id)
      values (uid, k, occurred, ttl, nt, amt, cur, fx, acct, to_acct, cat, fr)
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
        when 'entries_currency_match' then 'The entry currency must equal its account''s currency, and transfers need two accounts in the same currency.'
        else 'Friend shares exceed the entry amount, or the entry is invalid.' end;
    when unique_violation then
      raise sqlstate 'PT409' using message = 'That name already exists (it may be archived).';
  end;
  return out;
end;
$$;
revoke execute on function public.agent_save_entry(public.agent_tokens, boolean, jsonb) from public, anon, authenticated, service_role;
