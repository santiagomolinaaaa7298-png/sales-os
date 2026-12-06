-- =====================================================================
-- High-Ticket Sales OS — Phase 2b: pipeline editor, CSV import/export
-- Additive only. Safe to run once after 20261207000001_sales_core.sql.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------
insert into public.permissions (key, description) values
  ('contacts.import', 'Bulk import contacts from CSV'),
  ('contacts.export', 'Export contacts to CSV')
on conflict (key) do nothing;

insert into public.role_permissions (role_key, permission_key) values
  ('super_admin','contacts.import'),('business_owner','contacts.import'),('sales_manager','contacts.import'),
  ('super_admin','contacts.export'),('business_owner','contacts.export'),('sales_manager','contacts.export')
on conflict do nothing;

-- ---------------------------------------------------------------------
-- Custom stages: kind 'custom' (many per pipeline); system kinds stay unique
-- ---------------------------------------------------------------------
alter table public.pipeline_stages drop constraint if exists pipeline_stages_kind_check;
alter table public.pipeline_stages add constraint pipeline_stages_kind_check
  check (kind in ('new','contacted','qualified','booked','showed','follow_up','won','lost','no_show','disqualified','custom'));
alter table public.pipeline_stages drop constraint if exists pipeline_stages_pipeline_id_kind_key;
create unique index if not exists pipeline_stages_one_per_kind on public.pipeline_stages (pipeline_id, kind) where kind <> 'custom';

create or replace function public._stage_for_manage(p_stage uuid) returns public.pipeline_stages
language plpgsql security definer set search_path = public as $$
declare s public.pipeline_stages;
begin
  select * into s from public.pipeline_stages where id = p_stage;
  if s.id is null then raise exception 'Stage not found' using errcode = 'P0001'; end if;
  perform public.require_perm(s.organization_id, 'pipelines.manage');
  return s;
end $$;
revoke execute on function public._stage_for_manage(uuid) from public, anon, authenticated;

create or replace function public.rename_stage(p_stage uuid, p_name text) returns void
language plpgsql security definer set search_path = public as $$
declare s public.pipeline_stages := public._stage_for_manage(p_stage);
begin
  if char_length(trim(coalesce(p_name, ''))) not between 1 and 60 then
    raise exception 'Stage name must be 1–60 characters' using errcode = 'P0001';
  end if;
  update public.pipeline_stages set name = trim(p_name) where id = s.id;
end $$;

create or replace function public.add_stage(p_pipeline uuid, p_name text, p_after uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare p public.pipelines; pos int; nid uuid;
begin
  select * into p from public.pipelines where id = p_pipeline;
  if p.id is null then raise exception 'Pipeline not found' using errcode = 'P0001'; end if;
  perform public.require_perm(p.organization_id, 'pipelines.manage');
  if char_length(trim(coalesce(p_name, ''))) not between 1 and 60 then
    raise exception 'Stage name must be 1–60 characters' using errcode = 'P0001';
  end if;
  if (select count(*) from public.pipeline_stages where pipeline_id = p.id) >= 30 then
    raise exception 'A pipeline can have at most 30 stages' using errcode = 'P0001';
  end if;
  perform 1 from public.pipeline_stages where pipeline_id = p.id for update;
  select coalesce((select position from public.pipeline_stages where id = p_after and pipeline_id = p.id),
                  (select max(position) from public.pipeline_stages where pipeline_id = p.id), 0) into pos;
  update public.pipeline_stages set position = position + 1 where pipeline_id = p.id and position > pos;
  insert into public.pipeline_stages (organization_id, pipeline_id, name, kind, position)
  values (p.organization_id, p.id, trim(p_name), 'custom', pos + 1) returning id into nid;
  return nid;
end $$;

-- p_ids must be exactly the pipeline's stages, in the new order
create or replace function public.reorder_stages(p_pipeline uuid, p_ids uuid[]) returns void
language plpgsql security definer set search_path = public as $$
declare p public.pipelines; n int;
begin
  select * into p from public.pipelines where id = p_pipeline;
  if p.id is null then raise exception 'Pipeline not found' using errcode = 'P0001'; end if;
  perform public.require_perm(p.organization_id, 'pipelines.manage');
  perform 1 from public.pipeline_stages where pipeline_id = p.id for update;
  select count(*) into n from public.pipeline_stages where pipeline_id = p.id;
  if coalesce(array_length(p_ids, 1), 0) <> n
     or (select count(distinct x) from unnest(p_ids) x) <> n
     or exists (select 1 from unnest(p_ids) x where not exists (select 1 from public.pipeline_stages s where s.id = x and s.pipeline_id = p.id)) then
    raise exception 'Stage list is out of date — reload and try again' using errcode = '40001';
  end if;
  update public.pipeline_stages s set position = o.ord
  from unnest(p_ids) with ordinality as o(id, ord) where s.id = o.id and s.position is distinct from o.ord;
end $$;

-- Only custom stages can be deleted; their open deals move to p_move_to first.
create or replace function public.delete_stage(p_stage uuid, p_move_to uuid) returns int
language plpgsql security definer set search_path = public as $$
declare s public.pipeline_stages := public._stage_for_manage(p_stage); o record; n int := 0;
begin
  if s.kind <> 'custom' then
    raise exception 'Built-in stages can be renamed or reordered, not deleted (reports rely on them)' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.opportunities where stage_id = s.id) then
    if p_move_to is null or p_move_to = s.id
       or not exists (select 1 from public.pipeline_stages where id = p_move_to and pipeline_id = s.pipeline_id) then
      raise exception 'Choose another stage of this pipeline to move its deals to' using errcode = 'P0001';
    end if;
    for o in select id from public.opportunities where stage_id = s.id loop
      perform public._set_opportunity_stage(o.id, p_move_to, 'system');
      n := n + 1;
    end loop;
  end if;
  delete from public.pipeline_stages where id = s.id;
  update public.pipeline_stages t set position = r.rn
  from (select id, row_number() over (order by position) rn from public.pipeline_stages where pipeline_id = s.pipeline_id) r
  where t.id = r.id and t.position <> r.rn;
  return n;
end $$;

-- ---------------------------------------------------------------------
-- CSV import: rows are validated/deduped one by one via create_contact,
-- so permissions, offer access and dedupe rules are identical to the UI.
-- Row shape: {full_name, email, phone, tags, setter_email, closer_email,
--             utm_source, utm_medium, utm_campaign, channel}
-- ---------------------------------------------------------------------
create or replace function public.import_contacts(p_org uuid, p_offer uuid, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r jsonb; i int := 0; created int := 0; dupes int := 0; errors jsonb := '[]'; s uuid; c uuid; attr jsonb; t text[];
begin
  perform public.require_perm(p_org, 'contacts.import');
  if not public.can_access_offer(p_org, p_offer) then
    raise exception 'You don''t have access to this offer.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'Rows must be a list' using errcode = 'P0001'; end if;
  if jsonb_array_length(p_rows) > 2000 then raise exception 'Import at most 2,000 rows at a time' using errcode = 'P0001'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    i := i + 1;
    begin
      s := null; c := null;
      if nullif(trim(r->>'setter_email'), '') is not null then
        select m.user_id into s from public.organization_memberships m join public.profiles pr on pr.id = m.user_id
        where m.organization_id = p_org and m.status = 'active' and pr.email = lower(trim(r->>'setter_email'));
        if s is null then raise exception 'Setter % is not a member', r->>'setter_email' using errcode = 'P0001'; end if;
      end if;
      if nullif(trim(r->>'closer_email'), '') is not null then
        select m.user_id into c from public.organization_memberships m join public.profiles pr on pr.id = m.user_id
        where m.organization_id = p_org and m.status = 'active' and pr.email = lower(trim(r->>'closer_email'));
        if c is null then raise exception 'Closer % is not a member', r->>'closer_email' using errcode = 'P0001'; end if;
      end if;
      if nullif(trim(r->>'email'), '') is not null and trim(r->>'email') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
        raise exception 'Invalid email' using errcode = 'P0001';
      end if;
      t := array(select trim(x) from unnest(string_to_array(coalesce(r->>'tags', ''), ',')) x where trim(x) <> '' limit 20);
      attr := jsonb_strip_nulls(jsonb_build_object(
        'utm_source', nullif(trim(r->>'utm_source'), ''), 'utm_medium', nullif(trim(r->>'utm_medium'), ''),
        'utm_campaign', nullif(trim(r->>'utm_campaign'), ''), 'channel', nullif(trim(r->>'channel'), ''), 'import', true));
      perform public.create_contact(p_org, p_offer, left(trim(r->>'full_name'), 160),
        left(nullif(trim(r->>'email'), ''), 254), left(nullif(trim(r->>'phone'), ''), 32), s, c, t, attr);
      created := created + 1;
    exception
      when unique_violation then dupes := dupes + 1;
      when others then
        if jsonb_array_length(errors) < 100 then
          errors := errors || jsonb_build_object('row', i, 'error', sqlerrm);
        end if;
    end;
  end loop;
  return jsonb_build_object('total', i, 'created', created, 'duplicates', dupes,
                            'failed', i - created - dupes, 'errors', errors);
end $$;

revoke execute on function public.rename_stage(uuid, text), public.add_stage(uuid, text, uuid),
  public.reorder_stages(uuid, uuid[]), public.delete_stage(uuid, uuid), public.import_contacts(uuid, uuid, jsonb)
  from public, anon;
grant execute on function public.rename_stage(uuid, text), public.add_stage(uuid, text, uuid),
  public.reorder_stages(uuid, uuid[]), public.delete_stage(uuid, uuid), public.import_contacts(uuid, uuid, jsonb)
  to authenticated;
