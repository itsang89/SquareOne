-- Active income subscriptions must always have an account (entries_income_shape rejects
-- accountless income, so post_due_subscriptions would otherwise keep skipping them).
-- Paused income subscriptions may still have account_id = null (e.g. after deleting their account),
-- and require picking a new account before resuming.

create or replace function public.subscriptions_require_income_account() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.active and new.kind = 'income' and new.account_id is null then
    raise exception 'An active income subscription needs an account. Choose an account first.'
      using errcode = 'PT409';
  end if;
  return new;
end;
$$;

drop trigger if exists subscriptions_require_income_account on public.subscriptions;
create trigger subscriptions_require_income_account before insert or update of active, kind, account_id on public.subscriptions
  for each row when (new.active and new.kind = 'income' and new.account_id is null)
  execute function public.subscriptions_require_income_account();

-- Pause any existing active income subscription missing an account so the constraint validates cleanly.
update public.subscriptions
  set active = false
  where active and kind = 'income' and account_id is null;

alter table public.subscriptions
  drop constraint if exists subscriptions_active_income_account,
  add constraint subscriptions_active_income_account
    check (not (active and kind = 'income' and account_id is null));
