-- Per-setter booking links: /book/<slug>?ref=<code>. A booking made through a
-- setter's link credits that setter (appointment, deal, and the contact if it
-- had no setter yet). Codes are random, one per member per organization.

create table public.booking_refs (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id         uuid not null references auth.users(id) on delete cascade,
  code            text not null unique check (code ~ '^[a-z0-9]{8}$'),
  created_at      timestamptz not null default now(),
  primary key (organization_id, user_id)
);
alter table public.booking_refs enable row level security;
create policy booking_refs_read on public.booking_refs for select to authenticated
  using (user_id = auth.uid() or public.has_permission(organization_id, 'calendars.manage'));
revoke all on public.booking_refs from anon, authenticated;
grant select on public.booking_refs to authenticated;

create or replace function public.my_booking_ref(p_org uuid)
returns text language plpgsql security definer set search_path = public as $$
declare c text;
begin
  if not public.is_org_member(p_org) then raise exception 'Not a member of this organization' using errcode = '42501'; end if;
  if public.current_role_in(p_org) not in ('setter','sdr') and not public.has_permission(p_org, 'calendars.manage') then
    raise exception 'Only setters have personal booking links' using errcode = '42501';
  end if;
  select code into c from public.booking_refs where organization_id = p_org and user_id = auth.uid();
  if c is null then
    loop
      c := substr(translate(encode(extensions.gen_random_bytes(12), 'base64'), '+/=ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'xyz' || 'abcdefghijklmnopqrstuvwxyz'), 1, 8);
      exit when c ~ '^[a-z0-9]{8}$' and not exists (select 1 from public.booking_refs where code = c);
    end loop;
    insert into public.booking_refs (organization_id, user_id, code) values (p_org, auth.uid(), c);
  end if;
  return c;
end $$;

-- Resolve a ref for a calendar: active setter/sdr of that org with access to the offer.
create or replace function public._setter_from_ref(p_cal public.calendars, p_ref text)
returns uuid language sql stable security definer set search_path = public as $$
  select r.user_id from public.booking_refs r
  join public.organization_memberships m on m.organization_id = r.organization_id and m.user_id = r.user_id and m.status = 'active'
  where r.code = lower(trim(p_ref)) and r.organization_id = p_cal.organization_id
    and public._user_can_access_offer(p_cal.organization_id, r.user_id, p_cal.offer_id)
$$;
revoke execute on function public._setter_from_ref(public.calendars, text) from public, anon, authenticated;

create or replace function public.public_book_ref(p_slug text, p_starts_at timestamptz, p_name text, p_email text,
  p_phone text default null, p_notes text default null, p_timezone text default null, p_ref text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb; cal public.calendars; setter uuid; a public.appointments;
begin
  r := public.public_book(p_slug, p_starts_at, p_name, p_email, p_phone, p_notes, p_timezone);
  if nullif(trim(coalesce(p_ref, '')), '') is null then return r; end if;
  select * into cal from public.calendars where slug = lower(p_slug);
  setter := public._setter_from_ref(cal, p_ref);
  if setter is null then return r; end if;
  select ap.* into a from public.appointments ap join public.contacts ct on ct.id = ap.contact_id
   where ap.calendar_id = cal.id and ct.email = lower(trim(p_email)) and ap.starts_at = p_starts_at and ap.status = 'scheduled'
   order by ap.created_at desc limit 1;
  if a.id is null then return r; end if;
  update public.appointments set setter_id = setter where id = a.id;
  update public.opportunities set setter_id = setter where id = a.opportunity_id;
  update public.contacts set setter_id = setter where id = a.contact_id and setter_id is null;
  return r || jsonb_build_object('setter_credited', true);
end $$;

revoke execute on function public.my_booking_ref(uuid), public.public_book_ref(text, timestamptz, text, text, text, text, text, text) from public, anon;
grant execute on function public.my_booking_ref(uuid) to authenticated;
grant execute on function public.public_book_ref(text, timestamptz, text, text, text, text, text, text) to anon, authenticated;
