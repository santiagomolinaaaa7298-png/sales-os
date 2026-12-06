-- =====================================================================
-- High-Ticket Sales OS — Phase 3b: report snapshots + manager comments
-- Additive only. Safe to run once after 20261209000001_analytics.sql.
-- Snapshots freeze sales_metrics() for a CLOSED period so later edits to
-- call reports don't silently rewrite what a team was told. They are
-- generated automatically (on first visit after a period closes) or on
-- demand; regenerating replaces the frozen figures and bumps `version`.
-- =====================================================================

insert into public.permissions (key, description) values
  ('reports.comment', 'Comment on automated reports')
on conflict (key) do nothing;
insert into public.role_permissions (role_key, permission_key) values
  ('super_admin','reports.read'),('business_owner','reports.read'),
  ('super_admin','reports.comment'),('business_owner','reports.comment'),('sales_manager','reports.comment')
on conflict do nothing;

create table if not exists public.report_snapshots (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  period_type     text not null check (period_type in ('daily','weekly','monthly','cycle')),
  period_start    timestamptz not null,
  period_end      timestamptz not null check (period_end > period_start),
  label           text not null,
  data            jsonb not null,   -- {total, by_closer[], by_setter[], by_offer[], by_source[]}
  version         int not null default 1,
  generated_by    uuid references auth.users(id),
  generated_at    timestamptz not null default now(),
  unique (organization_id, period_type, period_start),
  unique (organization_id, id)
);
create index if not exists report_snapshots_org_idx on public.report_snapshots (organization_id, period_type, period_start desc);

create table if not exists public.report_comments (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  report_id       uuid not null,
  author_id       uuid not null references auth.users(id),
  body            text not null check (char_length(body) between 1 and 4000),
  created_at      timestamptz not null default now(),
  foreign key (organization_id, report_id) references public.report_snapshots(organization_id, id) on delete cascade
);
create index if not exists report_comments_report_idx on public.report_comments (report_id, created_at);

alter table public.report_snapshots enable row level security;
alter table public.report_comments  enable row level security;
drop policy if exists report_snapshots_select on public.report_snapshots;
create policy report_snapshots_select on public.report_snapshots for select to authenticated
  using (public.has_permission(organization_id, 'reports.read'));
drop policy if exists report_comments_select on public.report_comments;
create policy report_comments_select on public.report_comments for select to authenticated
  using (public.has_permission(organization_id, 'reports.read'));
revoke all on public.report_snapshots, public.report_comments from anon, authenticated;
grant select on public.report_snapshots, public.report_comments to authenticated;

-- Bounds of the most recent CLOSED period of each type, in org timezone.
create or replace function public._closed_period(p_org uuid, p_type text, out s timestamptz, out e timestamptz, out label text)
language plpgsql stable security definer set search_path = public as $$
declare tz text; d int; lnow timestamp; a timestamp;
begin
  select o.timezone, o.cycle_start_day into tz, d from public.organizations o where o.id = p_org;
  lnow := now() at time zone tz;
  case p_type
    when 'daily' then a := date_trunc('day', lnow) - interval '1 day';
      s := a at time zone tz; e := (a + interval '1 day') at time zone tz; label := to_char(a, 'Mon DD, YYYY');
    when 'weekly' then a := date_trunc('week', lnow) - interval '1 week';
      s := a at time zone tz; e := (a + interval '1 week') at time zone tz;
      label := 'Week of ' || to_char(a, 'Mon DD, YYYY');
    when 'monthly' then a := date_trunc('month', lnow) - interval '1 month';
      s := a at time zone tz; e := (a + interval '1 month') at time zone tz; label := to_char(a, 'FMMonth YYYY');
    when 'cycle' then a := date_trunc('month', lnow) + make_interval(days => d - 1);
      if lnow < a then a := a - interval '1 month'; end if;
      a := a - interval '1 month';
      s := a at time zone tz; e := (a + interval '1 month') at time zone tz;
      label := 'Cycle ' || to_char(a, 'Mon DD') || ' – ' || to_char(a + interval '1 month' - interval '1 day', 'Mon DD, YYYY');
    else raise exception 'Unknown report type' using errcode = 'P0001';
  end case;
end $$;
revoke execute on function public._closed_period(uuid, text) from public, anon, authenticated;

create or replace function public._report_data(p_org uuid, p_from timestamptz, p_to timestamptz) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'total',     (select to_jsonb(m) from public.sales_metrics(p_org, p_from, p_to, null, 'none') m limit 1),
    'by_closer', coalesce((select jsonb_agg(to_jsonb(m) order by m.cash_reported desc) from public.sales_metrics(p_org, p_from, p_to, null, 'closer') m), '[]'),
    'by_setter', coalesce((select jsonb_agg(to_jsonb(m) order by m.shows desc) from public.sales_metrics(p_org, p_from, p_to, null, 'setter') m), '[]'),
    'by_offer',  coalesce((select jsonb_agg(to_jsonb(m) order by m.contracted desc) from public.sales_metrics(p_org, p_from, p_to, null, 'offer') m), '[]'),
    'by_source', coalesce((select jsonb_agg(to_jsonb(m) order by m.leads desc) from public.sales_metrics(p_org, p_from, p_to, null, 'source') m), '[]'))
$$;
revoke execute on function public._report_data(uuid, timestamptz, timestamptz) from public, anon, authenticated;

-- Creates the latest closed-period snapshot of each type if missing.
-- p_regenerate: rebuild the given type's latest snapshot (figures may have been corrected).
-- Every role with reports.read has rank >= 60, i.e. sees all offers, so a snapshot is org-wide.
create or replace function public.ensure_reports(p_org uuid, p_regenerate text default null) returns int
language plpgsql security definer set search_path = public as $$
declare t text; p record; n int := 0;
begin
  perform public.require_perm(p_org, 'reports.read');
  if public.role_rank(public.current_role_in(p_org)) < 60 then
    raise exception 'Reports require a manager role' using errcode = '42501';
  end if;
  if p_regenerate is not null and p_regenerate not in ('daily','weekly','monthly','cycle') then
    raise exception 'Unknown report type' using errcode = 'P0001';
  end if;
  foreach t in array array['daily','weekly','monthly','cycle'] loop
    select * into p from public._closed_period(p_org, t);
    if t = p_regenerate then
      insert into public.report_snapshots (organization_id, period_type, period_start, period_end, label, data, generated_by)
      values (p_org, t, p.s, p.e, p.label, public._report_data(p_org, p.s, p.e), auth.uid())
      on conflict (organization_id, period_type, period_start) do update
        set data = excluded.data, version = report_snapshots.version + 1, generated_by = auth.uid(), generated_at = now();
      n := n + 1;
    elsif not exists (select 1 from public.report_snapshots where organization_id = p_org and period_type = t and period_start = p.s) then
      insert into public.report_snapshots (organization_id, period_type, period_start, period_end, label, data, generated_by)
      values (p_org, t, p.s, p.e, p.label, public._report_data(p_org, p.s, p.e), auth.uid())
      on conflict do nothing;
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

create or replace function public.add_report_comment(p_report uuid, p_body text) returns uuid
language plpgsql security definer set search_path = public as $$
declare r public.report_snapshots; nid uuid;
begin
  select * into r from public.report_snapshots where id = p_report;
  if r.id is null then raise exception 'Report not found' using errcode = 'P0001'; end if;
  perform public.require_perm(r.organization_id, 'reports.comment');
  if char_length(trim(coalesce(p_body, ''))) not between 1 and 4000 then
    raise exception 'Comment must be 1–4000 characters' using errcode = 'P0001';
  end if;
  insert into public.report_comments (organization_id, report_id, author_id, body)
  values (r.organization_id, r.id, auth.uid(), trim(p_body)) returning id into nid;
  return nid;
end $$;

-- authors may delete their own comment
create or replace function public.delete_report_comment(p_comment uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from public.report_comments where id = p_comment and author_id = auth.uid();
  if not found then raise exception 'Comment not found' using errcode = 'P0001'; end if;
end $$;

revoke execute on function public.ensure_reports(uuid, text), public.add_report_comment(uuid, text),
  public.delete_report_comment(uuid) from public, anon;
grant execute on function public.ensure_reports(uuid, text), public.add_report_comment(uuid, text),
  public.delete_report_comment(uuid) to authenticated;
