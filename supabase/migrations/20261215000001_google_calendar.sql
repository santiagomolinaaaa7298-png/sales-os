-- =====================================================================
-- High-Ticket Sales OS — Google Calendar sync (closer's own calendar)
-- Additive only. Safe to run once after 20261214000001_calendars.sql.
--
-- A rep connects their Google account (OAuth, scope calendar.events). Every call
-- booked for them gets an event in their primary Google calendar; cancelled or
-- rescheduled calls remove it (the new time gets its own event).
--
-- Everything runs in Postgres like the integrations dispatcher: pg_cron runs
-- google_sync_tick() which talks to Google through pg_net. The OAuth client secret
-- and users' tokens live in `private` tables no client role can read; pg_net
-- responses carrying tokens are deleted as soon as they are read.
--
-- SETUP (owner, once, in the SQL editor — never paste the secret anywhere else):
--   insert into private.google_oauth_app (client_id, client_secret, app_url)
--   values ('<client id>', '<client secret>', 'https://<your app domain>');
-- =====================================================================

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'net') then
    execute 'revoke all on all tables in schema net from anon, authenticated';
  end if;
end $$;

create table if not exists private.google_oauth_app (
  id            boolean primary key default true check (id),
  client_id     text not null,
  client_secret text not null,
  app_url       text not null check (app_url ~ '^https?://[^/]+$')
);

create table if not exists private.google_oauth_states (
  state        text primary key,
  user_id      uuid not null references auth.users(id) on delete cascade,
  redirect_uri text not null,
  created_at   timestamptz not null default now()
);

create table if not exists private.google_accounts (
  user_id           uuid primary key references auth.users(id) on delete cascade,
  google_email      text,
  refresh_token     text,
  access_token      text,
  access_expires_at timestamptz,
  status            text not null check (status in ('connecting','connected','error')),
  last_error        text,
  pending_code      text,
  redirect_uri      text,
  request_id        bigint,
  request_kind      text check (request_kind in ('exchange','refresh')),
  requested_at      timestamptz,
  connected_at      timestamptz,
  updated_at        timestamptz not null default now()
);
alter table private.google_accounts enable row level security;
alter table private.google_oauth_app enable row level security;
alter table private.google_oauth_states enable row level security;
revoke all on private.google_accounts, private.google_oauth_app, private.google_oauth_states from public, anon, authenticated;

-- sync state per appointment (no secrets)
create table if not exists public.google_calendar_events (
  appointment_id  uuid primary key references public.appointments(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id         uuid not null references auth.users(id) on delete cascade,
  action          text not null check (action in ('create','delete')),
  status          text not null check (status in ('pending','sending','synced','failed','skipped')),
  event_id        text,
  html_link       text,
  request_action  text,
  request_id      bigint,
  attempts        int not null default 0,
  last_error      text,
  next_attempt_at timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists google_calendar_events_due_idx on public.google_calendar_events (status, next_attempt_at);
alter table public.google_calendar_events enable row level security;
drop policy if exists google_calendar_events_select on public.google_calendar_events;
create policy google_calendar_events_select on public.google_calendar_events for select to authenticated
  using ((user_id = auth.uid() and public.is_org_member(organization_id)) or public.has_permission(organization_id, 'calendars.manage'));
revoke all on public.google_calendar_events from anon, authenticated;
grant select on public.google_calendar_events to authenticated;

-- ---------------------------------------------------------------------
-- Queue: appointments → events
-- ---------------------------------------------------------------------
create or replace function public._google_queue_appointment() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.status = 'scheduled' and new.ends_at > now()
       and exists (select 1 from private.google_accounts g where g.user_id = new.closer_id
                   and (g.refresh_token is not null or g.status = 'connecting')) then
      insert into public.google_calendar_events (appointment_id, organization_id, user_id, action, status)
      values (new.id, new.organization_id, new.closer_id, 'create', 'pending') on conflict do nothing;
    end if;
  elsif new.status in ('cancelled','rescheduled') and old.status = 'scheduled' then
    update public.google_calendar_events set action = 'delete', attempts = 0, next_attempt_at = now(), updated_at = now(),
      status = case when status = 'sending' then 'sending' when event_id is null then 'skipped' else 'pending' end
    where appointment_id = new.id;
  end if;
  return null;
end $$;
revoke execute on function public._google_queue_appointment() from public, anon, authenticated;
drop trigger if exists appointments_google_sync on public.appointments;
create trigger appointments_google_sync after insert or update of status on public.appointments
  for each row execute function public._google_queue_appointment();

-- future scheduled calls of a user that have no event yet (run when an account connects)
create or replace function public._google_backfill(p_user uuid) returns void
language sql security definer set search_path = public as $$
  insert into public.google_calendar_events (appointment_id, organization_id, user_id, action, status)
  select a.id, a.organization_id, a.closer_id, 'create', 'pending' from public.appointments a
  where a.closer_id = p_user and a.status = 'scheduled' and a.ends_at > now()
  on conflict (appointment_id) do update set action = 'create', status = 'pending', attempts = 0, next_attempt_at = now(), last_error = null
    where google_calendar_events.status in ('failed','skipped') and google_calendar_events.event_id is null
$$;
revoke execute on function public._google_backfill(uuid) from public, anon, authenticated;

create or replace function public._jwt_email(p_jwt text) returns text
language plpgsql immutable as $$
declare x text := translate(split_part(coalesce(p_jwt, ''), '.', 2), '-_', '+/');
begin
  if x = '' then return null; end if;
  x := rpad(x, ((length(x) + 3) / 4) * 4, '=');
  return convert_from(decode(x, 'base64'), 'utf8')::jsonb ->> 'email';
exception when others then return null;
end $$;

create or replace function public._google_json(p text) returns jsonb
language plpgsql immutable as $$
begin return p::jsonb; exception when others then return null; end $$;

-- ---------------------------------------------------------------------
-- Worker
-- ---------------------------------------------------------------------
create or replace function public.google_sync_tick() returns int
language plpgsql security definer set search_path = public as $$
declare app private.google_oauth_app; a record; e record; resp record; j jsonb; body jsonb; n int := 0; err text;
  ts text := 'YYYY-MM-DD"T"HH24:MI:SS"Z"';
begin
  select * into app from private.google_oauth_app;
  if app.client_id is null then return 0; end if;

  -- 1. token responses
  for a in select * from private.google_accounts where request_id is not null for update skip locked loop
    select * into resp from net._http_response where id = a.request_id;
    if resp.id is null then
      if a.requested_at < now() - interval '5 minutes' then
        update private.google_accounts set request_id = null, updated_at = now(),
          status = case when a.request_kind = 'exchange' then 'error' else status end,
          last_error = 'No response from Google' where user_id = a.user_id;
      end if;
      continue;
    end if;
    j := public._google_json(resp.content);
    delete from net._http_response where id = resp.id;
    if resp.status_code = 200 and j ? 'access_token' then
      update private.google_accounts set access_token = j->>'access_token',
        access_expires_at = now() + make_interval(secs => coalesce((j->>'expires_in')::int, 3600) - 120),
        refresh_token = coalesce(j->>'refresh_token', refresh_token),
        google_email = coalesce(public._jwt_email(j->>'id_token'), google_email),
        status = case when coalesce(j->>'refresh_token', refresh_token) is null then 'error' else 'connected' end,
        last_error = case when coalesce(j->>'refresh_token', refresh_token) is null
          then 'Google did not grant offline access. Disconnect and connect again.' end,
        connected_at = coalesce(connected_at, now()), request_id = null, updated_at = now()
      where user_id = a.user_id;
      if a.request_kind = 'exchange' then perform public._google_backfill(a.user_id); end if;
    else
      err := left(coalesce(j->>'error_description', j->>'error', resp.error_msg, 'HTTP ' || resp.status_code), 300);
      update private.google_accounts set request_id = null, status = 'error', last_error = err, access_token = null, updated_at = now(),
        refresh_token = case when j->>'error' = 'invalid_grant' then null else refresh_token end
      where user_id = a.user_id;
    end if;
  end loop;

  -- 2. start code exchanges
  for a in select * from private.google_accounts where pending_code is not null and request_id is null for update skip locked loop
    update private.google_accounts set pending_code = null, request_kind = 'exchange', requested_at = now(), updated_at = now(),
      request_id = net.http_post(url := 'https://oauth2.googleapis.com/token',
        body := jsonb_build_object('grant_type', 'authorization_code', 'code', a.pending_code, 'client_id', app.client_id,
                                   'client_secret', app.client_secret, 'redirect_uri', a.redirect_uri),
        headers := '{"Content-Type":"application/json"}', timeout_milliseconds := 10000)
    where user_id = a.user_id;
    n := n + 1;
  end loop;

  -- 3. event responses
  for e in select * from public.google_calendar_events where status = 'sending' for update skip locked loop
    select * into resp from net._http_response where id = e.request_id;
    if resp.id is null then
      if e.updated_at < now() - interval '10 minutes' then
        update public.google_calendar_events set status = case when e.attempts >= 5 then 'failed' else 'pending' end,
          last_error = 'No response from Google', next_attempt_at = now() + make_interval(mins => power(2, e.attempts)::int), updated_at = now()
        where appointment_id = e.appointment_id;
      end if;
      continue;
    end if;
    j := public._google_json(resp.content);
    delete from net._http_response where id = resp.id;
    if e.request_action = 'create' and resp.status_code between 200 and 299 and j ? 'id' then
      update public.google_calendar_events set event_id = j->>'id', html_link = j->>'htmlLink', last_error = null, attempts = 0,
        status = case when action = 'delete' then 'pending' else 'synced' end, next_attempt_at = now(), updated_at = now()
      where appointment_id = e.appointment_id;
    elsif e.request_action = 'delete' and (resp.status_code between 200 and 299 or resp.status_code in (404, 410)) then
      update public.google_calendar_events set status = 'synced', last_error = null, updated_at = now() where appointment_id = e.appointment_id;
    elsif resp.status_code = 401 then
      update private.google_accounts set access_token = null, updated_at = now() where user_id = e.user_id;
      update public.google_calendar_events set status = 'pending', last_error = 'Refreshing Google access', updated_at = now()
      where appointment_id = e.appointment_id;
    else
      update public.google_calendar_events set status = case when e.attempts >= 5 or resp.status_code in (400, 403) and e.attempts >= 2 then 'failed' else 'pending' end,
        last_error = left(coalesce(j #>> '{error,message}', resp.error_msg, 'HTTP ' || resp.status_code), 300),
        next_attempt_at = now() + make_interval(mins => power(2, e.attempts)::int), updated_at = now()
      where appointment_id = e.appointment_id;
    end if;
  end loop;

  -- 4. refresh expired access tokens of users with due work
  for a in select g.* from private.google_accounts g
           where g.request_id is null and g.refresh_token is not null and g.status = 'connected'
             and (g.access_token is null or g.access_expires_at <= now())
             and exists (select 1 from public.google_calendar_events x where x.user_id = g.user_id and x.status = 'pending' and x.next_attempt_at <= now())
           for update skip locked loop
    update private.google_accounts set request_kind = 'refresh', requested_at = now(), updated_at = now(),
      request_id = net.http_post(url := 'https://oauth2.googleapis.com/token',
        body := jsonb_build_object('grant_type', 'refresh_token', 'refresh_token', a.refresh_token,
                                   'client_id', app.client_id, 'client_secret', app.client_secret),
        headers := '{"Content-Type":"application/json"}', timeout_milliseconds := 10000)
    where user_id = a.user_id;
    n := n + 1;
  end loop;

  -- 5. send due events
  for e in select x.*, g.access_token, ap.starts_at, ap.ends_at, ap.meeting_url, ap.notes, ap.contact_id,
                  ct.full_name, ct.email, ct.phone, o.name offer_name, org.name org_name
           from public.google_calendar_events x
           join private.google_accounts g on g.user_id = x.user_id
           join public.appointments ap on ap.id = x.appointment_id
           join public.contacts ct on ct.id = ap.contact_id
           join public.offers o on o.id = ap.offer_id
           join public.organizations org on org.id = ap.organization_id
           where x.status = 'pending' and x.next_attempt_at <= now()
             and g.status = 'connected' and g.access_token is not null and g.access_expires_at > now()
           order by x.next_attempt_at limit 50
           for update of x skip locked loop
    if e.action = 'create' then
      body := jsonb_build_object(
        'summary', '[' || e.org_name || '] Sales call: ' || e.full_name,
        'description', concat_ws(E'\n', 'Offer: ' || e.offer_name, 'Lead email: ' || e.email, 'Lead phone: ' || e.phone,
                                 'Meeting link: ' || e.meeting_url, 'Notes: ' || e.notes,
                                 'Open in Sales OS: ' || app.app_url || '/contacts/' || e.contact_id),
        'start', jsonb_build_object('dateTime', to_char(e.starts_at at time zone 'UTC', ts), 'timeZone', 'UTC'),
        'end',   jsonb_build_object('dateTime', to_char(e.ends_at at time zone 'UTC', ts), 'timeZone', 'UTC'),
        'extendedProperties', jsonb_build_object('private', jsonb_build_object('salesos_appointment', e.appointment_id)));
      if e.meeting_url is not null then body := body || jsonb_build_object('location', e.meeting_url); end if;
      update public.google_calendar_events set status = 'sending', request_action = 'create', attempts = e.attempts + 1, updated_at = now(),
        request_id = net.http_post(url := 'https://www.googleapis.com/calendar/v3/calendars/primary/events',
          body := body, headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || e.access_token),
          timeout_milliseconds := 10000)
      where appointment_id = e.appointment_id;
    else
      update public.google_calendar_events set status = 'sending', request_action = 'delete', attempts = e.attempts + 1, updated_at = now(),
        request_id = net.http_delete(url := 'https://www.googleapis.com/calendar/v3/calendars/primary/events/' || e.event_id,
          headers := jsonb_build_object('Authorization', 'Bearer ' || e.access_token), timeout_milliseconds := 10000)
      where appointment_id = e.appointment_id;
    end if;
    n := n + 1;
  end loop;

  delete from private.google_oauth_states where created_at < now() - interval '1 hour';
  return n;
end $$;
revoke execute on function public.google_sync_tick() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'salesos-google-sync';
    begin
      perform cron.schedule('salesos-google-sync', '15 seconds', 'select public.google_sync_tick()');
    exception when others then
      perform cron.schedule('salesos-google-sync', '* * * * *', 'select public.google_sync_tick()');
    end;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- RPCs for the signed-in rep
-- ---------------------------------------------------------------------
create or replace function public._runs_calls_anywhere() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.organization_memberships m join public.role_permissions rp on rp.role_key = m.role_key
                 where m.user_id = auth.uid() and m.status = 'active' and rp.permission_key = 'call_outcomes.report')
$$;
revoke execute on function public._runs_calls_anywhere() from public, anon, authenticated;

create or replace function public.google_oauth_begin(p_redirect_uri text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare app private.google_oauth_app; st text;
begin
  if auth.uid() is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if not public._runs_calls_anywhere() then raise exception 'Only members who run sales calls can connect a calendar' using errcode = '42501'; end if;
  select * into app from private.google_oauth_app;
  if app.client_id is null then
    raise exception 'Google Calendar is not set up yet. An admin must add the Google OAuth client.' using errcode = 'P0001';
  end if;
  if p_redirect_uri !~ '^(https://[a-z0-9.-]+|http://localhost(:[0-9]+)?)/api/google/callback$' then
    raise exception 'Invalid redirect' using errcode = 'P0001';
  end if;
  st := encode(extensions.gen_random_bytes(24), 'hex');
  insert into private.google_oauth_states (state, user_id, redirect_uri) values (st, auth.uid(), p_redirect_uri);
  return jsonb_build_object('client_id', app.client_id, 'state', st);
end $$;

create or replace function public.google_oauth_finish(p_state text, p_code text) returns void
language plpgsql security definer set search_path = public as $$
declare s private.google_oauth_states;
begin
  if auth.uid() is null then raise exception 'authentication required' using errcode = '42501'; end if;
  delete from private.google_oauth_states where state = p_state and user_id = auth.uid() and created_at > now() - interval '15 minutes'
  returning * into s;
  if s.state is null then raise exception 'This Google sign-in expired. Try connecting again.' using errcode = 'P0001'; end if;
  if coalesce(p_code, '') = '' or length(p_code) > 2000 then raise exception 'Google did not return a code' using errcode = 'P0001'; end if;
  insert into private.google_accounts (user_id, status, pending_code, redirect_uri)
  values (auth.uid(), 'connecting', p_code, s.redirect_uri)
  on conflict (user_id) do update set status = 'connecting', pending_code = excluded.pending_code, redirect_uri = excluded.redirect_uri,
    request_id = null, last_error = null, updated_at = now();
end $$;

create or replace function public.my_google_calendar() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'configured', exists (select 1 from private.google_oauth_app),
    'status', g.status, 'email', g.google_email, 'last_error', g.last_error, 'connected_at', g.connected_at)
  from (select 1) x left join private.google_accounts g on g.user_id = auth.uid()
$$;

create or replace function public.google_disconnect() returns void
language plpgsql security definer set search_path = public as $$
declare g private.google_accounts;
begin
  if auth.uid() is null then raise exception 'authentication required' using errcode = '42501'; end if;
  delete from private.google_accounts where user_id = auth.uid() returning * into g;
  if g.refresh_token is not null then   -- best effort: revoke at Google too
    perform net.http_post(url := 'https://oauth2.googleapis.com/revoke', body := jsonb_build_object('token', g.refresh_token),
      headers := '{"Content-Type":"application/json"}');
  end if;
  update public.google_calendar_events set status = 'skipped', last_error = 'Google Calendar disconnected', updated_at = now()
  where user_id = auth.uid() and status in ('pending','failed');
end $$;

create or replace function public.retry_google_sync() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if auth.uid() is null then raise exception 'authentication required' using errcode = '42501'; end if;
  update public.google_calendar_events set status = 'pending', attempts = 0, next_attempt_at = now(), updated_at = now()
  where user_id = auth.uid() and status = 'failed';
  get diagnostics n = row_count;
  perform public._google_backfill(auth.uid());
  return n;
end $$;

revoke execute on function public.google_oauth_begin(text), public.google_oauth_finish(text, text), public.my_google_calendar(),
  public.google_disconnect(), public.retry_google_sync() from public, anon;
grant execute on function public.google_oauth_begin(text), public.google_oauth_finish(text, text), public.my_google_calendar(),
  public.google_disconnect(), public.retry_google_sync() to authenticated;
