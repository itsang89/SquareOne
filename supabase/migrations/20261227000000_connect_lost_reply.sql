-- Agent connect: a lost final "connected" reply no longer forces a second browser approval.
-- Before, the first successful poll deleted the pairing, so a retry got PT401. Now the pairing
-- stays for up to 2 minutes, or until the CLI confirms (payload {"saved": true}) that it stored the session.
create or replace function public.run_agent_connection(p_hash text, p_operation text, p_payload jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  pairing public.agent_pairings;
  connection_id uuid;
  verification_code text;
  device_secret text;
begin
  case p_operation
    when 'connect.start' then
      if jsonb_typeof(p_payload->'label') is distinct from 'string' or length(btrim(p_payload->>'label')) not between 1 and 60 then
        raise sqlstate 'PT400' using message = 'Enter an agent name between 1 and 60 characters.';
      end if;
      perform pg_advisory_xact_lock(87241120);
      delete from public.agent_pairings where expires_at <= now();
      if (select count(*) from public.agent_pairings where token_id is null) >= 100 then
        raise sqlstate 'PT429' using message = 'Too many pending connections. Try again shortly.';
      end if;
      verification_code := upper(left(replace(gen_random_uuid()::text, '-', ''), 12));
      device_secret := public.agent_secret('sqd_');
      insert into public.agent_pairings (user_code, device_hash, label)
      values (verification_code, sha256(convert_to(device_secret, 'UTF8')), btrim(p_payload->>'label'));
      return jsonb_build_object('device_code', device_secret, 'user_code', verification_code, 'interval', 3, 'expires_in', 600);
    when 'connect.poll' then
      if p_payload->'saved' = 'true'::jsonb then
        delete from public.agent_pairings where device_hash = decode(p_hash, 'hex') and token_id is not null;
        return jsonb_build_object('status', 'saved');
      end if;
      select * into pairing from public.agent_pairings where device_hash = decode(p_hash, 'hex') for update;
      if not found or pairing.expires_at <= clock_timestamp() then
        raise sqlstate 'PT401' using message = 'This connection request expired or was declined. Start again.';
      end if;
      if pairing.last_poll_at > clock_timestamp() - interval '3 seconds' then
        return jsonb_build_object('status', 'pending', 'interval', 4);
      end if;
      if pairing.token_id is null then
        update public.agent_pairings set last_poll_at = clock_timestamp() where user_code = pairing.user_code;
        return jsonb_build_object('status', 'pending', 'interval', 3);
      end if;
      -- The response carrying the session can be lost: the same device code may collect a new one, briefly.
      update public.agent_pairings set last_poll_at = clock_timestamp(),
        expires_at = least(expires_at, clock_timestamp() + interval '2 minutes')
      where user_code = pairing.user_code;
      return public.issue_agent_session(pairing.token_id);
    when 'connect.refresh' then
      -- The previous refresh token also works once, briefly, in case the response carrying the new one was lost.
      select id into connection_id from public.agent_tokens
      where refresh_token_hash = decode(p_hash, 'hex')
        or (prev_refresh_token_hash = decode(p_hash, 'hex') and prev_refresh_until > clock_timestamp()) for update;
      if not found then
        raise sqlstate 'PT401' using message = 'This agent connection expired or was disconnected. Reconnect in SquareOne.';
      end if;
      return public.issue_agent_session(connection_id);
    else
      raise sqlstate 'PT400' using message = 'Unknown connection command.';
  end case;
end;
$$;
