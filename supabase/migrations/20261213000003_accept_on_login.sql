-- Safety net: accept pending invitations for the signed-in user on demand
-- (called by the app when the user has no organization). Same rule as the
-- trigger: only for a confirmed email.
create or replace function public.accept_my_invitations() returns int
language plpgsql security definer set search_path = public as $$
declare u record;
begin
  select id, email, email_confirmed_at into u from auth.users where id = auth.uid();
  if u.id is null or u.email_confirmed_at is null then return 0; end if;
  return public._accept_invitations(u.id, u.email);
end $$;
revoke execute on function public.accept_my_invitations() from public, anon;
grant execute on function public.accept_my_invitations() to authenticated;
