-- =====================================================================
-- High-Ticket Sales OS — Phase 1 Foundation
-- Multi-tenancy (organizations → workspaces → offers), RBAC, teams,
-- audit log, domain-event outbox. All tenant tables protected by RLS.
-- =====================================================================

create extension if not exists pgcrypto;
create extension if not exists citext;

-- ---------------------------------------------------------------------
-- Generic helpers
-- ---------------------------------------------------------------------
create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------------
-- Profiles (1:1 with auth.users)
-- ---------------------------------------------------------------------
create table public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  email       citext not null,
  full_name   text,
  avatar_url  text,
  timezone    text not null default 'UTC',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------
-- RBAC catalog (global, read-only for clients)
-- ---------------------------------------------------------------------
create table public.roles (
  key         text primary key,
  name        text not null,
  rank        int  not null,          -- higher = more authority
  description text
);

create table public.permissions (
  key         text primary key,
  description text not null
);

create table public.role_permissions (
  role_key       text not null references public.roles(key) on delete cascade,
  permission_key text not null references public.permissions(key) on delete cascade,
  primary key (role_key, permission_key)
);

insert into public.roles (key, name, rank, description) values
  ('super_admin',       'Super Admin',       100, 'Full control of the organization'),
  ('business_owner',    'Business Owner',     90, 'Owner: all business data and settings'),
  ('sales_manager',     'Sales Manager',      70, 'Manages reps, pipelines and sales reporting'),
  ('marketing_manager', 'Marketing Manager',  60, 'Attribution, spend and marketing analytics'),
  ('finance_manager',   'Finance Manager',    60, 'Transactions, revenue and commissions'),
  ('closer',            'Closer',             30, 'Runs sales calls, reports outcomes'),
  ('setter',            'Setter',             20, 'Books calls'),
  ('sdr',               'SDR',                10, 'Prospecting and first contact');

insert into public.permissions (key, description) values
  ('org.manage',            'Edit organization settings'),
  ('workspaces.manage',     'Create/edit workspaces'),
  ('offers.manage',         'Create/edit offers'),
  ('members.read',          'View organization members'),
  ('members.manage',        'Invite/change/remove members'),
  ('teams.manage',          'Create/edit teams'),
  ('audit.read',            'Read audit log'),
  ('contacts.read_all',     'Read all contacts in accessible offers'),
  ('contacts.read_own',     'Read contacts assigned to self'),
  ('contacts.write',        'Create/edit contacts'),
  ('pipelines.manage',      'Configure pipelines and stages'),
  ('appointments.read_all', 'Read all appointments'),
  ('call_outcomes.report',  'Submit post-call reports'),
  ('call_outcomes.edit_any','Edit any reported outcome'),
  ('analytics.sales',       'View sales analytics'),
  ('analytics.marketing',   'View marketing analytics'),
  ('marketing.spend.manage','Record/import ad spend'),
  ('revenue.read',          'View revenue'),
  ('transactions.verify',   'Verify transactions'),
  ('commissions.read_all',  'View all commissions'),
  ('commissions.read_own',  'View own commissions'),
  ('commissions.manage',    'Configure commission rules / approve payouts'),
  ('reports.read',          'View automated reports'),
  ('automations.manage',    'Configure automations'),
  ('integrations.manage',   'Configure integrations');

-- super_admin + business_owner: everything
insert into public.role_permissions (role_key, permission_key)
select r.key, p.key from public.roles r cross join public.permissions p
where r.key in ('super_admin', 'business_owner');

insert into public.role_permissions (role_key, permission_key) values
  ('sales_manager','members.read'),('sales_manager','teams.manage'),('sales_manager','contacts.read_all'),
  ('sales_manager','contacts.read_own'),('sales_manager','contacts.write'),('sales_manager','pipelines.manage'),
  ('sales_manager','appointments.read_all'),('sales_manager','call_outcomes.report'),('sales_manager','call_outcomes.edit_any'),
  ('sales_manager','analytics.sales'),('sales_manager','analytics.marketing'),('sales_manager','revenue.read'),
  ('sales_manager','commissions.read_all'),('sales_manager','commissions.read_own'),('sales_manager','reports.read'),
  ('sales_manager','audit.read'),
  ('marketing_manager','members.read'),('marketing_manager','contacts.read_all'),('marketing_manager','analytics.marketing'),
  ('marketing_manager','marketing.spend.manage'),('marketing_manager','revenue.read'),('marketing_manager','reports.read'),
  ('finance_manager','members.read'),('finance_manager','contacts.read_all'),('finance_manager','revenue.read'),
  ('finance_manager','transactions.verify'),('finance_manager','commissions.read_all'),('finance_manager','commissions.manage'),
  ('finance_manager','commissions.read_own'),('finance_manager','reports.read'),('finance_manager','audit.read'),
  ('finance_manager','analytics.sales'),
  ('closer','members.read'),('closer','contacts.read_own'),('closer','contacts.write'),('closer','call_outcomes.report'),
  ('closer','commissions.read_own'),
  ('setter','members.read'),('setter','contacts.read_own'),('setter','contacts.write'),('setter','commissions.read_own'),
  ('sdr','members.read'),('sdr','contacts.read_own'),('sdr','contacts.write'),('sdr','commissions.read_own');

-- ---------------------------------------------------------------------
-- Tenancy
-- ---------------------------------------------------------------------
create table public.organizations (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 2 and 120),
  slug        text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  default_currency char(3) not null default 'USD',
  timezone    text not null default 'UTC',
  -- commercial cycle: day-of-month the cycle starts (1 = calendar month)
  cycle_start_day smallint not null default 1 check (cycle_start_day between 1 and 28),
  created_by  uuid references auth.users(id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create trigger organizations_updated_at before update on public.organizations
  for each row execute function public.set_updated_at();

create table public.organization_memberships (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id         uuid not null references auth.users(id) on delete cascade,
  role_key        text not null references public.roles(key),
  status          text not null default 'active' check (status in ('active','suspended')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (organization_id, user_id)
);
create index on public.organization_memberships (user_id);
create trigger memberships_updated_at before update on public.organization_memberships
  for each row execute function public.set_updated_at();

create table public.workspaces (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name            text not null check (char_length(name) between 1 and 120),
  slug            text not null check (slug ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  archived_at     timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (organization_id, slug),
  unique (organization_id, id)
);
create trigger workspaces_updated_at before update on public.workspaces
  for each row execute function public.set_updated_at();

create table public.offers (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  workspace_id    uuid not null,
  name            text not null check (char_length(name) between 1 and 120),
  slug            text not null check (slug ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  currency        char(3) not null default 'USD',
  status          text not null default 'active' check (status in ('active','paused','archived')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (organization_id, slug),
  unique (organization_id, id),
  -- composite FK guarantees the workspace belongs to the same organization
  foreign key (organization_id, workspace_id) references public.workspaces(organization_id, id) on delete cascade
);
create index on public.offers (workspace_id);
create trigger offers_updated_at before update on public.offers
  for each row execute function public.set_updated_at();

-- Per-offer access for non-manager roles (managers see every offer in the org)
create table public.offer_access (
  organization_id uuid not null,
  offer_id        uuid not null,
  user_id         uuid not null references auth.users(id) on delete cascade,
  created_at      timestamptz not null default now(),
  primary key (offer_id, user_id),
  foreign key (organization_id, offer_id) references public.offers(organization_id, id) on delete cascade
);
create index on public.offer_access (user_id);

create table public.teams (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  offer_id        uuid,
  name            text not null check (char_length(name) between 1 and 120),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (organization_id, name),
  unique (organization_id, id),
  foreign key (organization_id, offer_id) references public.offers(organization_id, id) on delete set null (offer_id)
);
create trigger teams_updated_at before update on public.teams
  for each row execute function public.set_updated_at();

create table public.team_memberships (
  organization_id uuid not null,
  team_id         uuid not null,
  user_id         uuid not null references auth.users(id) on delete cascade,
  is_lead         boolean not null default false,
  created_at      timestamptz not null default now(),
  primary key (team_id, user_id),
  foreign key (organization_id, team_id) references public.teams(organization_id, id) on delete cascade
);

-- ---------------------------------------------------------------------
-- Authorization helpers (SECURITY DEFINER so RLS policies don't recurse)
-- ---------------------------------------------------------------------
create or replace function public.current_role_in(org uuid) returns text
language sql stable security definer set search_path = public as $$
  select role_key from public.organization_memberships
  where organization_id = org and user_id = auth.uid() and status = 'active'
$$;

create or replace function public.is_org_member(org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.organization_memberships
                 where organization_id = org and user_id = auth.uid() and status = 'active')
$$;

create or replace function public.has_permission(org uuid, perm text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.organization_memberships m
    join public.role_permissions rp on rp.role_key = m.role_key
    where m.organization_id = org and m.user_id = auth.uid() and m.status = 'active'
      and rp.permission_key = perm)
$$;

create or replace function public.role_rank(r text) returns int
language sql stable security definer set search_path = public as $$
  select rank from public.roles where key = r
$$;

-- Manager-level roles (rank >= 60) see every offer; others need offer_access
create or replace function public.can_access_offer(org uuid, offer uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.role_rank(public.current_role_in(org)) >= 60, false)
      or exists (select 1 from public.offer_access a
                 where a.offer_id = offer and a.user_id = auth.uid() and a.organization_id = org
                   and public.is_org_member(org))
$$;

create or replace function public.my_permissions(org uuid) returns setof text
language sql stable security definer set search_path = public as $$
  select rp.permission_key from public.organization_memberships m
  join public.role_permissions rp on rp.role_key = m.role_key
  where m.organization_id = org and m.user_id = auth.uid() and m.status = 'active'
$$;

-- Prevent privilege escalation: guard_membership_change() defined below (after bootstrap RPC).

-- ---------------------------------------------------------------------
-- Audit log (append-only, written only by triggers)
-- ---------------------------------------------------------------------
create table public.audit_logs (
  id              bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  actor_id        uuid,
  action          text not null,          -- INSERT / UPDATE / DELETE / custom
  entity_type     text not null,
  entity_id       text,
  before          jsonb,
  after           jsonb,
  created_at      timestamptz not null default now()
);
create index on public.audit_logs (organization_id, created_at desc);
create index on public.audit_logs (entity_type, entity_id);

create or replace function public.audit_row_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  rec jsonb := to_jsonb(coalesce(new, old));
  org uuid := coalesce((rec->>'organization_id')::uuid, case when tg_table_name = 'organizations' then (rec->>'id')::uuid end);
begin
  if tg_op = 'DELETE' and tg_table_name = 'organizations' then return old; end if;
  insert into public.audit_logs (organization_id, actor_id, action, entity_type, entity_id, before, after)
  values (org, auth.uid(), tg_op, tg_table_name, coalesce(rec->>'id', rec->>'user_id'),
          case when tg_op <> 'INSERT' then to_jsonb(old) end,
          case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return coalesce(new, old);
end $$;

create trigger audit_organizations after insert or update or delete on public.organizations for each row execute function public.audit_row_change();
create trigger audit_memberships after insert or update or delete on public.organization_memberships for each row execute function public.audit_row_change();
create trigger audit_workspaces after insert or update or delete on public.workspaces for each row execute function public.audit_row_change();
create trigger audit_offers after insert or update or delete on public.offers for each row execute function public.audit_row_change();
create trigger audit_teams after insert or update or delete on public.teams for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------
-- Domain event outbox (for integrations/automations; idempotent)
-- ---------------------------------------------------------------------
create table public.domain_events (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  event_type      text not null,
  aggregate_type  text not null,
  aggregate_id    uuid,
  payload         jsonb not null default '{}',
  idempotency_key text not null,
  status          text not null default 'pending' check (status in ('pending','processing','delivered','failed')),
  attempts        int not null default 0,
  created_at      timestamptz not null default now(),
  processed_at    timestamptz,
  unique (organization_id, idempotency_key)
);
create index on public.domain_events (status, created_at);

create or replace function public.emit_event(org uuid, etype text, agg_type text, agg_id uuid, data jsonb, idem text)
returns void language sql security definer set search_path = public as $$
  insert into public.domain_events (organization_id, event_type, aggregate_type, aggregate_id, payload, idempotency_key)
  values (org, etype, agg_type, agg_id, data, idem)
  on conflict (organization_id, idempotency_key) do nothing
$$;
revoke execute on function public.emit_event(uuid, text, text, uuid, jsonb, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- RPC: create organization (atomic bootstrap)
-- ---------------------------------------------------------------------
create or replace function public.create_organization(p_name text, p_slug text, p_offer_name text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  org_id uuid;
  ws_id uuid;
  off_id uuid;
begin
  if uid is null then raise exception 'authentication required' using errcode = '42501'; end if;
  insert into public.organizations (name, slug, created_by) values (trim(p_name), lower(trim(p_slug)), uid)
  returning id into org_id;
  -- bootstrap membership: bypass rank guard (actor has no role yet)
  perform set_config('app.bootstrap', 'on', true);
  insert into public.organization_memberships (organization_id, user_id, role_key)
  values (org_id, uid, 'business_owner');
  perform set_config('app.bootstrap', 'off', true);
  insert into public.workspaces (organization_id, name, slug) values (org_id, 'Main', 'main') returning id into ws_id;
  if p_offer_name is not null and length(trim(p_offer_name)) > 0 then
    insert into public.offers (organization_id, workspace_id, name, slug)
    values (org_id, ws_id, trim(p_offer_name),
            coalesce(nullif(trim(both '-' from regexp_replace(lower(trim(p_offer_name)), '[^a-z0-9]+', '-', 'g')), ''), 'offer'))
    returning id into off_id;
  end if;
  perform public.emit_event(org_id, 'organization.created', 'organization', org_id,
                            jsonb_build_object('name', p_name), 'organization.created:' || org_id);
  return org_id;
end $$;

-- Membership guard: you may only grant/modify roles strictly below your own rank
-- (super_admin may manage anyone); nobody edits own row. Bootstrap flag is set
-- only inside create_organization() and reset immediately.
create or replace function public.guard_membership_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  actor_rank int;
  org uuid := coalesce(new.organization_id, old.organization_id);
begin
  if auth.uid() is null or current_setting('app.bootstrap', true) = 'on' then
    return coalesce(new, old);
  end if;
  actor_rank := public.role_rank(public.current_role_in(org));
  if actor_rank is null then raise exception 'not a member' using errcode = '42501'; end if;
  if tg_op in ('UPDATE','DELETE') and old.user_id = auth.uid() then
    raise exception 'cannot modify your own membership' using errcode = '42501';
  end if;
  if actor_rank < 100 then
    if tg_op in ('UPDATE','DELETE') and public.role_rank(old.role_key) >= actor_rank then
      raise exception 'insufficient rank to modify this member' using errcode = '42501';
    end if;
    if tg_op in ('INSERT','UPDATE') and public.role_rank(new.role_key) >= actor_rank then
      raise exception 'insufficient rank to grant this role' using errcode = '42501';
    end if;
  end if;
  return coalesce(new, old);
end $$;

create trigger memberships_guard before insert or update or delete on public.organization_memberships
  for each row execute function public.guard_membership_change();

-- RPC: add existing user (by email) to org. Invitations by email-link: Phase 5.
create or replace function public.add_member_by_email(p_org uuid, p_email text, p_role text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  target uuid;
  mid uuid;
begin
  if not public.has_permission(p_org, 'members.manage') then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  select id into target from public.profiles where email = p_email::citext;
  if target is null then raise exception 'no user with that email has signed up yet' using errcode = 'P0002'; end if;
  insert into public.organization_memberships (organization_id, user_id, role_key)
  values (p_org, target, p_role) returning id into mid;   -- rank guard trigger applies
  return mid;
end $$;

-- ---------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.roles enable row level security;
alter table public.permissions enable row level security;
alter table public.role_permissions enable row level security;
alter table public.organizations enable row level security;
alter table public.organization_memberships enable row level security;
alter table public.workspaces enable row level security;
alter table public.offers enable row level security;
alter table public.offer_access enable row level security;
alter table public.teams enable row level security;
alter table public.team_memberships enable row level security;
alter table public.audit_logs enable row level security;
alter table public.domain_events enable row level security;

-- catalog: readable by any signed-in user
create policy roles_read on public.roles for select to authenticated using (true);
create policy permissions_read on public.permissions for select to authenticated using (true);
create policy role_permissions_read on public.role_permissions for select to authenticated using (true);

-- profiles: self, or co-members
create policy profiles_select on public.profiles for select to authenticated using (
  id = auth.uid() or exists (
    select 1 from public.organization_memberships a
    join public.organization_memberships b on a.organization_id = b.organization_id
    where a.user_id = auth.uid() and a.status = 'active' and b.user_id = profiles.id));
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- organizations (creation only via create_organization RPC)
create policy orgs_select on public.organizations for select to authenticated using (public.is_org_member(id));
create policy orgs_update on public.organizations for update to authenticated
  using (public.has_permission(id, 'org.manage')) with check (public.has_permission(id, 'org.manage'));

-- memberships
create policy members_select on public.organization_memberships for select to authenticated
  using (user_id = auth.uid() or public.has_permission(organization_id, 'members.read'));
create policy members_insert on public.organization_memberships for insert to authenticated
  with check (public.has_permission(organization_id, 'members.manage'));
create policy members_update on public.organization_memberships for update to authenticated
  using (public.has_permission(organization_id, 'members.manage'))
  with check (public.has_permission(organization_id, 'members.manage'));
create policy members_delete on public.organization_memberships for delete to authenticated
  using (public.has_permission(organization_id, 'members.manage'));

-- workspaces
create policy ws_select on public.workspaces for select to authenticated using (public.is_org_member(organization_id));
create policy ws_write on public.workspaces for all to authenticated
  using (public.has_permission(organization_id, 'workspaces.manage'))
  with check (public.has_permission(organization_id, 'workspaces.manage'));

-- offers
create policy offers_select on public.offers for select to authenticated
  using (public.can_access_offer(organization_id, id));
create policy offers_write on public.offers for all to authenticated
  using (public.has_permission(organization_id, 'offers.manage'))
  with check (public.has_permission(organization_id, 'offers.manage'));

create policy offer_access_select on public.offer_access for select to authenticated
  using (user_id = auth.uid() or public.has_permission(organization_id, 'members.manage'));
create policy offer_access_write on public.offer_access for all to authenticated
  using (public.has_permission(organization_id, 'members.manage'))
  with check (public.has_permission(organization_id, 'members.manage'));

-- teams
create policy teams_select on public.teams for select to authenticated using (public.is_org_member(organization_id));
create policy teams_write on public.teams for all to authenticated
  using (public.has_permission(organization_id, 'teams.manage'))
  with check (public.has_permission(organization_id, 'teams.manage'));
create policy team_members_select on public.team_memberships for select to authenticated using (public.is_org_member(organization_id));
create policy team_members_write on public.team_memberships for all to authenticated
  using (public.has_permission(organization_id, 'teams.manage'))
  with check (public.has_permission(organization_id, 'teams.manage'));

-- audit: read-only with permission; no client writes
create policy audit_select on public.audit_logs for select to authenticated
  using (public.has_permission(organization_id, 'audit.read'));

-- domain_events: server-side only (no policies → no client access)

grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
revoke insert, update, delete on public.audit_logs, public.roles, public.permissions, public.role_permissions from authenticated;
revoke all on public.domain_events from authenticated, anon;
grant execute on function public.create_organization(text, text, text) to authenticated;
grant execute on function public.add_member_by_email(uuid, text, text) to authenticated;
grant execute on function public.my_permissions(uuid) to authenticated;
