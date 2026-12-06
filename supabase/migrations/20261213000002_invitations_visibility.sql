-- Pending invitations (emails of people not yet in the org) are visible only to member managers.
drop policy if exists org_invitations_select on public.organization_invitations;
create policy org_invitations_select on public.organization_invitations for select to authenticated
  using (public.has_permission(organization_id, 'members.manage'));
