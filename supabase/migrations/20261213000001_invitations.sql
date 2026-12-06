-- =====================================================================
-- High-Ticket Sales OS — member invitations
-- Additive. Lets a manager add someone who has not signed up yet: a pending
-- invitation is stored and becomes a membership automatically once a user
-- with that email exists AND the email is confirmed (never on an
-- unconfirmed address, so nobody can claim an invite by typing an email).
-- =====================================================================

create table if not exists public.organization_invitations (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  email           citext not null,
  role_key        text not null references public.roles(key),
  invited_by      uuid references auth.users(id),
  status          text not null default 'pending' check (status in ('pending','accepted','revoked')),
  accepted_by     uuid references auth.users(id),
  accepted_at     timestamptz,
  created_at      timestamptz not null default now()
);
create unique index if not exists org_invitations_pending_uq
  on public.organization_invitations (organization_id, email) where status = 'pending';
create index if not exists org_invitations_email_idx on public.organization_invitations (email) where status = 'pending';

alter table public.organization_invitations enable row level security;
drop policy if exists org_invitations_select on public.organization_invitations;
create policy org_invitations_select on public.organization_invitations for select to authenticated
  using (public.has_permission(organization_id, 'members.manage'));
revoke all on public.organization_invitations from anon, authenticated;
grant select on public.organization_invitations to authenticated;

-- Turns pending invitations for a confirmed user into memberships.
create or replace function public._accept_invitations(p_user uuid, p_email text) returns int
language plpgsql security definer set search_path = public as $$
declare i record; n int := 0;
begin
  for i in select * from public.organization_invitations
           where email = p_email::citext and status = 'pending' for update loop
    perform set_config('app.bootstrap', 'on', true);   -- rank was checked when the invite was made
    insert into public.organization_memberships (organization_id, user_id, role_key)
    values (i.organization_id, p_user, i.role_key) on conflict do nothing;
    perform set_config('app.bootstrap', 'off', true);
    update public.organization_invitations set status = 'accepted', accepted_by = p_user, accepted_at = now() where id = i.id;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function public._accept_invitations(uuid, text) from public, anon, authenticated;

create or replace function public._accept_invitations_on_confirm() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.email_confirmed_at is not null and new.email is not null then
    perform public._accept_invitations(new.id, new.email);
  end if;
  return new;
end $$;
drop trigger if exists on_auth_user_confirmed on auth.users;
create trigger on_auth_user_confirmed after insert or update of email_confirmed_at on auth.users
  for each row execute function public._accept_invitations_on_confirm();

-- Adds an existing user, or stores an invitation. Returns 'added' or 'invited'.
create or replace function public.invite_member(p_org uuid, p_email text, p_role text) returns text
language plpgsql security definer set search_path = public as $$
declare target uuid; actor_rank int; e citext := lower(trim(p_email))::citext;
begin
  if not public.has_permission(p_org, 'members.manage') then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Enter a valid email' using errcode = 'P0001'; end if;
  if public.role_rank(p_role) is null then raise exception 'Unknown role' using errcode = 'P0001'; end if;
  actor_rank := public.role_rank(public.current_role_in(p_org));
  if actor_rank < 100 and public.role_rank(p_role) >= actor_rank then
    raise exception 'insufficient rank to grant this role' using errcode = '42501';
  end if;
  select id into target from public.profiles where email = e;
  if target is not null then
    if exists (select 1 from public.organization_memberships where organization_id = p_org and user_id = target) then
      raise exception 'Already a member of this organization' using errcode = 'P0001';
    end if;
    insert into public.organization_memberships (organization_id, user_id, role_key) values (p_org, target, p_role);
    return 'added';
  end if;
  insert into public.organization_invitations (organization_id, email, role_key, invited_by)
  values (p_org, e, p_role, auth.uid())
  on conflict (organization_id, email) where status = 'pending' do update set role_key = excluded.role_key, invited_by = excluded.invited_by, created_at = now();
  return 'invited';
end $$;

create or replace function public.revoke_invitation(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare org uuid;
begin
  select organization_id into org from public.organization_invitations where id = p_id and status = 'pending';
  if org is null then raise exception 'Invitation not found' using errcode = 'P0001'; end if;
  perform public.require_perm(org, 'members.manage');
  update public.organization_invitations set status = 'revoked' where id = p_id;
end $$;

revoke execute on function public.invite_member(uuid, text, text), public.revoke_invitation(uuid) from public, anon;
grant execute on function public.invite_member(uuid, text, text), public.revoke_invitation(uuid) to authenticated;
