-- =====================================================================
-- High-Ticket Sales OS — Calendars (Phase 2): rep availability,
-- round-robin calendars and public booking links.
-- Additive only. Safe to run once after 20261213000004_admin_only_orgs.sql.
--
-- * Each rep sets weekly hours in their own timezone (rep_schedules + availability_windows).
-- * A calendar belongs to one offer and pools closers. Free slots = the reps' hours
--   minus their existing calls (+ buffer), within min-notice / max-days-ahead.
-- * Booking from a calendar assigns the closer round-robin (least recently assigned
--   among those free at that time). The calendar row is locked while assigning.
-- * Public link (/book/<slug>): anonymous visitors see only start times (never which
--   rep) and can book; a contact is created or matched by email. Existing contact
--   data is never overwritten by an anonymous visitor.
-- =====================================================================

insert into public.permissions (key, description) values
  ('calendars.manage', 'Create and edit calendars and booking links; edit any rep''s availability')
on conflict (key) do nothing;
insert into public.role_permissions (role_key, permission_key) values
  ('super_admin','calendars.manage'),('business_owner','calendars.manage'),('sales_manager','calendars.manage')
on conflict do nothing;

-- ---------------------------------------------------------------------
-- Availability
-- ---------------------------------------------------------------------
create table if not exists public.rep_schedules (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id         uuid not null references auth.users(id) on delete cascade,
  timezone        text not null,
  updated_at      timestamptz not null default now(),
  primary key (organization_id, user_id)
);

create table if not exists public.availability_windows (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  user_id         uuid not null,
  weekday         smallint not null check (weekday between 0 and 6),   -- 0 = Sunday
  start_time      time not null,
  end_time        time not null,
  check (end_time > start_time),
  foreign key (organization_id, user_id) references public.rep_schedules(organization_id, user_id) on delete cascade
);
create index if not exists availability_windows_user_idx on public.availability_windows (organization_id, user_id, weekday);

-- ---------------------------------------------------------------------
-- Calendars
-- ---------------------------------------------------------------------
create table if not exists public.calendars (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null references public.organizations(id) on delete cascade,
  offer_id              uuid not null,
  name                  text not null check (char_length(name) between 1 and 80),
  slug                  text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{2,59}$'),
  description           text check (description is null or char_length(description) <= 1000),
  duration_minutes      int not null default 45 check (duration_minutes between 10 and 240),
  slot_interval_minutes int not null default 30 check (slot_interval_minutes between 5 and 240),
  buffer_minutes        int not null default 0  check (buffer_minutes between 0 and 120),
  min_notice_minutes    int not null default 240 check (min_notice_minutes between 0 and 20160),
  max_days_ahead        int not null default 21 check (max_days_ahead between 1 and 90),
  meeting_url           text check (meeting_url is null or meeting_url ~ '^https://'),
  is_public             boolean not null default false,
  active                boolean not null default true,
  created_by            uuid references auth.users(id),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, offer_id) references public.offers(organization_id, id) on delete cascade
);
create trigger calendars_updated_at before update on public.calendars for each row execute function public.set_updated_at();

create table if not exists public.calendar_members (
  organization_id  uuid not null,
  calendar_id      uuid not null,
  user_id          uuid not null references auth.users(id) on delete cascade,
  last_assigned_at timestamptz,
  primary key (calendar_id, user_id),
  foreign key (organization_id, calendar_id) references public.calendars(organization_id, id) on delete cascade
);

alter table public.appointments add column if not exists calendar_id uuid references public.calendars(id) on delete set null;
alter table public.appointments add column if not exists booked_via text not null default 'internal'
  check (booked_via in ('internal','calendar','public_link'));

-- ---------------------------------------------------------------------
-- RLS: reads only; all writes through RPCs
-- ---------------------------------------------------------------------
alter table public.rep_schedules        enable row level security;
alter table public.availability_windows enable row level security;
alter table public.calendars            enable row level security;
alter table public.calendar_members     enable row level security;

drop policy if exists rep_schedules_select on public.rep_schedules;
create policy rep_schedules_select on public.rep_schedules for select to authenticated
  using ((user_id = auth.uid() and public.is_org_member(organization_id)) or public.has_permission(organization_id, 'calendars.manage'));
drop policy if exists availability_windows_select on public.availability_windows;
create policy availability_windows_select on public.availability_windows for select to authenticated
  using ((user_id = auth.uid() and public.is_org_member(organization_id)) or public.has_permission(organization_id, 'calendars.manage'));
drop policy if exists calendars_select on public.calendars;
create policy calendars_select on public.calendars for select to authenticated
  using ((public.has_permission(organization_id, 'appointments.book') and public.can_access_offer(organization_id, offer_id))
         or public.has_permission(organization_id, 'calendars.manage'));
drop policy if exists calendar_members_select on public.calendar_members;
create policy calendar_members_select on public.calendar_members for select to authenticated
  using (public.has_permission(organization_id, 'appointments.book') or public.has_permission(organization_id, 'calendars.manage'));

revoke all on public.rep_schedules, public.availability_windows, public.calendars, public.calendar_members from anon, authenticated;
grant select on public.rep_schedules, public.availability_windows, public.calendars, public.calendar_members to authenticated;

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------
create or replace function public._is_closer(p_org uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.organization_memberships m join public.role_permissions rp on rp.role_key = m.role_key
                 where m.organization_id = p_org and m.user_id = p_user and m.status = 'active'
                   and rp.permission_key = 'call_outcomes.report')
$$;
revoke execute on function public._is_closer(uuid, uuid) from public, anon, authenticated;

-- a given user (not the caller) can work an offer: manager rank, or explicit offer access
create or replace function public._user_can_access_offer(p_org uuid, p_user uuid, p_offer uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.organization_memberships m where m.organization_id = p_org and m.user_id = p_user
                   and m.status = 'active' and public.role_rank(m.role_key) >= 60)
      or exists (select 1 from public.offer_access a where a.organization_id = p_org and a.offer_id = p_offer and a.user_id = p_user)
$$;
revoke execute on function public._user_can_access_offer(uuid, uuid, uuid) from public, anon, authenticated;

-- Free (start, closer) pairs of a calendar in [p_from, p_to).
create or replace function public._calendar_free_slots(p_cal uuid, p_from timestamptz, p_to timestamptz)
returns table (starts_at timestamptz, user_id uuid)
language sql stable security definer set search_path = public as $$
  with c as (select * from public.calendars where id = p_cal and active),
  lo as (select greatest(p_from, now() + make_interval(mins => c.min_notice_minutes)) v from c),
  hi as (select least(p_to, now() + make_interval(days => c.max_days_ahead)) v from c)
  select distinct s.starts_at, m.user_id
  from c
  join public.calendar_members m on m.calendar_id = c.id
  join public.rep_schedules rs on rs.organization_id = c.organization_id and rs.user_id = m.user_id
  cross join lo cross join hi
  cross join lateral generate_series(((lo.v at time zone rs.timezone)::date - 1)::timestamp,
                                     ((hi.v at time zone rs.timezone)::date + 1)::timestamp, interval '1 day') d
  join public.availability_windows w on w.organization_id = c.organization_id and w.user_id = m.user_id
       and w.weekday = extract(dow from d)::int
  cross join lateral generate_series(d + w.start_time, d + w.end_time - make_interval(mins => c.duration_minutes),
                                     make_interval(mins => c.slot_interval_minutes)) lt
  cross join lateral (select lt at time zone rs.timezone as starts_at) s
  where s.starts_at >= lo.v and s.starts_at < hi.v
    and public._is_closer(c.organization_id, m.user_id)
    and public._user_can_access_offer(c.organization_id, m.user_id, c.offer_id)
    and not exists (
      select 1 from public.appointments a
      where a.closer_id = m.user_id and a.status in ('scheduled','reported')
        and tstzrange(a.starts_at - make_interval(mins => c.buffer_minutes), a.ends_at + make_interval(mins => c.buffer_minutes), '[)')
            && tstzrange(s.starts_at, s.starts_at + make_interval(mins => c.duration_minutes), '[)'))
$$;
revoke execute on function public._calendar_free_slots(uuid, timestamptz, timestamptz) from public, anon, authenticated;

-- Pick the closer round-robin for a slot and insert the appointment. Caller has
-- already resolved the contact and checked access. Locks the calendar row.
create or replace function public._calendar_book(p_cal uuid, p_contact uuid, p_starts_at timestamptz, p_via text, p_notes text)
returns uuid language plpgsql security definer set search_path = public as $$
declare cal public.calendars; ct public.contacts; o public.opportunities; closer uuid; setter uuid; aid uuid; kind_now text; my_role text;
begin
  select * into cal from public.calendars where id = p_cal and active for update;
  if cal.id is null then raise exception 'Calendar not found' using errcode = 'P0002'; end if;
  select * into ct from public.contacts where id = p_contact and organization_id = cal.organization_id;
  if ct.id is null then raise exception 'Contact not found' using errcode = 'P0002'; end if;

  select f.user_id into closer
    from public._calendar_free_slots(cal.id, p_starts_at, p_starts_at + interval '1 second') f
    join public.calendar_members m on m.calendar_id = cal.id and m.user_id = f.user_id
   where f.starts_at = p_starts_at
   order by m.last_assigned_at nulls first, random() limit 1;
  if closer is null then raise exception 'That time is no longer available. Pick another slot.' using errcode = 'P0001'; end if;

  my_role := case when auth.uid() is null then null else public.current_role_in(cal.organization_id) end;
  setter := coalesce(ct.setter_id, case when my_role in ('setter','sdr') then auth.uid() end);

  select * into o from public.opportunities where contact_id = ct.id and offer_id = cal.offer_id and status = 'open'
    order by created_at desc limit 1 for update;
  if o.id is null then
    insert into public.opportunities (organization_id, offer_id, contact_id, pipeline_id, stage_id, setter_id, closer_id)
    select cal.organization_id, cal.offer_id, ct.id, p.id, public.stage_by_kind(p.id, 'new'), setter, closer
      from public.pipelines p where p.offer_id = cal.offer_id and p.is_default
    returning * into o;
  end if;

  begin
    insert into public.appointments (organization_id, offer_id, contact_id, opportunity_id, closer_id, setter_id,
      starts_at, ends_at, meeting_url, notes, created_by, calendar_id, booked_via)
    values (cal.organization_id, cal.offer_id, ct.id, o.id, closer, setter, p_starts_at,
      p_starts_at + make_interval(mins => cal.duration_minutes), cal.meeting_url,
      nullif(trim(left(coalesce(p_notes, ''), 2000)), ''), auth.uid(), cal.id, p_via)
    returning id into aid;
  exception when exclusion_violation then
    raise exception 'That time is no longer available. Pick another slot.' using errcode = 'P0001';
  end;

  update public.calendar_members set last_assigned_at = now() where calendar_id = cal.id and user_id = closer;
  update public.contacts set closer_id = closer, setter_id = coalesce(setter_id, setter) where id = ct.id;
  update public.opportunities set closer_id = closer, setter_id = coalesce(setter_id, setter) where id = o.id;
  select s.kind into kind_now from public.pipeline_stages s where s.id = o.stage_id;
  if kind_now in ('new','contacted','qualified','follow_up','no_show') then
    perform public._set_opportunity_stage(o.id, public.stage_by_kind(o.pipeline_id, 'booked'), 'booking');
  end if;
  perform public.log_activity(cal.organization_id, ct.id, 'appointment.booked',
    'Call booked via ' || cal.name || ' for ' || to_char(p_starts_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC',
    jsonb_build_object('appointment_id', aid, 'calendar_id', cal.id, 'via', p_via));
  perform public.emit_event(cal.organization_id, 'appointment.booked', 'appointment', aid,
    jsonb_build_object('closer_id', closer, 'starts_at', p_starts_at, 'calendar_id', cal.id, 'via', p_via), 'appointment.booked:' || aid);
  return aid;
end $$;
revoke execute on function public._calendar_book(uuid, uuid, timestamptz, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- RPC: availability
-- p_windows: [{"weekday":1,"start":"09:00","end":"17:00"}, ...]
-- ---------------------------------------------------------------------
create or replace function public.set_availability(p_org uuid, p_user uuid, p_timezone text, p_windows jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare w jsonb; a time; b time; d int;
begin
  if auth.uid() is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if p_user = auth.uid() then
    if not public._is_closer(p_org, p_user) and not public.has_permission(p_org, 'calendars.manage') then
      raise exception 'You don''t have permission to do that.' using errcode = '42501';
    end if;
  else
    perform public.require_perm(p_org, 'calendars.manage');
    if not public._is_closer(p_org, p_user) then
      raise exception 'Only members who run sales calls have availability' using errcode = 'P0001';
    end if;
  end if;
  if not exists (select 1 from pg_timezone_names where name = p_timezone) then
    raise exception 'Unknown timezone' using errcode = 'P0001';
  end if;
  if jsonb_typeof(coalesce(p_windows, '[]')) <> 'array' or jsonb_array_length(coalesce(p_windows, '[]')) > 70 then
    raise exception 'Invalid availability' using errcode = 'P0001';
  end if;

  insert into public.rep_schedules (organization_id, user_id, timezone) values (p_org, p_user, p_timezone)
  on conflict (organization_id, user_id) do update set timezone = excluded.timezone, updated_at = now();
  delete from public.availability_windows where organization_id = p_org and user_id = p_user;
  for w in select * from jsonb_array_elements(coalesce(p_windows, '[]')) loop
    begin
      d := (w->>'weekday')::int; a := (w->>'start')::time; b := (w->>'end')::time;
    exception when others then
      raise exception 'Invalid time range' using errcode = 'P0001';
    end;
    if d is null or d not between 0 and 6 or a is null or b is null or b <= a then
      raise exception 'Each range needs a day and an end after its start' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.availability_windows x where x.organization_id = p_org and x.user_id = p_user
               and x.weekday = d and x.start_time < b and a < x.end_time) then
      raise exception 'Time ranges on the same day overlap' using errcode = 'P0001';
    end if;
    insert into public.availability_windows (organization_id, user_id, weekday, start_time, end_time) values (p_org, p_user, d, a, b);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- RPC: calendars CRUD
-- ---------------------------------------------------------------------
create or replace function public.save_calendar(
  p_org uuid, p_id uuid, p_offer uuid, p_name text, p_slug text, p_duration int, p_interval int, p_buffer int,
  p_min_notice int, p_max_days int, p_meeting_url text, p_description text, p_public boolean, p_active boolean, p_members uuid[])
returns uuid language plpgsql security definer set search_path = public as $$
declare cid uuid; u uuid; slug_n text := lower(trim(coalesce(p_slug, '')));
begin
  perform public.require_perm(p_org, 'calendars.manage');
  if not exists (select 1 from public.offers where id = p_offer and organization_id = p_org and status = 'active') then
    raise exception 'Choose an active offer' using errcode = 'P0001';
  end if;
  if slug_n !~ '^[a-z0-9][a-z0-9-]{2,59}$' then
    raise exception 'Link must be 3–60 lowercase letters, numbers or dashes' using errcode = 'P0001';
  end if;
  if coalesce(array_length(p_members, 1), 0) = 0 then raise exception 'Add at least one closer' using errcode = 'P0001'; end if;
  foreach u in array p_members loop
    if not public._is_closer(p_org, u) then raise exception 'Every member must be able to run sales calls' using errcode = 'P0001'; end if;
    if not public._user_can_access_offer(p_org, u, p_offer) then
      raise exception 'Every member needs access to this offer (Team Management)' using errcode = 'P0001';
    end if;
  end loop;

  begin
    if p_id is null then
      insert into public.calendars (organization_id, offer_id, name, slug, duration_minutes, slot_interval_minutes, buffer_minutes,
        min_notice_minutes, max_days_ahead, meeting_url, description, is_public, active, created_by)
      values (p_org, p_offer, trim(p_name), slug_n, p_duration, p_interval, p_buffer, p_min_notice, p_max_days,
        nullif(trim(p_meeting_url), ''), nullif(trim(p_description), ''), coalesce(p_public, false), coalesce(p_active, true), auth.uid())
      returning id into cid;
    else
      update public.calendars set offer_id = p_offer, name = trim(p_name), slug = slug_n, duration_minutes = p_duration,
        slot_interval_minutes = p_interval, buffer_minutes = p_buffer, min_notice_minutes = p_min_notice, max_days_ahead = p_max_days,
        meeting_url = nullif(trim(p_meeting_url), ''), description = nullif(trim(p_description), ''),
        is_public = coalesce(p_public, false), active = coalesce(p_active, true)
      where id = p_id and organization_id = p_org returning id into cid;
      if cid is null then raise exception 'Calendar not found' using errcode = 'P0002'; end if;
    end if;
  exception
    when unique_violation then raise exception 'That link is already taken' using errcode = 'P0001';
    when check_violation then raise exception 'Check the calendar settings (name, durations, https meeting link)' using errcode = 'P0001';
  end;

  delete from public.calendar_members where calendar_id = cid and user_id <> all (p_members);
  insert into public.calendar_members (organization_id, calendar_id, user_id)
  select p_org, cid, x from unnest(p_members) x on conflict do nothing;
  return cid;
end $$;

create or replace function public.delete_calendar(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare org uuid;
begin
  select organization_id into org from public.calendars where id = p_id;
  if org is null then raise exception 'Calendar not found' using errcode = 'P0002'; end if;
  perform public.require_perm(org, 'calendars.manage');
  delete from public.calendars where id = p_id;
end $$;

-- ---------------------------------------------------------------------
-- RPC: in-app booking from a calendar (setters, closers, managers)
-- ---------------------------------------------------------------------
create or replace function public.calendar_slots(p_cal uuid, p_from timestamptz, p_to timestamptz)
returns table (starts_at timestamptz, closers int)
language plpgsql stable security definer set search_path = public as $$
declare org uuid;
begin
  select organization_id into org from public.calendars where id = p_cal;
  if org is null or not (public.has_permission(org, 'calendars.manage')
       or (public.has_permission(org, 'appointments.book') and public.can_access_offer(org, (select offer_id from public.calendars where id = p_cal)))) then
    raise exception 'Calendar not found' using errcode = 'P0002';
  end if;
  return query select f.starts_at, count(*)::int from public._calendar_free_slots(p_cal, p_from, least(p_to, p_from + interval '31 days')) f
    group by f.starts_at order by f.starts_at;
end $$;

create or replace function public.book_from_calendar(p_cal uuid, p_contact uuid, p_starts_at timestamptz, p_notes text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare cal public.calendars; c public.contacts;
begin
  select * into cal from public.calendars where id = p_cal;
  if cal.id is null then raise exception 'Calendar not found' using errcode = 'P0002'; end if;
  perform public.require_perm(cal.organization_id, 'appointments.book');
  if not public.can_access_offer(cal.organization_id, cal.offer_id) then raise exception 'Calendar not found' using errcode = 'P0002'; end if;
  select * into c from public.contacts where id = p_contact and organization_id = cal.organization_id;
  if c.id is null or not public.can_see_assigned(c.organization_id, c.offer_id, 'contacts.read_all', c.owner_id, c.setter_id, c.closer_id) then
    raise exception 'Contact not found' using errcode = 'P0002';
  end if;
  return public._calendar_book(cal.id, c.id, p_starts_at, 'calendar', p_notes);
end $$;

-- ---------------------------------------------------------------------
-- RPC: public booking link (anon). Exposes start times only.
-- ---------------------------------------------------------------------
create or replace function public.public_calendar(p_slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('name', c.name, 'description', c.description, 'duration_minutes', c.duration_minutes,
                            'organization', o.name, 'offer', f.name, 'max_days_ahead', c.max_days_ahead)
  from public.calendars c join public.organizations o on o.id = c.organization_id join public.offers f on f.id = c.offer_id
  where c.slug = lower(p_slug) and c.is_public and c.active
$$;

create or replace function public.public_calendar_slots(p_slug text, p_from timestamptz, p_to timestamptz)
returns setof timestamptz language sql stable security definer set search_path = public as $$
  select distinct f.starts_at
  from public.calendars c, public._calendar_free_slots(c.id, p_from, least(p_to, p_from + interval '15 days')) f
  where c.slug = lower(p_slug) and c.is_public and c.active
  order by 1
$$;

create or replace function public.public_book(p_slug text, p_starts_at timestamptz, p_name text, p_email text,
  p_phone text default null, p_notes text default null, p_timezone text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare cal public.calendars; email_n citext := nullif(lower(trim(p_email)), ''); phone_n text := public.normalize_phone(p_phone);
  cid uuid; pid uuid; aid uuid; a public.appointments; is_new boolean := false;
begin
  select * into cal from public.calendars where slug = lower(p_slug) and is_public and active;
  if cal.id is null then raise exception 'This booking link is not available' using errcode = 'P0002'; end if;
  if char_length(trim(coalesce(p_name, ''))) not between 1 and 160 then raise exception 'Please enter your name' using errcode = 'P0001'; end if;
  if email_n is null or email_n !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(email_n) > 254 then
    raise exception 'Please enter a valid email' using errcode = 'P0001';
  end if;
  if phone_n is not null and phone_n !~ '^\+?[0-9]{6,16}$' then raise exception 'Please enter a valid phone number' using errcode = 'P0001'; end if;
  if p_timezone is not null and not exists (select 1 from pg_timezone_names where name = p_timezone) then p_timezone := null; end if;

  -- abuse limits
  if (select count(*) from public.appointments ap join public.contacts ct on ct.id = ap.contact_id
      where ap.calendar_id = cal.id and ct.email = email_n and ap.status = 'scheduled' and ap.starts_at > now()) >= 1 then
    raise exception 'You already have an upcoming call booked. Check your email or contact us to change it.' using errcode = 'P0001';
  end if;
  if (select count(*) from public.appointments where calendar_id = cal.id and booked_via = 'public_link'
      and created_at > now() - interval '1 hour') >= 60 then
    raise exception 'Booking is temporarily unavailable. Please try again later.' using errcode = 'P0001';
  end if;

  select id into cid from public.contacts where organization_id = cal.organization_id and email = email_n;
  if cid is null then
    is_new := true;
    insert into public.contacts (organization_id, offer_id, full_name, email, phone, timezone, tags)
    values (cal.organization_id, cal.offer_id, trim(p_name), email_n, phone_n, p_timezone, array['booking-link'])
    returning id into cid;
    select id into pid from public.pipelines where offer_id = cal.offer_id and is_default;
    insert into public.opportunities (organization_id, offer_id, contact_id, pipeline_id, stage_id)
    values (cal.organization_id, cal.offer_id, cid, pid, public.stage_by_kind(pid, 'new'));
    insert into public.contact_attributions (organization_id, contact_id, touch_type, channel, funnel, source_system)
    values (cal.organization_id, cid, 'first', 'booking_link', cal.slug, 'booking_link');
    perform public.log_activity(cal.organization_id, cid, 'contact.created', 'Contact created from booking link ' || cal.name);
    perform public.emit_event(cal.organization_id, 'contact.created', 'contact', cid,
      jsonb_build_object('offer_id', cal.offer_id, 'source', 'booking_link'), 'contact.created:' || cid);
  end if;

  aid := public._calendar_book(cal.id, cid, p_starts_at, 'public_link', p_notes);
  select * into a from public.appointments where id = aid;
  return jsonb_build_object('starts_at', a.starts_at, 'ends_at', a.ends_at, 'meeting_url', a.meeting_url, 'new_contact', is_new);
end $$;

revoke execute on function
  public.set_availability(uuid, uuid, text, jsonb),
  public.save_calendar(uuid, uuid, uuid, text, text, int, int, int, int, int, text, text, boolean, boolean, uuid[]),
  public.delete_calendar(uuid), public.calendar_slots(uuid, timestamptz, timestamptz),
  public.book_from_calendar(uuid, uuid, timestamptz, text),
  public.public_calendar(text), public.public_calendar_slots(text, timestamptz, timestamptz),
  public.public_book(text, timestamptz, text, text, text, text, text)
  from public, anon;
grant execute on function
  public.set_availability(uuid, uuid, text, jsonb),
  public.save_calendar(uuid, uuid, uuid, text, text, int, int, int, int, int, text, text, boolean, boolean, uuid[]),
  public.delete_calendar(uuid), public.calendar_slots(uuid, timestamptz, timestamptz),
  public.book_from_calendar(uuid, uuid, timestamptz, text)
  to authenticated;
grant execute on function
  public.public_calendar(text), public.public_calendar_slots(text, timestamptz, timestamptz),
  public.public_book(text, timestamptz, text, text, text, text, text)
  to anon, authenticated;
