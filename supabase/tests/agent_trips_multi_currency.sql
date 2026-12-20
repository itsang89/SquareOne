-- Run against an isolated database as the DB owner. Fixtures roll back.
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/agent_trips_multi_currency.sql
begin;

do $$
declare
  owner_id uuid := gen_random_uuid();
  mox uuid := gen_random_uuid();      -- HKD card
  wise uuid := gen_random_uuid();     -- GBP account
  usd uuid := gen_random_uuid();      -- USD account
  friend uuid := gen_random_uuid();
  h text := repeat('ab', 32);         -- full agent
  ro text := repeat('cd', 32);        -- read-only agent
  scopes text[] := array['entries:read', 'entries:write', 'stats:read', 'accounts:write', 'categories:write'];
  r jsonb;
  exeter uuid;
  e1 uuid; e2 uuid; e3 uuid; tr uuid;
  del uuid := gen_random_uuid();
begin
  insert into auth.users (id, aud, role, email) values (owner_id, 'authenticated', 'authenticated', 'trips@example.test');
  insert into public.agent_tokens (user_id, label, token_hash, scopes) values
    (owner_id, 'Agent', decode(h, 'hex'), scopes), (owner_id, 'RO', decode(ro, 'hex'), array['entries:read']);
  insert into public.accounts (id, user_id, name, currency) values
    (mox, owner_id, 'Mox', 'HKD'), (wise, owner_id, 'Wise', 'GBP'), (usd, owner_id, 'Dollar', 'USD');
  insert into public.friends (id, user_id, name) values (friend, owner_id, 'Alex');

  -- Scopes are reused: read-only agent can list trips but not write or read stats.
  r := public.run_agent_money(ro, 'trips.list', '{}');
  assert r->'items' = '[]', 'empty trip list';
  begin perform public.run_agent_money(ro, 'trips.add', '{"name":"X","request_id":"00000000-0000-0000-0000-000000000001"}');
    raise exception 'write without entries:write'; exception when sqlstate 'PT403' then null; end;
  begin perform public.run_agent_money(ro, 'trips.stats', '{"id":"X"}');
    raise exception 'stats without stats:read'; exception when sqlstate 'PT403' then null; end;

  -- trips.add / idempotency / duplicates / validation
  r := public.run_agent_money(h, 'trips.add', jsonb_build_object('name', 'Exeter', 'icon', '🎓', 'start_date', '2026-12-01',
    'end_date', '2026-12-10', 'default_currency', 'gbp', 'budget_hkd', '10000', 'request_id', 'aaaaaaaa-0000-0000-0000-000000000001'));
  assert r->>'status' = 'created', 'trip created';
  exeter := (r->>'id')::uuid;
  assert (select default_currency from public.trips where id = exeter) = 'GBP', 'currency uppercased';
  r := public.run_agent_money(h, 'trips.add', jsonb_build_object('name', 'Exeter', 'icon', '🎓', 'start_date', '2026-12-01',
    'end_date', '2026-12-10', 'default_currency', 'gbp', 'budget_hkd', '10000', 'request_id', 'aaaaaaaa-0000-0000-0000-000000000001'));
  assert r->>'status' = 'already_completed', 'trips.add is idempotent';
  begin perform public.run_agent_money(h, 'trips.add', '{"name":"exeter","request_id":"aaaaaaaa-0000-0000-0000-000000000002"}');
    raise exception 'duplicate name'; exception when sqlstate 'PT409' then null; end;
  begin perform public.run_agent_money(h, 'trips.add', '{"name":"Bad","start_date":"2026-12-10","end_date":"2026-12-01","request_id":"aaaaaaaa-0000-0000-0000-000000000003"}');
    raise exception 'bad dates'; exception when sqlstate 'PT400' then null; end;
  perform public.run_agent_money(h, 'trips.add', '{"name":"Lisbon","request_id":"aaaaaaaa-0000-0000-0000-000000000004"}');

  -- trips.edit
  r := public.run_agent_money(h, 'trips.edit', jsonb_build_object('id', 'exe', 'budget_hkd', '12000.50', 'request_id', gen_random_uuid()));
  assert (select budget_hkd from public.trips where id = exeter) = 12000.50, 'edit budget';
  perform public.run_agent_money(h, 'trips.edit', jsonb_build_object('id', 'Exeter', 'clear_budget', true, 'request_id', gen_random_uuid()));
  assert (select budget_hkd from public.trips where id = exeter) is null, 'clear budget';
  perform public.run_agent_money(h, 'trips.edit', jsonb_build_object('id', 'Exeter', 'budget_hkd', 10000, 'request_id', gen_random_uuid()));
  begin perform public.run_agent_money(h, 'trips.edit', jsonb_build_object('id', 'Exeter', 'request_id', gen_random_uuid()));
    raise exception 'empty edit'; exception when sqlstate 'PT400' then null; end;
  begin perform public.run_agent_money(h, 'trips.edit', jsonb_build_object('id', 'Exeter', 'budget_hkd', 5, 'clear_budget', true, 'request_id', gen_random_uuid()));
    raise exception 'budget and clear'; exception when sqlstate 'PT400' then null; end;

  -- Foreign spend on an HKD card: fx derived from account_amount (app convention: round(billed / amount, 6)).
  r := public.run_agent_money(h, 'entries.add', jsonb_build_object('amount', '12.50', 'currency', 'GBP', 'account', 'Mox',
    'account_amount', '125.31', 'trip', 'Exeter', 'title', 'Train', 'date', '2026-11-25', 'request_id', gen_random_uuid()));
  e1 := (r->>'id')::uuid;
  assert (r->'entry'->>'fx_rate')::numeric = round(125.31 / 12.50, 6), 'fx derived from account_amount';
  assert (r->'entry'->>'account_amount')::numeric = 125.31 and r->'entry'->'trip'->>'name' = 'Exeter', 'entry json has account_amount + trip';
  -- fx_rate only: account_amount derived.
  r := public.run_agent_money(h, 'entries.add', jsonb_build_object('amount', '20', 'currency', 'GBP', 'fx_rate', '10.1', 'account', 'Mox',
    'trip', (select id::text from public.trips where name = 'Exeter'), 'date', '2026-12-02', 'request_id', gen_random_uuid()));
  e2 := (r->>'id')::uuid;
  assert (r->'entry'->>'account_amount')::numeric = 202.00, 'account_amount derived from fx_rate';
  -- GBP spend on a GBP account: no account_amount; GBP spend on a USD account needs one.
  r := public.run_agent_money(h, 'entries.add', jsonb_build_object('amount', '30', 'account', 'Wise', 'fx_rate', '10', 'trip', 'Exeter',
    'date', '2026-12-03', 'request_id', gen_random_uuid()));
  e3 := (r->>'id')::uuid;
  assert r->'entry'->'account_amount' = 'null'::jsonb, 'same-currency entry has no account_amount';
  begin perform public.run_agent_money(h, 'entries.add', jsonb_build_object('amount', '5', 'currency', 'GBP', 'fx_rate', '10', 'account', 'Dollar',
      'request_id', gen_random_uuid())); raise exception 'GBP on USD account without account_amount';
  exception when sqlstate 'PT400' then null; end;
  begin perform public.run_agent_money(h, 'entries.add', jsonb_build_object('amount', '5', 'account', 'Wise', 'account_amount', '5', 'fx_rate', '10',
      'request_id', gen_random_uuid())); raise exception 'account_amount on same-currency entry';
  exception when sqlstate 'PT400' then null; end;
  begin perform public.run_agent_money(h, 'entries.add', jsonb_build_object('kind', 'income', 'amount', '5', 'account', 'Mox', 'trip', 'Exeter',
      'request_id', gen_random_uuid())); raise exception 'trip on income';
  exception when sqlstate 'PT400' then null; end;
  -- Dry run writes nothing.
  r := public.run_agent_money(h, 'entries.add', jsonb_build_object('amount', '1', 'currency', 'GBP', 'account', 'Mox', 'account_amount', '10', 'trip', 'Lisbon', 'dry_run', true));
  assert r->>'dry_run' = 'true' and (select count(*) from public.entries where trip_id = (select id from public.trips where name = 'Lisbon')) = 0, 'dry run';

  -- Balances match utils/calculations.ts accountDeltas: Mox = -(125.31 + 202.00).
  assert public.agent_account_balance(owner_id, mox) = -327.31, 'Mox balance uses account_amount';
  assert public.agent_account_balance(owner_id, wise) = -30, 'Wise balance';
  r := public.run_agent_money(h, 'balances.get', '{}');
  assert (select (a->>'balance')::numeric from jsonb_array_elements(r->'accounts') a where a->>'name' = 'Mox') = -327.31, 'balances.get Mox';

  -- Cross-currency transfer Mox (HKD) -> Wise (GBP).
  begin perform public.run_agent_money(h, 'entries.add', jsonb_build_object('kind', 'transfer', 'amount', '1000', 'account', 'Mox', 'to_account', 'Wise',
      'request_id', gen_random_uuid())); raise exception 'cross-currency transfer without to_amount';
  exception when sqlstate 'PT400' then null; end;
  begin perform public.run_agent_money(h, 'entries.add', jsonb_build_object('kind', 'transfer', 'amount', '1000', 'account', 'Mox', 'to_account', 'Wise',
      'to_amount', '0', 'request_id', gen_random_uuid())); raise exception 'zero to_amount';
  exception when sqlstate 'PT400' then null; end;
  r := public.run_agent_money(h, 'entries.add', jsonb_build_object('kind', 'transfer', 'amount', '1000', 'account', 'Mox', 'to_account', 'Wise',
    'to_amount', '98.50', 'request_id', gen_random_uuid()));
  assert (r->'entry'->>'to_amount')::numeric = 98.50, 'to_amount stored';
  assert public.agent_account_balance(owner_id, mox) = -1327.31 and public.agent_account_balance(owner_id, wise) = 68.50,
    'transfer balances use to_amount';
  begin perform public.run_agent_money(h, 'entries.add', jsonb_build_object('kind', 'transfer', 'amount', '10', 'account', 'Mox', 'to_account', 'Wise',
      'to_amount', '1', 'trip', 'Exeter', 'request_id', gen_random_uuid())); raise exception 'trip on transfer';
  exception when sqlstate 'PT400' then null; end;
  -- Same-currency transfer rejects to_amount.
  insert into public.accounts (user_id, name, currency) values (owner_id, 'Mox2', 'HKD');
  begin perform public.run_agent_money(h, 'entries.add', jsonb_build_object('kind', 'transfer', 'amount', '10', 'account', 'Mox', 'to_account', 'Mox2',
      'to_amount', '10', 'request_id', gen_random_uuid())); raise exception 'to_amount on same-currency transfer';
  exception when sqlstate 'PT400' then null; end;

  -- Reconcile now reflects account_amount / to_amount.
  r := public.run_agent_money(h, 'accounts.reconcile', '{"id":"Mox","balance":"-1327.31","dry_run":true}');
  assert (r->>'current_balance')::numeric = -1327.31 and (r->>'adjustment')::numeric = 0, 'reconcile sees the true balance';
  r := public.run_agent_money(h, 'accounts.reconcile', '{"id":"Wise","balance":"100","dry_run":true}');
  assert (r->>'current_balance')::numeric = 68.50, 'reconcile sees to_amount';

  -- trips.stats matches utils/trips.ts computeTripStats.
  --   Train 125.31 is pre-trip (before 2026-12-01). In-trip: 202.00 (GBP 20) on 12-02 and 300.00 (GBP 30) on 12-03.
  r := public.run_agent_money(h, 'trips.stats', '{"id":"Exeter","tz":"Asia/Hong_Kong"}');
  assert (r->>'count')::int = 3 and (r->>'total_hkd')::numeric = 627.31 and (r->>'pre_trip_hkd')::numeric = 125.31
    and (r->>'in_trip_hkd')::numeric = 502.00, 'trip totals ' || r::text;
  assert (r->'total_by_currency'->>'GBP')::numeric = 62.50 and (r->'in_trip_by_currency'->>'GBP')::numeric = 50, 'native totals';
  assert (r->>'budget_pct')::int = 6 and (r->>'budget_left_hkd')::numeric = 9372.69 and (r->>'total_days')::int = 10, 'budget + days';
  assert r->'trip'->>'name' = 'Exeter', 'stats names the trip';

  -- Scope filters on entries.list and stats.get (same meaning as filterByScope).
  insert into public.categories (user_id, name, kind) values (owner_id, 'Misc', 'expense');
  perform public.run_agent_money(h, 'entries.add', jsonb_build_object('amount', '40', 'account', 'Mox', 'date', '2026-12-04', 'request_id', gen_random_uuid()));
  assert jsonb_array_length(public.run_agent_money(h, 'entries.list', '{}')->'items') = 5, 'default scope = all';
  assert jsonb_array_length(public.run_agent_money(h, 'entries.list', '{"trip":"Exeter"}')->'items') = 3, 'trip filter';
  assert jsonb_array_length(public.run_agent_money(h, 'entries.list', '{"scope":"trips"}')->'items') = 3, 'scope trips';
  assert jsonb_array_length(public.run_agent_money(h, 'entries.list', '{"scope":"normal"}')->'items') = 2, 'scope normal';
  assert jsonb_array_length(public.run_agent_money(h, 'entries.list', '{"scope":"Exeter"}')->'items') = 3, 'scope by trip name';
  begin perform public.run_agent_money(h, 'entries.list', '{"scope":"trips","trip":"Exeter"}'); raise exception 'trip and scope';
  exception when sqlstate 'PT400' then null; end;
  r := public.run_agent_money(h, 'stats.get', '{"from":"2026-11-01","to":"2026-12-31"}');
  assert (r->>'expense')::numeric = 667.31, 'stats default scope unchanged ' || r::text;
  r := public.run_agent_money(h, 'stats.get', '{"from":"2026-11-01","to":"2026-12-31","scope":"normal"}');
  assert (r->>'expense')::numeric = 40, 'stats normal';
  r := public.run_agent_money(h, 'stats.get', '{"from":"2026-11-01","to":"2026-12-31","trip":"Exeter"}');
  assert (r->>'expense')::numeric = 627.31, 'stats trip';

  -- Edit: clear the trip; changing the amount recomputes account_amount; to keep it, restate it.
  r := public.run_agent_money(h, 'entries.edit', jsonb_build_object('id', e2, 'clear_trip', true, 'request_id', gen_random_uuid()));
  assert r->'entry'->'trip' = 'null'::jsonb and (r->'entry'->>'account_amount')::numeric = 202.00, 'clear_trip keeps the rest';
  r := public.run_agent_money(h, 'entries.edit', jsonb_build_object('id', e2, 'trip', 'Lisbon', 'amount', '25', 'request_id', gen_random_uuid()));
  assert (r->'entry'->>'account_amount')::numeric = 252.50 and r->'entry'->'trip'->>'name' = 'Lisbon', 'amount edit re-derives account_amount';
  r := public.run_agent_money(h, 'entries.edit', jsonb_build_object('id', e2, 'account_amount', '260', 'request_id', gen_random_uuid()));
  assert (r->'entry'->>'account_amount')::numeric = 260 and (r->'entry'->>'fx_rate')::numeric = 10.4, 'account_amount edit re-derives fx';
  begin perform public.run_agent_money(h, 'entries.edit', jsonb_build_object('id', e2, 'trip', 'Exeter', 'clear_trip', true, 'request_id', gen_random_uuid()));
    raise exception 'trip and clear_trip'; exception when sqlstate 'PT400' then null; end;

  -- Archive hides from the default list; stats still resolve it.
  perform public.run_agent_money(h, 'trips.archive', jsonb_build_object('id', 'Lisbon', 'request_id', gen_random_uuid()));
  assert jsonb_array_length(public.run_agent_money(h, 'trips.list', '{}')->'items') = 1, 'archived trip hidden';
  assert jsonb_array_length(public.run_agent_money(h, 'trips.list', '{"all":true}')->'items') = 2, 'all shows archived';
  perform public.run_agent_money(h, 'trips.archive', jsonb_build_object('id', 'Lisbon', 'archived', false, 'request_id', gen_random_uuid()));
  assert jsonb_array_length(public.run_agent_money(h, 'trips.list', '{}')->'items') = 2, 'unarchive';

  -- Delete + undo restore trip_id, account_amount and to_amount.
  tr := (select id from public.entries where kind = 'transfer');
  perform public.run_agent_money(h, 'entries.delete', jsonb_build_object('id', e1, 'request_id', del));
  assert not exists (select 1 from public.entries where id = e1), 'deleted';
  r := public.run_agent_money(h, 'entries.undo', jsonb_build_object('delete_request_id', del, 'request_id', gen_random_uuid()));
  assert r->>'status' = 'restored', 'undo';
  assert (select account_amount from public.entries where id = e1) = 125.31
    and (select trip_id from public.entries where id = e1) = exeter, 'undo restored trip_id and account_amount';
  del := gen_random_uuid();
  perform public.run_agent_money(h, 'entries.delete', jsonb_build_object('id', tr, 'request_id', del));
  perform public.run_agent_money(h, 'entries.undo', jsonb_build_object('delete_request_id', del, 'request_id', gen_random_uuid()));
  assert (select to_amount from public.entries where id = tr) = 98.50, 'undo restored to_amount';

  -- Export carries the new fields.
  r := public.agent_entry_json((select e from public.entries e where e.id = e1), false);
  assert r ? 'trip' and r ? 'account_amount' and r ? 'to_amount', 'serializer keys';

  -- Unknown fields are still refused, and clear_trip is not valid on add.
  begin perform public.run_agent_money(h, 'entries.add', '{"amount":"1","clear_trip":true,"request_id":"aaaaaaaa-0000-0000-0000-000000000009"}');
    raise exception 'clear_trip on add'; exception when sqlstate 'PT400' then null; end;
  perform public.clear_user_data(owner_id);
  assert not exists (select 1 from public.trips where user_id = owner_id), 'clear removes trips';
end
$$;

rollback;
