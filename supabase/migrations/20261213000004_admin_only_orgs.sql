-- =====================================================================
-- Only admins create organizations.
-- An admin = Super Admin or Business Owner in at least one organization.
-- Sales/marketing/finance managers, closers, setters and SDRs cannot, and a
-- brand-new account with no membership cannot either (it must be invited).
-- The creator of a new organization becomes its Super Admin, so they can
-- onboard other admins (a Business Owner can only grant roles below its own).
-- =====================================================================

create or replace function public.can_create_organization() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.organization_memberships
                 where user_id = auth.uid() and status = 'active'
                   and role_key in ('super_admin','business_owner'))
$$;
revoke execute on function public.can_create_organization() from public, anon;
grant execute on function public.can_create_organization() to authenticated;

create or replace function public.create_organization(p_name text, p_slug text, p_offer_name text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  org_id uuid;
  ws_id uuid;
  off_id uuid;
begin
  if uid is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if not public.can_create_organization() then
    raise exception 'Only admins can create organizations' using errcode = '42501';
  end if;
  insert into public.organizations (name, slug, created_by) values (trim(p_name), lower(trim(p_slug)), uid)
  returning id into org_id;
  -- bootstrap membership: bypass rank guard (actor has no role yet)
  perform set_config('app.bootstrap', 'on', true);
  insert into public.organization_memberships (organization_id, user_id, role_key)
  values (org_id, uid, 'super_admin');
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

-- Existing organizations: their creator becomes Super Admin (was Business Owner).
select set_config('app.bootstrap', 'on', true);
update public.organization_memberships m set role_key = 'super_admin'
from public.organizations o
where o.id = m.organization_id and m.user_id = o.created_by and m.role_key = 'business_owner';
select set_config('app.bootstrap', 'off', true);

-- Platform admins: accounts allowed to create organizations without already
-- being an admin somewhere (e.g. a new business owner you onboard). Managed only
-- from the SQL editor: no client access at all.
create schema if not exists private;
create table if not exists private.platform_admins (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table private.platform_admins enable row level security;
revoke all on private.platform_admins from public, anon, authenticated;

create or replace function public.can_create_organization() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.organization_memberships
                 where user_id = auth.uid() and status = 'active'
                   and role_key in ('super_admin','business_owner'))
      or exists (select 1 from private.platform_admins where user_id = auth.uid())
$$;
