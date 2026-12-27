-- Run against the isolated demo database as the DB owner. Fixtures roll back.
begin;

do $$
declare
  owner_id uuid := gen_random_uuid();
  started jsonb;
  first jsonb;
  again jsonb;
  device text;
  deadline timestamptz;
begin
  insert into auth.users (id, aud, role, email) values (owner_id, 'authenticated', 'authenticated', 'connect-retry@example.test');
  perform set_config('request.jwt.claims', jsonb_build_object('sub', owner_id, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', owner_id::text, true);

  started := public.run_agent_connection('', 'connect.start', '{"label":"Bot"}');
  device := encode(sha256(convert_to(started->>'device_code', 'UTF8')), 'hex');
  assert public.run_agent_connection(device, 'connect.poll', '{}')->>'status' = 'pending', 'unapproved poll is not pending';
  perform public.run_agent_connection(device, 'connect.poll', '{"saved":true}');
  assert exists (select 1 from public.agent_pairings where user_code = started->>'user_code'), 'saved dropped an unapproved request';
  perform public.decide_agent_request(started->>'user_code', 'connect', true, array['entries:read']);
  update public.agent_pairings set last_poll_at = null;
  first := public.run_agent_connection(device, 'connect.poll', '{}');
  assert first->>'status' = 'connected', 'approved poll did not connect';
  select expires_at into deadline from public.agent_pairings where user_code = started->>'user_code';
  assert deadline is not null, 'the first reply used up the device code';
  assert deadline <= clock_timestamp() + interval '2 minutes', 'the device code outlives the grace period';

  -- That reply was lost: the same device code collects a new session for the same connection.
  assert public.run_agent_connection(device, 'connect.poll', '{}')->>'status' = 'pending', 'retry ignored the poll interval';
  update public.agent_pairings set last_poll_at = clock_timestamp() - interval '4 seconds';
  again := public.run_agent_connection(device, 'connect.poll', '{}');
  assert again->>'status' = 'connected' and again->>'connection_id' = first->>'connection_id', 'retry did not reconnect';
  assert (select count(*) from public.agent_tokens where user_id = owner_id) = 1, 'retry created a second connection';
  assert not exists (select 1 from public.agent_tokens
    where token_hash = sha256(convert_to(first->>'access_token', 'UTF8'))), 'the lost access token still works';
  assert (select expires_at from public.agent_pairings where user_code = started->>'user_code') = deadline, 'retries extend the grace period';

  -- An approved code cannot be approved again.
  begin
    perform public.decide_agent_request(started->>'user_code', 'connect', true, array['entries:read']);
    raise exception 'approved twice';
  exception when sqlstate 'PT404' then null; end;

  -- Disconnecting ends the grace period.
  update public.agent_tokens set revoked_at = now() where user_id = owner_id;
  update public.agent_pairings set last_poll_at = null;
  begin
    perform public.run_agent_connection(device, 'connect.poll', '{}');
    raise exception 'a disconnected agent reconnected';
  exception when sqlstate 'PT401' then null; end;
  update public.agent_tokens set revoked_at = null where user_id = owner_id;

  -- So does its deadline.
  update public.agent_pairings set expires_at = clock_timestamp() - interval '1 second';
  begin
    perform public.run_agent_connection(device, 'connect.poll', '{}');
    raise exception 'an expired device code still works';
  exception when sqlstate 'PT401' then null; end;

  -- Once the CLI confirms it saved the session, the device code is used up and the session stays valid.
  update public.agent_pairings set expires_at = clock_timestamp() + interval '1 minute';
  perform public.run_agent_connection(device, 'connect.poll', '{"saved":true}');
  begin
    perform public.run_agent_connection(device, 'connect.poll', '{}');
    raise exception 'a confirmed device code still works';
  exception when sqlstate 'PT401' then null; end;
  assert exists (select 1 from public.agent_tokens
    where token_hash = sha256(convert_to(again->>'access_token', 'UTF8'))), 'confirming broke the saved session';
end;
$$;

rollback;
