-- =====================================================================
-- High-Ticket Sales OS — Phase 5a: outbox delivery, integrations, automations
-- Additive only. Safe to run once after 20261211000001_financial.sql.
--
-- domain_events (outbox, Phase 1) ──trigger──▶ deliveries (one per matching rule)
-- pg_cron every minute ─▶ dispatch_deliveries() ─▶ pg_net HTTP POST ─▶ Slack / Discord / signed webhook
-- next run collects pg_net responses: 2xx → sent; otherwise retried with backoff (5 attempts) → failed.
-- Everything runs inside Postgres: no service-role key, no external worker.
-- Destination URLs are secrets (a Slack webhook URL lets anyone post): they live in
-- private.integration_secrets, which no client role can read.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;
do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then create extension if not exists pg_net; end if;
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then create extension if not exists pg_cron; end if;
end $$;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Integrations
-- ---------------------------------------------------------------------
create table if not exists public.integrations (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  kind             text not null check (kind in ('slack','discord','webhook')),
  name             text not null check (char_length(name) between 1 and 80),
  url_hint         text not null,          -- host + last 4 chars, safe to display
  status           text not null default 'active' check (status in ('active','disabled')),
  created_by       uuid references auth.users(id),
  created_at       timestamptz not null default now(),
  unique (organization_id, id)
);
create table if not exists private.integration_secrets (
  integration_id   uuid primary key references public.integrations(id) on delete cascade,
  url              text not null,
  signing_secret   text not null
);
alter table private.integration_secrets enable row level security;   -- no policies: clients can never read it

create table if not exists public.automation_rules (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  name             text not null check (char_length(name) between 1 and 80),
  event_type       text not null,
  conditions       jsonb not null default '{}',   -- {"payload_key": "expected value"}, all must match
  integration_id   uuid not null,
  enabled          boolean not null default true,
  version          int not null default 1,
  created_by       uuid references auth.users(id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (jsonb_typeof(conditions) = 'object'),
  foreign key (organization_id, integration_id) references public.integrations(organization_id, id) on delete cascade
);
create index if not exists automation_rules_event_idx on public.automation_rules (organization_id, event_type) where enabled;
create trigger automation_rules_updated_at before update on public.automation_rules for each row execute function public.set_updated_at();
create trigger audit_integrations after insert or update or delete on public.integrations for each row execute function public.audit_row_change();
create trigger audit_automation_rules after insert or update or delete on public.automation_rules for each row execute function public.audit_row_change();

create table if not exists public.deliveries (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  event_id         uuid not null references public.domain_events(id) on delete cascade,
  event_type       text not null,           -- copied: domain_events is not client-readable
  rule_id          uuid references public.automation_rules(id) on delete set null,
  integration_id   uuid not null references public.integrations(id) on delete cascade,
  status           text not null default 'pending' check (status in ('pending','sending','sent','failed')),
  attempts         int not null default 0,
  next_attempt_at  timestamptz not null default now(),
  request_id       bigint,
  response_status  int,
  last_error       text,
  created_at       timestamptz not null default now(),
  sent_at          timestamptz,
  unique (event_id, rule_id)
);
create index if not exists deliveries_due_idx on public.deliveries (status, next_attempt_at);
create index if not exists deliveries_org_idx on public.deliveries (organization_id, created_at desc);

alter table public.integrations     enable row level security;
alter table public.automation_rules enable row level security;
alter table public.deliveries       enable row level security;
drop policy if exists integrations_select on public.integrations;
create policy integrations_select on public.integrations for select to authenticated
  using (public.has_permission(organization_id, 'integrations.manage') or public.has_permission(organization_id, 'automations.manage'));
drop policy if exists automation_rules_select on public.automation_rules;
create policy automation_rules_select on public.automation_rules for select to authenticated
  using (public.has_permission(organization_id, 'integrations.manage') or public.has_permission(organization_id, 'automations.manage'));
drop policy if exists deliveries_select on public.deliveries;
create policy deliveries_select on public.deliveries for select to authenticated
  using (public.has_permission(organization_id, 'integrations.manage') or public.has_permission(organization_id, 'automations.manage'));
revoke all on public.integrations, public.automation_rules, public.deliveries from anon, authenticated;
grant select on public.integrations, public.automation_rules, public.deliveries to authenticated;

-- Events a rule can listen to (kept in SQL so UI and validation agree).
create or replace function public.automation_event_types() returns text[] language sql immutable as $$
  select array['contact.created','appointment.booked','appointment.cancelled','appointment.rescheduled',
               'call_outcome.reported','transaction.verified','transaction.failed','transaction.refund',
               'transaction.chargeback','commissions.approved','commissions.paid','integration.test']
$$;

-- ---------------------------------------------------------------------
-- Fan-out: every new event → one delivery per matching enabled rule
-- ---------------------------------------------------------------------
create or replace function public._fan_out_event() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.event_type = 'integration.test' then
    insert into public.deliveries (organization_id, event_id, event_type, integration_id)
    select new.organization_id, new.id, new.event_type, i.id from public.integrations i
    where i.id = (new.payload->>'integration_id')::uuid and i.organization_id = new.organization_id;
    return new;
  end if;
  insert into public.deliveries (organization_id, event_id, event_type, rule_id, integration_id)
  select new.organization_id, new.id, new.event_type, r.id, r.integration_id
  from public.automation_rules r join public.integrations i on i.id = r.integration_id
  where r.organization_id = new.organization_id and r.enabled and i.status = 'active'
    and r.event_type = new.event_type
    and not exists (select 1 from jsonb_each_text(r.conditions) c where (new.payload->>c.key) is distinct from c.value)
  on conflict do nothing;
  return new;
end $$;
drop trigger if exists domain_events_fan_out on public.domain_events;
create trigger domain_events_fan_out after insert on public.domain_events for each row execute function public._fan_out_event();

-- Human-readable one-liner for chat destinations.
create or replace function public._event_text(e public.domain_events) returns text
language sql stable security definer set search_path = public as $$
  select '[' || coalesce((select name from public.organizations where id = e.organization_id), 'Sales OS') || '] ' ||
    case e.event_type
      when 'call_outcome.reported' then 'Call reported: ' || coalesce(replace(e.payload->>'outcome', '_', '-'), e.payload->>'attendance')
        || coalesce(' · contract ' || (e.payload->>'contract_value'), '') || coalesce(' · cash ' || nullif(e.payload->>'cash_collected', '0'), '')
      when 'transaction.verified' then 'Payment verified: ' || (e.payload->>'amount') || coalesce(' ' || (e.payload->>'currency'), '')
      when 'transaction.failed' then 'Payment marked failed: ' || (e.payload->>'amount')
      when 'transaction.refund' then 'Refund recorded: ' || (e.payload->>'amount')
      when 'transaction.chargeback' then 'Chargeback recorded: ' || (e.payload->>'amount')
      when 'appointment.booked' then 'New call booked'
      when 'appointment.cancelled' then 'Call cancelled'
      when 'appointment.rescheduled' then 'Call rescheduled'
      when 'contact.created' then 'New contact'
      when 'commissions.approved' then (e.payload->>'count') || ' commission(s) approved'
      when 'commissions.paid' then (e.payload->>'count') || ' commission(s) paid'
      when 'integration.test' then 'Test message — this integration works ✅'
      else e.event_type end
$$;

-- ---------------------------------------------------------------------
-- Dispatcher (run by pg_cron; also callable by the owner role for tests)
-- ---------------------------------------------------------------------
create or replace function public.dispatch_deliveries(p_limit int default 50) returns int
language plpgsql security definer set search_path = public as $$
declare d record; resp record; body jsonb; hdrs jsonb; ts text; n int := 0;
begin
  -- 1. collect responses of requests sent on earlier runs
  for d in select * from public.deliveries where status = 'sending' for update skip locked loop
    select * into resp from net._http_response where id = d.request_id;
    if resp.id is null then
      if d.next_attempt_at < now() - interval '10 minutes' then   -- response lost/expired
        update public.deliveries set status = case when d.attempts >= 5 then 'failed' else 'pending' end,
          last_error = 'No response', next_attempt_at = now() + make_interval(mins => power(2, d.attempts)::int) where id = d.id;
      end if;
    elsif resp.status_code between 200 and 299 then
      update public.deliveries set status = 'sent', response_status = resp.status_code, sent_at = now(), last_error = null where id = d.id;
    else
      update public.deliveries set status = case when d.attempts >= 5 then 'failed' else 'pending' end,
        response_status = resp.status_code,
        last_error = left(coalesce(resp.error_msg, case when resp.timed_out then 'Timed out' end, resp.content, 'HTTP ' || resp.status_code), 300),
        next_attempt_at = now() + make_interval(mins => power(2, d.attempts)::int)
      where id = d.id;
    end if;
  end loop;

  -- 2. send due deliveries
  for d in
    select dl.*, s.url, s.signing_secret, i.kind, i.status istatus, e.payload, e.created_at ecreated, e.organization_id eorg
    from public.deliveries dl
    join public.integrations i on i.id = dl.integration_id
    join private.integration_secrets s on s.integration_id = i.id
    join public.domain_events e on e.id = dl.event_id
    where dl.status = 'pending' and dl.next_attempt_at <= now()
    order by dl.next_attempt_at limit p_limit
    for update of dl skip locked
  loop
    if d.istatus <> 'active' then
      update public.deliveries set status = 'failed', last_error = 'Integration disabled' where id = d.id;
      continue;
    end if;
    ts := extract(epoch from now())::bigint::text;
    if d.kind = 'slack' then
      body := jsonb_build_object('text', public._event_text((select e from public.domain_events e where e.id = d.event_id)));
      hdrs := '{"Content-Type":"application/json"}';
    elsif d.kind = 'discord' then
      body := jsonb_build_object('content', public._event_text((select e from public.domain_events e where e.id = d.event_id)));
      hdrs := '{"Content-Type":"application/json"}';
    else
      body := jsonb_build_object('id', d.event_id, 'type', d.event_type, 'organization_id', d.eorg,
                                 'created_at', d.ecreated, 'data', d.payload);
      -- receiver verifies: hex(HMAC_SHA256(secret, timestamp + "." + raw_body))
      hdrs := jsonb_build_object('Content-Type', 'application/json', 'X-SalesOS-Event', d.event_type,
        'X-SalesOS-Delivery', d.id, 'X-SalesOS-Timestamp', ts,
        'X-SalesOS-Signature', 'sha256=' || encode(extensions.hmac(ts || '.' || body::text, d.signing_secret, 'sha256'), 'hex'));
    end if;
    update public.deliveries set status = 'sending', attempts = d.attempts + 1, next_attempt_at = now(),
      request_id = net.http_post(url := d.url, body := body, headers := hdrs, timeout_milliseconds := 5000)
    where id = d.id;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function public.dispatch_deliveries(int), public._fan_out_event(), public._event_text(public.domain_events)
  from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'salesos-dispatch';
    perform cron.schedule('salesos-dispatch', '* * * * *', 'select public.dispatch_deliveries()');
  end if;
end $$;

-- ---------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------
-- Returns the signing secret ONCE (webhooks verify with it); it is never readable again.
create or replace function public.create_integration(p_org uuid, p_kind text, p_name text, p_url text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare iid uuid; sec text := encode(extensions.gen_random_bytes(24), 'hex'); u text := trim(coalesce(p_url, ''));
begin
  perform public.require_perm(p_org, 'integrations.manage');
  if p_kind not in ('slack','discord','webhook') then raise exception 'Unknown integration type' using errcode = 'P0001'; end if;
  if char_length(trim(coalesce(p_name, ''))) not between 1 and 80 then raise exception 'Name must be 1–80 characters' using errcode = 'P0001'; end if;
  if char_length(u) > 500 or u !~ '^https://[^/\s]+\.[^/\s]+/\S*$' then raise exception 'Enter a valid https:// URL' using errcode = 'P0001'; end if;
  if p_kind = 'slack' and u !~ '^https://hooks\.slack\.com/' then raise exception 'Slack URLs start with https://hooks.slack.com/' using errcode = 'P0001'; end if;
  if p_kind = 'discord' and u !~ '^https://(discord|discordapp)\.com/api/webhooks/' then
    raise exception 'Discord URLs start with https://discord.com/api/webhooks/' using errcode = 'P0001';
  end if;
  if u ~* '^https://(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2[0-9]|3[01])\.|[^/]*\.internal|[^/]*\.local[:/])' then
    raise exception 'Private network addresses are not allowed' using errcode = 'P0001';
  end if;
  insert into public.integrations (organization_id, kind, name, url_hint, created_by)
  values (p_org, p_kind, trim(p_name), substring(u from '^https://([^/]+)') || ' …' || right(u, 4), auth.uid())
  returning id into iid;
  insert into private.integration_secrets (integration_id, url, signing_secret) values (iid, u, sec);
  return jsonb_build_object('id', iid, 'signing_secret', case when p_kind = 'webhook' then sec end);
end $$;

create or replace function public._integration_for_manage(p_id uuid) returns public.integrations
language plpgsql security definer set search_path = public as $$
declare i public.integrations;
begin
  select * into i from public.integrations where id = p_id;
  if i.id is null then raise exception 'Integration not found' using errcode = 'P0002'; end if;
  perform public.require_perm(i.organization_id, 'integrations.manage');
  return i;
end $$;
revoke execute on function public._integration_for_manage(uuid) from public, anon, authenticated;

create or replace function public.set_integration_status(p_id uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare i public.integrations := public._integration_for_manage(p_id);
begin
  if p_status not in ('active','disabled') then raise exception 'Unknown status' using errcode = 'P0001'; end if;
  update public.integrations set status = p_status where id = i.id;
end $$;

create or replace function public.delete_integration(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare i public.integrations := public._integration_for_manage(p_id);
begin
  delete from public.integrations where id = i.id;
end $$;

create or replace function public.test_integration(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare i public.integrations := public._integration_for_manage(p_id);
begin
  if i.status <> 'active' then raise exception 'Enable the integration first' using errcode = 'P0001'; end if;
  perform public.emit_event(i.organization_id, 'integration.test', 'integration', i.id,
    jsonb_build_object('integration_id', i.id), 'integration.test:' || gen_random_uuid());
end $$;

-- p_id null = create; otherwise update (version + 1)
create or replace function public.save_automation_rule(p_org uuid, p_id uuid, p_name text, p_event text, p_integration uuid,
  p_conditions jsonb default '{}', p_enabled boolean default true) returns uuid
language plpgsql security definer set search_path = public as $$
declare rid uuid;
begin
  perform public.require_perm(p_org, 'automations.manage');
  if char_length(trim(coalesce(p_name, ''))) not between 1 and 80 then raise exception 'Name must be 1–80 characters' using errcode = 'P0001'; end if;
  if p_event is null or p_event = 'integration.test' or not (p_event = any(public.automation_event_types())) then
    raise exception 'Unknown event' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.integrations where id = p_integration and organization_id = p_org) then
    raise exception 'Integration not found' using errcode = 'P0002';
  end if;
  if jsonb_typeof(coalesce(p_conditions, '{}')) <> 'object'
     or exists (select 1 from jsonb_each(coalesce(p_conditions, '{}')) c where jsonb_typeof(c.value) not in ('string','number','boolean')) then
    raise exception 'Conditions must be simple key = value pairs' using errcode = 'P0001';
  end if;
  if p_id is null then
    insert into public.automation_rules (organization_id, name, event_type, conditions, integration_id, enabled, created_by)
    values (p_org, trim(p_name), p_event, coalesce(p_conditions, '{}'), p_integration, coalesce(p_enabled, true), auth.uid())
    returning id into rid;
  else
    update public.automation_rules set name = trim(p_name), event_type = p_event, conditions = coalesce(p_conditions, '{}'),
      integration_id = p_integration, enabled = coalesce(p_enabled, true), version = version + 1
    where id = p_id and organization_id = p_org returning id into rid;
    if rid is null then raise exception 'Rule not found' using errcode = 'P0002'; end if;
  end if;
  return rid;
end $$;

create or replace function public.delete_automation_rule(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare org uuid;
begin
  select organization_id into org from public.automation_rules where id = p_id;
  if org is null then raise exception 'Rule not found' using errcode = 'P0002'; end if;
  perform public.require_perm(org, 'automations.manage');
  delete from public.automation_rules where id = p_id;
end $$;

-- Manual retry of a failed delivery
create or replace function public.retry_delivery(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare d public.deliveries;
begin
  select * into d from public.deliveries where id = p_id;
  if d.id is null then raise exception 'Delivery not found' using errcode = 'P0002'; end if;
  perform public.require_perm(d.organization_id, 'integrations.manage');
  if d.status <> 'failed' then raise exception 'Only failed deliveries can be retried' using errcode = 'P0001'; end if;
  update public.deliveries set status = 'pending', attempts = 0, next_attempt_at = now(), last_error = null where id = d.id;
end $$;

revoke execute on function public.create_integration(uuid, text, text, text), public.set_integration_status(uuid, text),
  public.delete_integration(uuid), public.test_integration(uuid),
  public.save_automation_rule(uuid, uuid, text, text, uuid, jsonb, boolean), public.delete_automation_rule(uuid),
  public.retry_delivery(uuid) from public, anon;
grant execute on function public.create_integration(uuid, text, text, text), public.set_integration_status(uuid, text),
  public.delete_integration(uuid), public.test_integration(uuid),
  public.save_automation_rule(uuid, uuid, text, text, uuid, jsonb, boolean), public.delete_automation_rule(uuid),
  public.retry_delivery(uuid), public.automation_event_types() to authenticated;
