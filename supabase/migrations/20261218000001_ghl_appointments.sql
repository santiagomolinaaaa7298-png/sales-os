-- =====================================================================
-- GHL booking: setters open the org's GoHighLevel booking link from the CRM
-- with ?utm_content=set-<ref>; a GHL workflow posts appointment events to the
-- existing lead-source webhook; ingest_lead now also creates/updates/cancels
-- the appointment (closer = GHL assigned user by email, setter = ref code).
-- =====================================================================

alter table public.appointments drop constraint if exists appointments_booked_via_check;
alter table public.appointments add constraint appointments_booked_via_check
  check (booked_via in ('internal','calendar','public_link','ghl'));
alter table public.inbound_leads add column if not exists appointment_id uuid references public.appointments(id) on delete set null;
alter table public.inbound_leads add column if not exists appointment_note text;

-- External (GHL) booking links shown to setters
create table if not exists public.external_booking_links (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name            text not null check (char_length(name) between 1 and 80),
  url             text not null check (url ~ '^https://[^\s]+$' and char_length(url) <= 600),
  created_at      timestamptz not null default now()
);
alter table public.external_booking_links enable row level security;
create policy external_booking_links_read on public.external_booking_links for select to authenticated
  using (public.is_org_member(organization_id));
revoke all on public.external_booking_links from anon, authenticated;
grant select on public.external_booking_links to authenticated;

create or replace function public.save_external_booking_link(p_org uuid, p_name text, p_url text)
returns uuid language plpgsql security definer set search_path = public as $$
declare i uuid;
begin
  perform public.require_perm(p_org, 'calendars.manage');
  if trim(coalesce(p_url, '')) !~ '^https://[^\s]+$' then raise exception 'El link debe empezar con https://' using errcode = 'P0001'; end if;
  insert into public.external_booking_links (organization_id, name, url)
  values (p_org, left(coalesce(nullif(trim(p_name), ''), 'Agenda GHL'), 80), trim(p_url)) returning id into i;
  return i;
end $$;

create or replace function public.delete_external_booking_link(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare o uuid;
begin
  select organization_id into o from public.external_booking_links where id = p_id;
  if o is null then raise exception 'Link not found' using errcode = 'P0002'; end if;
  perform public.require_perm(o, 'calendars.manage');
  delete from public.external_booking_links where id = p_id;
end $$;

-- GHL appointment id → CRM appointment
create table if not exists public.lead_source_appointments (
  source_id      uuid not null references public.lead_sources(id) on delete cascade,
  external_id    text not null,
  appointment_id uuid not null references public.appointments(id) on delete cascade,
  primary key (source_id, external_id)
);
alter table public.lead_source_appointments enable row level security;
revoke all on public.lead_source_appointments from anon, authenticated;

-- Parse GHL times: with offset → as is; without → in the given timezone.
create or replace function public._ghl_time(t text, tz text) returns timestamptz
language plpgsql stable as $$
begin
  if t is null then return null; end if;
  if t ~ '^\d{10,13}$' then return to_timestamp(case when length(t) = 13 then t::numeric / 1000 else t::numeric end); end if;
  if t ~ '(Z|[+-]\d\d:?\d\d)$' then return t::timestamptz; end if;
  if tz is null or not exists (select 1 from pg_timezone_names where name = tz) then tz := 'UTC'; end if;
  return (t::timestamp) at time zone tz;
exception when others then return null;
end $$;

-- Appointment part of a GHL payload. Returns {appointment_id, note}.
create or replace function public._ingest_ghl_appointment(src public.lead_sources, p jsonb, cid uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  ext text; st timestamptz; en timestamptz; tz text; stat text; cemail text; closer uuid; setter uuid; ref text;
  c public.contacts; o public.opportunities; a public.appointments; aid uuid; kind_now text; mins int;
begin
  tz   := public._lead_pick(p, 'calendar.selectedTimezone', 'calendar.timezone', 'appointment.timezone', 'timezone', 'contact.timezone');
  st   := public._ghl_time(public._lead_pick(p, 'calendar.startTime', 'appointment.startTime', 'appointment.start_time',
            'startTime', 'start_time', 'appointment_start_time'), tz);
  if st is null then return null; end if;   -- not an appointment payload
  en   := public._ghl_time(public._lead_pick(p, 'calendar.endTime', 'appointment.endTime', 'appointment.end_time',
            'endTime', 'end_time', 'appointment_end_time'), tz);
  if en is null or en <= st or en - st > interval '8 hours' then en := st + interval '60 minutes'; end if;
  ext  := public._lead_pick(p, 'calendar.appointmentId', 'calendar.appointment_id', 'appointment.id', 'appointmentId', 'appointment_id', 'calendar.eventId');
  stat := lower(coalesce(public._lead_pick(p, 'calendar.appoinmentStatus', 'calendar.appointmentStatus', 'calendar.status',
            'appointment.appointmentStatus', 'appointment.status', 'appointmentStatus', 'appointment_status'), 'booked'));
  cemail := lower(public._lead_pick(p, 'user.email', 'calendar.assignedUser.email', 'assignedUser.email', 'assigned_user.email',
            'appointment.assignedUser.email', 'assigned_user_email', 'closer_email'));
  ref  := lower(public._lead_pick(p, 'utm_content', 'contact.utm_content', 'attributionSource.utmContent',
            'contact.attributionSource.utmContent', 'lastAttributionSource.utmContent', 'contact.lastAttributionSource.utmContent', 'setter_ref'));
  ref  := regexp_replace(coalesce(ref, ''), '^set-', '');

  select * into c from public.contacts where id = cid;

  if ext is not null then
    select ap.* into a from public.lead_source_appointments l join public.appointments ap on ap.id = l.appointment_id
     where l.source_id = src.id and l.external_id = ext;
  end if;
  if a.id is null then
    select * into a from public.appointments where contact_id = cid and starts_at = st and status = 'scheduled' limit 1;
  end if;

  -- cancellations
  if stat ~ '(cancel|invalid|deleted)' then
    if a.id is not null and a.status = 'scheduled' then
      update public.appointments set status = 'cancelled', cancel_reason = 'Cancelada en GHL' where id = a.id;
      perform public.log_activity(a.organization_id, a.contact_id, 'appointment.cancelled', 'Call cancelled in GHL', jsonb_build_object('appointment_id', a.id));
      perform public.emit_event(a.organization_id, 'appointment.cancelled', 'appointment', a.id, '{}', 'appointment.cancelled:' || a.id);
      return jsonb_build_object('appointment_id', a.id, 'note', 'cita cancelada');
    end if;
    return jsonb_build_object('note', 'cancelación sin cita activa');
  end if;
  if stat ~ '(noshow|no_show|showed)' then
    return jsonb_build_object('appointment_id', a.id, 'note', 'estado ' || stat || ' ignorado (se reporta en el CRM)');
  end if;

  -- closer: GHL assigned user by email → active member who runs calls
  if cemail is not null then
    select m.user_id into closer from public.organization_memberships m
      join public.profiles pr on pr.id = m.user_id
      join public.role_permissions rp on rp.role_key = m.role_key and rp.permission_key = 'call_outcomes.report'
     where m.organization_id = src.organization_id and m.status = 'active' and lower(pr.email) = cemail limit 1;
  end if;

  -- existing → reschedule in place
  if a.id is not null then
    if a.status <> 'scheduled' then return jsonb_build_object('appointment_id', a.id, 'note', 'cita ya reportada; sin cambios'); end if;
    begin
      update public.appointments set starts_at = st, ends_at = en, closer_id = coalesce(closer, closer_id) where id = a.id;
    exception when exclusion_violation then
      return jsonb_build_object('appointment_id', a.id, 'note', 'el closer ya tiene otra llamada a esa hora');
    end;
    if a.starts_at <> st then
      perform public.log_activity(a.organization_id, a.contact_id, 'appointment.rescheduled',
        'Call rescheduled in GHL to ' || to_char(st at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC', jsonb_build_object('appointment_id', a.id));
    end if;
    aid := a.id;
  else
    if closer is null then
      return jsonb_build_object('note', coalesce('closer no encontrado: ' || cemail, 'GHL no envió el usuario asignado (closer)'));
    end if;
    if ref <> '' then
      select r.user_id into setter from public.booking_refs r
        join public.organization_memberships m on m.organization_id = r.organization_id and m.user_id = r.user_id and m.status = 'active'
       where r.code = ref and r.organization_id = src.organization_id;
    end if;
    setter := coalesce(setter, c.setter_id);
    select * into o from public.opportunities where contact_id = cid and offer_id = c.offer_id and status = 'open'
      order by created_at desc limit 1 for update;
    if o.id is null then
      insert into public.opportunities (organization_id, offer_id, contact_id, pipeline_id, stage_id, setter_id, closer_id)
      select c.organization_id, c.offer_id, cid, pl.id, public.stage_by_kind(pl.id, 'new'), setter, closer
        from public.pipelines pl where pl.offer_id = c.offer_id and pl.is_default
      returning * into o;
    end if;
    begin
      insert into public.appointments (organization_id, offer_id, contact_id, opportunity_id, closer_id, setter_id,
        starts_at, ends_at, meeting_url, booked_via)
      values (c.organization_id, c.offer_id, cid, o.id, closer, setter, st, en,
        (select u from (select public._lead_pick(p, 'calendar.meetingLink', 'calendar.address', 'appointment.meetingLink', 'meeting_url') u) x where u ~ '^https?://'),
        'ghl')
      returning id into aid;
    exception when exclusion_violation then
      return jsonb_build_object('note', 'el closer ya tiene otra llamada a esa hora');
    end;
    update public.contacts set closer_id = closer, setter_id = coalesce(setter_id, setter) where id = cid;
    update public.opportunities set closer_id = closer, setter_id = coalesce(setter_id, setter) where id = o.id;
    select s.kind into kind_now from public.pipeline_stages s where s.id = o.stage_id;
    if kind_now in ('new','contacted','qualified','follow_up','no_show') then
      perform public._set_opportunity_stage(o.id, public.stage_by_kind(o.pipeline_id, 'booked'), 'booking');
    end if;
    perform public.log_activity(c.organization_id, cid, 'appointment.booked',
      'Call booked in GHL for ' || to_char(st at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC', jsonb_build_object('appointment_id', aid));
    perform public.emit_event(c.organization_id, 'appointment.booked', 'appointment', aid,
      jsonb_build_object('closer_id', closer, 'starts_at', st), 'appointment.booked:' || aid);
  end if;

  if ext is not null then
    insert into public.lead_source_appointments (source_id, external_id, appointment_id) values (src.id, left(ext, 200), aid)
    on conflict (source_id, external_id) do update set appointment_id = excluded.appointment_id;
  end if;
  return jsonb_build_object('appointment_id', aid,
    'note', case when a.id is not null then 'cita actualizada' else 'cita creada' end
      || case when setter is not null and a.id is null then ' · set acreditado' else '' end);
end $$;
revoke execute on function public._ingest_ghl_appointment(public.lead_sources, jsonb, uuid) from public, anon, authenticated;

-- ingest_lead: contact part unchanged (renamed), then the appointment part.
alter function public.ingest_lead(text, jsonb) rename to _ingest_lead_contact;
revoke execute on function public._ingest_lead_contact(text, jsonb) from public, anon, authenticated;

create or replace function public.ingest_lead(p_token text, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb; src public.lead_sources; p jsonb := coalesce(p_payload, '{}'::jsonb); ap jsonb; lid bigint;
begin
  r := public._ingest_lead_contact(p_token, p_payload);
  if not coalesce((r->>'ok')::boolean, false) then return r; end if;
  select s.* into src from private.lead_source_tokens t join public.lead_sources s on s.id = t.source_id
   where t.token_hash = extensions.digest(coalesce(p_token, ''), 'sha256');
  if jsonb_typeof(p) <> 'object' then return r; end if;
  if jsonb_typeof(p->'customData') = 'object' then p := (p->'customData') || p; end if;
  ap := public._ingest_ghl_appointment(src, p, (r->>'contact_id')::uuid);
  if ap is null then return r; end if;
  select id into lid from public.inbound_leads where source_id = src.id order by id desc limit 1;
  update public.inbound_leads set appointment_id = (ap->>'appointment_id')::uuid, appointment_note = ap->>'note' where id = lid;
  return r || jsonb_build_object('appointment_id', ap->'appointment_id', 'appointment', ap->>'note');
end $$;

revoke execute on function public.ingest_lead(text, jsonb), public.save_external_booking_link(uuid, text, text),
  public.delete_external_booking_link(uuid) from public, anon;
grant execute on function public.ingest_lead(text, jsonb) to anon, authenticated;
grant execute on function public.save_external_booking_link(uuid, text, text), public.delete_external_booking_link(uuid) to authenticated;
