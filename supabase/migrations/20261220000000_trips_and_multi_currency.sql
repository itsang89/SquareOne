-- Trips + foreign-currency spend on HKD accounts + cross-currency transfers.
-- Additive migration; existing same-currency entries, transfers, and balances stay unchanged.

create table public.trips (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 60),
  icon text,
  start_date date,
  end_date date,
  default_currency text not null default 'GBP' check (default_currency ~ '^[A-Z]{3}$'),
  budget_hkd numeric(12,2) check (budget_hkd is null or budget_hkd > 0),
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  unique (id, user_id),
  unique (user_id, name),
  constraint trips_date_order check (start_date is null or end_date is null or end_date >= start_date)
);

create index trips_user_idx on public.trips (user_id);

alter table public.trips enable row level security;
create policy own_trips on public.trips for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
revoke all on public.trips from public, anon;
grant select, insert, update, delete on public.trips to authenticated, service_role;

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
      and schemaname = 'public' and tablename = 'trips') then
    alter publication supabase_realtime add table public.trips;
  end if;
end $$;

-- Entries: optional trip tag, account_amount (foreign spend on e.g. HKD card), to_amount (cross-currency transfer).
alter table public.entries
  add column if not exists trip_id uuid,
  add column if not exists account_amount numeric(12,2),
  add column if not exists to_amount numeric(12,2);

alter table public.entries
  add constraint entries_trip_fk
    foreign key (trip_id, user_id) references public.trips (id, user_id) on delete set null (trip_id),
  add constraint entries_trip_expense_only check (trip_id is null or kind = 'expense'),
  add constraint entries_account_amount_pos check (account_amount is null or account_amount > 0),
  add constraint entries_to_amount_pos check (to_amount is null or to_amount > 0),
  add constraint entries_to_amount_transfer_only check (to_amount is null or kind = 'transfer');

create index if not exists entries_trip_idx on public.entries (trip_id) where trip_id is not null;

-- Relax currency rule cleanly:
-- 1. Transfers: currency must equal from-account's currency. If to-account has a different currency, to_amount is required.
-- 2. Non-transfers with an account: currency may differ from account's currency when account_amount is set.
create or replace function public.entries_check_currency() returns trigger
language plpgsql set search_path = '' as $$
declare
  from_cur text;
  to_cur text;
begin
  if new.account_id is not null then
    select a.currency into from_cur from public.accounts a where a.id = new.account_id and a.user_id = new.user_id;
  end if;
  if new.to_account_id is not null then
    select a.currency into to_cur from public.accounts a where a.id = new.to_account_id and a.user_id = new.user_id;
  end if;

  if new.kind = 'transfer' then
    if from_cur is not null and from_cur <> new.currency then
      raise exception 'Transfer currency (%) must equal the source account currency (%).', new.currency, from_cur
        using errcode = 'check_violation', constraint = 'entries_currency_match';
    end if;
    if from_cur is not null and to_cur is not null and from_cur <> to_cur and new.to_amount is null then
      raise exception 'Cross-currency transfers require the received amount (to_amount).'
        using errcode = 'check_violation', constraint = 'entries_currency_match';
    end if;
  else
    if from_cur is not null and from_cur <> new.currency and new.account_amount is null then
      raise exception 'Entry currency (%) differs from account currency (%): provide account_amount.', new.currency, from_cur
        using errcode = 'check_violation', constraint = 'entries_currency_match';
    end if;
  end if;
  return new;
end;
$$;

-- Update atomic save_entry RPC to persist trip_id, account_amount, and to_amount.
create or replace function public.save_entry(p_entry jsonb, p_shares jsonb default '[]')
returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  uid uuid := auth.uid();
  eid uuid := coalesce((p_entry->>'id')::uuid, gen_random_uuid());
begin
  if uid is null then
    raise sqlstate 'PT401' using message = 'Sign in to save entries.';
  end if;
  insert into public.entries (id, user_id, kind, occurred_at, title, note, amount, currency, fx_rate,
      account_id, to_account_id, category_id, friend_id, subscription_id, request_id,
      trip_id, account_amount, to_amount)
  values (eid, uid, p_entry->>'kind', coalesce((p_entry->>'occurred_at')::timestamptz, now()),
      coalesce(p_entry->>'title', ''), p_entry->>'note', (p_entry->>'amount')::numeric,
      coalesce(p_entry->>'currency', 'HKD'), coalesce((p_entry->>'fx_rate')::numeric, 1),
      (p_entry->>'account_id')::uuid, (p_entry->>'to_account_id')::uuid, (p_entry->>'category_id')::uuid,
      (p_entry->>'friend_id')::uuid, (p_entry->>'subscription_id')::uuid, (p_entry->>'request_id')::uuid,
      (p_entry->>'trip_id')::uuid, (p_entry->>'account_amount')::numeric, (p_entry->>'to_amount')::numeric)
  on conflict (id) do update set kind = excluded.kind, occurred_at = excluded.occurred_at,
      title = excluded.title, note = excluded.note, amount = excluded.amount, currency = excluded.currency,
      fx_rate = excluded.fx_rate, account_id = excluded.account_id, to_account_id = excluded.to_account_id,
      category_id = excluded.category_id, friend_id = excluded.friend_id,
      subscription_id = excluded.subscription_id, trip_id = excluded.trip_id,
      account_amount = excluded.account_amount, to_amount = excluded.to_amount
  where public.entries.user_id = uid;
  delete from public.entry_shares where entry_id = eid and user_id = uid;
  insert into public.entry_shares (entry_id, friend_id, user_id, amount)
  select eid, (s->>'friend_id')::uuid, uid, (s->>'amount')::numeric
  from jsonb_array_elements(coalesce(p_shares, '[]')) s;
  return eid;
end;
$$;
revoke execute on function public.save_entry(jsonb, jsonb) from public, anon;
grant execute on function public.save_entry(jsonb, jsonb) to authenticated;

-- Keep account balance calculations in agent stats aligned with account_amount and to_amount.
create or replace function public.clear_my_data() returns void
language plpgsql security invoker set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise sqlstate 'PT401' using message = 'Sign in first.'; end if;
  delete from public.entry_shares where user_id = uid;
  delete from public.entries where user_id = uid;
  delete from public.subscriptions where user_id = uid;
  delete from public.trips where user_id = uid;
  delete from public.friends where user_id = uid;
  delete from public.transactions where user_id = uid;
end;
$$;
revoke execute on function public.clear_my_data() from public, anon;
grant execute on function public.clear_my_data() to authenticated;
