-- =====================================================================
-- High-Ticket Sales OS — Phase 3: analytics
-- Additive only. Safe to run once after 20261208000001_phase2b.sql.
-- Formulas: METRICS_DICTIONARY.md. The UI never recomputes metrics.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Period bounds in the organization's timezone (commercial cycle aware)
-- p_period: today | 7d | 30d | cycle | prev_cycle
-- ---------------------------------------------------------------------
create or replace function public.period_bounds(p_org uuid, p_period text)
returns table (starts_at timestamptz, ends_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare tz text; d int; lnow timestamp; anchor timestamp;
begin
  if not public.is_org_member(p_org) then raise exception 'Not a member' using errcode = '42501'; end if;
  select o.timezone, o.cycle_start_day into tz, d from public.organizations o where o.id = p_org;
  lnow := now() at time zone tz;
  anchor := date_trunc('month', lnow) + make_interval(days => d - 1);
  if lnow < anchor then anchor := anchor - interval '1 month'; end if;
  case p_period
    when 'today' then starts_at := date_trunc('day', lnow) at time zone tz; ends_at := (date_trunc('day', lnow) + interval '1 day') at time zone tz;
    when '7d'    then starts_at := (date_trunc('day', lnow) - interval '6 days') at time zone tz; ends_at := (date_trunc('day', lnow) + interval '1 day') at time zone tz;
    when '30d'   then starts_at := (date_trunc('day', lnow) - interval '29 days') at time zone tz; ends_at := (date_trunc('day', lnow) + interval '1 day') at time zone tz;
    when 'cycle' then starts_at := anchor at time zone tz; ends_at := (anchor + interval '1 month') at time zone tz;
    when 'prev_cycle' then starts_at := (anchor - interval '1 month') at time zone tz; ends_at := anchor at time zone tz;
    else raise exception 'Unknown period' using errcode = 'P0001';
  end case;
  return next;
end $$;

-- ---------------------------------------------------------------------
-- sales_metrics: one row per group key.
--   SECURITY INVOKER → RLS scopes it: reps only aggregate records they can see.
--   p_group: none | closer | setter | offer | day | source
--   p_user:  restrict to records where the user is closer or setter (My Dashboard)
-- Date attribution: leads → contacts.created_at; booked → appointments.created_at
-- (original bookings only, reschedules are not new bookings); attendance/outcomes
-- → appointments.starts_at. Cash = cash reported on the call (unverified until Phase 4).
-- ---------------------------------------------------------------------
create or replace function public.sales_metrics(
  p_org uuid, p_from timestamptz, p_to timestamptz,
  p_offer uuid default null, p_group text default 'none', p_user uuid default null)
returns table (
  key text, leads int, booked int, shows int, no_shows int, cancelled int, qualified int,
  offers_made int, won int, lost int, follow_ups int, contracted numeric, cash_reported numeric,
  show_rate numeric, qualification_rate numeric, close_rate numeric, qualified_close_rate numeric,
  aov numeric, cash_per_show numeric, cash_per_booked numeric)
language sql stable security invoker set search_path = public as $$
  with tz as (select o.timezone from public.organizations o where o.id = p_org),
  src as (
    select c.id, coalesce(
      (select coalesce(nullif(trim(ca.utm_source), ''), nullif(trim(ca.channel), ''))
       from public.contact_attributions ca where ca.contact_id = c.id
       order by (ca.touch_type = 'first') desc, ca.captured_at limit 1), 'Unattributed') s
    from public.contacts c where c.organization_id = p_org
  ),
  facts as (
    -- leads
    select case p_group when 'closer' then c.closer_id::text when 'setter' then c.setter_id::text
             when 'offer' then c.offer_id::text when 'source' then src.s
             when 'day' then to_char(c.created_at at time zone tz.timezone, 'YYYY-MM-DD') else 'all' end k,
           'lead' f, null::text att, null::text outc, null::text qual, null::numeric cv, null::numeric cash
    from public.contacts c cross join tz join src on src.id = c.id
    where c.organization_id = p_org and c.archived_at is null
      and c.created_at >= p_from and c.created_at < p_to
      and (p_offer is null or c.offer_id = p_offer)
      and (p_user is null or p_user in (c.closer_id, c.setter_id))
      and public.can_access_offer(p_org, c.offer_id)
    union all
    -- bookings
    select case p_group when 'closer' then a.closer_id::text when 'setter' then a.setter_id::text
             when 'offer' then a.offer_id::text when 'source' then src.s
             when 'day' then to_char(a.created_at at time zone tz.timezone, 'YYYY-MM-DD') else 'all' end,
           'booked', null, null, null, null, null
    from public.appointments a cross join tz join src on src.id = a.contact_id
    where a.organization_id = p_org and a.rescheduled_from_id is null
      and a.created_at >= p_from and a.created_at < p_to
      and (p_offer is null or a.offer_id = p_offer)
      and (p_user is null or p_user in (a.closer_id, a.setter_id))
      and public.can_access_offer(p_org, a.offer_id)
    union all
    -- held / reported calls
    select case p_group when 'closer' then a.closer_id::text when 'setter' then a.setter_id::text
             when 'offer' then a.offer_id::text when 'source' then src.s
             when 'day' then to_char(a.starts_at at time zone tz.timezone, 'YYYY-MM-DD') else 'all' end,
           'call', coalesce(o.attendance, case when a.status = 'cancelled' then 'cancelled' end),
           o.outcome, o.qualification, o.contract_value, o.cash_collected
    from public.appointments a cross join tz join src on src.id = a.contact_id
    left join public.call_outcomes o on o.appointment_id = a.id
    where a.organization_id = p_org and a.status <> 'rescheduled'
      and a.starts_at >= p_from and a.starts_at < p_to
      and (p_offer is null or a.offer_id = p_offer)
      and (p_user is null or p_user in (a.closer_id, a.setter_id))
      and public.can_access_offer(p_org, a.offer_id)
  ),
  agg as (
    select coalesce(k, 'none') key,
      count(*) filter (where f = 'lead')::int leads,
      count(*) filter (where f = 'booked')::int booked,
      count(*) filter (where att = 'showed')::int shows,
      count(*) filter (where att = 'no_show')::int no_shows,
      count(*) filter (where att = 'cancelled')::int cancelled,
      count(*) filter (where att = 'showed' and qual = 'qualified')::int qualified,
      count(*) filter (where outc in ('won','lost','follow_up'))::int offers_made,
      count(*) filter (where outc = 'won')::int won,
      count(*) filter (where outc = 'won' and qual = 'qualified')::int won_qualified,
      count(*) filter (where outc = 'lost')::int lost,
      count(*) filter (where outc = 'follow_up')::int follow_ups,
      coalesce(sum(cv) filter (where outc = 'won'), 0) contracted,
      coalesce(sum(cash) filter (where outc = 'won'), 0) cash_reported
    from facts group by 1
  )
  select agg.key, agg.leads, agg.booked, agg.shows, agg.no_shows, agg.cancelled, agg.qualified,
    agg.offers_made, agg.won, agg.lost, agg.follow_ups, agg.contracted, agg.cash_reported,
    round(shows::numeric / nullif(shows + no_shows, 0), 4),
    round(qualified::numeric / nullif(shows, 0), 4),
    round(won::numeric / nullif(shows, 0), 4),
    round(won_qualified::numeric / nullif(qualified, 0), 4),
    round(contracted / nullif(won, 0), 2),
    round(cash_reported / nullif(shows, 0), 2),
    round(cash_reported / nullif(booked, 0), 2)
  from agg
  where p_group in ('none','closer','setter','offer','day','source')
  order by key
$$;

-- ---------------------------------------------------------------------
-- Leaderboard: every member may see peers' aggregate numbers (that is the
-- point of a leaderboard), restricted to offers the caller can access.
-- No contact-level data leaves this function.
-- ---------------------------------------------------------------------
create or replace function public.leaderboard(
  p_org uuid, p_from timestamptz, p_to timestamptz, p_role text, p_offer uuid default null)
returns table (user_id uuid, name text, booked int, shows int, won int, contracted numeric,
               cash_reported numeric, show_rate numeric, close_rate numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_org_member(p_org) then raise exception 'Not a member' using errcode = '42501'; end if;
  if p_role not in ('closer','setter') then raise exception 'Unknown role' using errcode = 'P0001'; end if;
  return query
    select m.key::uuid, coalesce(nullif(pr.full_name, ''), pr.email::text, 'Member'),
           m.booked, m.shows, m.won, m.contracted, m.cash_reported, m.show_rate, m.close_rate
    from public.sales_metrics(p_org, p_from, p_to, p_offer, p_role) m
    join public.organization_memberships om on om.organization_id = p_org and om.user_id = m.key::uuid
    left join public.profiles pr on pr.id = om.user_id
    where m.key <> 'none'
    order by m.cash_reported desc, m.won desc, m.shows desc;
end $$;

revoke execute on function public.period_bounds(uuid, text),
  public.sales_metrics(uuid, timestamptz, timestamptz, uuid, text, uuid),
  public.leaderboard(uuid, timestamptz, timestamptz, text, uuid) from public, anon;
grant execute on function public.period_bounds(uuid, text),
  public.sales_metrics(uuid, timestamptz, timestamptz, uuid, text, uuid),
  public.leaderboard(uuid, timestamptz, timestamptz, text, uuid) to authenticated;

-- helpful indexes for period scans
create index if not exists appointments_org_starts_idx  on public.appointments (organization_id, starts_at);
create index if not exists appointments_org_created_idx on public.appointments (organization_id, created_at);
create index if not exists attributions_contact_idx     on public.contact_attributions (contact_id, captured_at);
