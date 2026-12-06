-- =====================================================================
-- High-Ticket Sales OS — Phase 2: Core Sales Operations
-- contacts, attribution, pipelines/stages, opportunities, appointments,
-- post-call reports (transactional + idempotent), follow-ups, tasks,
-- activity timeline.
--
-- Write model: clients get SELECT (row-scoped by RLS) and NOTHING else on
-- these tables. Every write goes through a SECURITY DEFINER RPC that
-- re-checks permissions, so multi-row business rules live in one place.
-- =====================================================================

create extension if not exists btree_gist;

-- ---------------------------------------------------------------------
-- Permissions added in this phase
-- ---------------------------------------------------------------------
insert into public.permissions (key, description) values
  ('appointments.book', 'Book, cancel and reschedule appointments'),
  ('tasks.read_all',    'See every task and follow-up in the organization')
on conflict do nothing;

insert into public.role_permissions (role_key, permission_key) values
  ('super_admin','appointments.book'),('business_owner','appointments.book'),('sales_manager','appointments.book'),
  ('closer','appointments.book'),('setter','appointments.book'),('sdr','appointments.book'),
  ('super_admin','tasks.read_all'),('business_owner','tasks.read_all'),('sales_manager','tasks.read_all')
on conflict do nothing;

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------
-- Visibility rule shared by contacts / opportunities / appointments:
--   * org member AND
--   * (holds `perm_all` and can access the offer)  OR  is one of the assigned people
create or replace function public.can_see_assigned(org uuid, offer uuid, perm_all text, a uuid, b uuid, c uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_org_member(org) and (
    (public.has_permission(org, perm_all) and public.can_access_offer(org, offer))
    or auth.uid() = a or auth.uid() = b or auth.uid() = c)
$$;

create or replace function public.assert_active_member(org uuid, uid uuid, what text) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if uid is not null and not exists (select 1 from public.organization_memberships
      where organization_id = org and user_id = uid and status = 'active') then
    raise exception '% must be an active member of this organization', what using errcode = 'P0001';
  end if;
end $$;

create or replace function public.require_perm(org uuid, perm text) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if not public.has_permission(org, perm) then
    raise exception 'You don''t have permission to do that.' using errcode = '42501';
  end if;
end $$;

create or replace function public.normalize_phone(p text) returns text
language sql immutable as $$
  select nullif(regexp_replace(coalesce(p, ''), '[^0-9+]', '', 'g'), '')
$$;

-- ---------------------------------------------------------------------
-- Pipelines & stages (one default pipeline per offer, created automatically)
-- ---------------------------------------------------------------------
create table public.pipelines (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  offer_id        uuid not null,
  name            text not null check (char_length(name) between 1 and 80),
  is_default      boolean not null default false,
  created_at      timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, offer_id) references public.offers(organization_id, id) on delete cascade
);
create unique index pipelines_one_default on public.pipelines (offer_id) where is_default;

create table public.pipeline_stages (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  pipeline_id     uuid not null,
  name            text not null check (char_length(name) between 1 and 60),
  -- semantic state: automations and the post-call report target `kind`, never names
  kind            text not null check (kind in ('new','contacted','qualified','booked','showed','follow_up','won','lost','no_show','disqualified')),
  position        int  not null,
  created_at      timestamptz not null default now(),
  unique (organization_id, id),
  unique (pipeline_id, kind),
  foreign key (organization_id, pipeline_id) references public.pipelines(organization_id, id) on delete cascade
);

create or replace function public.create_default_pipeline() returns trigger
language plpgsql security definer set search_path = public as $$
declare pid uuid;
begin
  insert into public.pipelines (organization_id, offer_id, name, is_default)
  values (new.organization_id, new.id, 'Sales pipeline', true) returning id into pid;
  insert into public.pipeline_stages (organization_id, pipeline_id, name, kind, position)
  select new.organization_id, pid, s.name, s.kind, s.pos from (values
    ('New lead','new',1),('Contacted','contacted',2),('Qualified','qualified',3),('Call booked','booked',4),
    ('Showed','showed',5),('Follow-up','follow_up',6),('Won','won',7),('Lost','lost',8),
    ('No-show','no_show',9),('Disqualified','disqualified',10)) as s(name, kind, pos);
  return new;
end $$;
create trigger offers_default_pipeline after insert on public.offers
  for each row execute function public.create_default_pipeline();

-- backfill offers created before this migration
do $$
declare o record; pid uuid;
begin
  for o in select * from public.offers off where not exists (select 1 from public.pipelines p where p.offer_id = off.id) loop
    insert into public.pipelines (organization_id, offer_id, name, is_default)
    values (o.organization_id, o.id, 'Sales pipeline', true) returning id into pid;
    insert into public.pipeline_stages (organization_id, pipeline_id, name, kind, position)
    select o.organization_id, pid, s.name, s.kind, s.pos from (values
      ('New lead','new',1),('Contacted','contacted',2),('Qualified','qualified',3),('Call booked','booked',4),
      ('Showed','showed',5),('Follow-up','follow_up',6),('Won','won',7),('Lost','lost',8),
      ('No-show','no_show',9),('Disqualified','disqualified',10)) as s(name, kind, pos);
  end loop;
end $$;

create or replace function public.stage_by_kind(p_pipeline uuid, p_kind text) returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.pipeline_stages where pipeline_id = p_pipeline and kind = p_kind
$$;

-- ---------------------------------------------------------------------
-- Contacts & attribution
-- ---------------------------------------------------------------------
create table public.contacts (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  offer_id        uuid not null,
  full_name       text not null check (char_length(full_name) between 1 and 160),
  email           citext check (email is null or email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone           text check (phone is null or phone ~ '^\+?[0-9]{6,16}$'),
  timezone        text,
  tags            text[] not null default '{}',
  custom_fields   jsonb not null default '{}',
  owner_id        uuid references auth.users(id),
  setter_id       uuid references auth.users(id),
  closer_id       uuid references auth.users(id),
  created_by      uuid references auth.users(id),
  archived_at     timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, offer_id) references public.offers(organization_id, id) on delete cascade
);
create unique index contacts_email_unique on public.contacts (organization_id, email) where email is not null;
create index contacts_phone_idx on public.contacts (organization_id, phone) where phone is not null;
create index contacts_offer_idx on public.contacts (organization_id, offer_id, created_at desc);
create index contacts_name_idx on public.contacts (organization_id, lower(full_name));
create trigger contacts_updated_at before update on public.contacts for each row execute function public.set_updated_at();

-- append-only marketing touches; first/last touch are derived by ordering captured_at
create table public.contact_attributions (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  contact_id      uuid not null,
  touch_type      text not null default 'other' check (touch_type in ('first','last','other')),
  channel         text,
  utm_source      text, utm_medium text, utm_campaign text, utm_content text, utm_term text,
  campaign_id     text, adset_id text, ad_id text, creative_id text,
  funnel          text, landing_page text,
  source_system   text not null default 'manual',
  captured_at     timestamptz not null default now(),
  foreign key (organization_id, contact_id) references public.contacts(organization_id, id) on delete cascade
);
create index on public.contact_attributions (contact_id, captured_at);

-- ---------------------------------------------------------------------
-- Opportunities
-- ---------------------------------------------------------------------
create table public.opportunities (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  offer_id        uuid not null,
  contact_id      uuid not null,
  pipeline_id     uuid not null,
  stage_id        uuid not null,
  setter_id       uuid references auth.users(id),
  closer_id       uuid references auth.users(id),
  value           numeric(12,2) check (value is null or value >= 0),
  status          text not null default 'open' check (status in ('open','won','lost')),
  version         int not null default 1,
  closed_at       timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, offer_id)    references public.offers(organization_id, id) on delete cascade,
  foreign key (organization_id, contact_id)  references public.contacts(organization_id, id) on delete cascade,
  foreign key (organization_id, pipeline_id) references public.pipelines(organization_id, id),
  foreign key (organization_id, stage_id)    references public.pipeline_stages(organization_id, id)
);
create index on public.opportunities (organization_id, pipeline_id, stage_id);
create index on public.opportunities (contact_id);
create trigger opportunities_updated_at before update on public.opportunities for each row execute function public.set_updated_at();

create table public.pipeline_stage_history (
  id              bigint generated always as identity primary key,
  organization_id uuid not null,
  opportunity_id  uuid not null,
  from_stage_id   uuid,
  to_stage_id     uuid not null,
  source          text not null check (source in ('manual','automation','post_call_report','booking','system')),
  actor_id        uuid,
  created_at      timestamptz not null default now(),
  foreign key (organization_id, opportunity_id) references public.opportunities(organization_id, id) on delete cascade
);
create index on public.pipeline_stage_history (opportunity_id, created_at);

-- ---------------------------------------------------------------------
-- Appointments
-- ---------------------------------------------------------------------
create table public.appointments (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null,
  offer_id            uuid not null,
  contact_id          uuid not null,
  opportunity_id      uuid not null,
  closer_id           uuid not null references auth.users(id),
  setter_id           uuid references auth.users(id),
  starts_at           timestamptz not null,
  ends_at             timestamptz not null,
  -- 'pending outcome' is DERIVED: status = 'scheduled' and ends_at <= now()
  status              text not null default 'scheduled' check (status in ('scheduled','reported','cancelled','rescheduled')),
  meeting_url         text check (meeting_url is null or meeting_url ~ '^https?://'),
  notes               text check (notes is null or char_length(notes) <= 2000),
  rescheduled_from_id uuid references public.appointments(id),
  cancel_reason       text,
  created_by          uuid references auth.users(id),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  check (ends_at > starts_at and ends_at - starts_at <= interval '8 hours'),
  unique (organization_id, id),
  foreign key (organization_id, offer_id)       references public.offers(organization_id, id) on delete cascade,
  foreign key (organization_id, contact_id)     references public.contacts(organization_id, id) on delete cascade,
  foreign key (organization_id, opportunity_id) references public.opportunities(organization_id, id) on delete cascade,
  -- a closer can't be double-booked
  constraint appointments_no_double_booking exclude using gist
    (closer_id with =, tstzrange(starts_at, ends_at, '[)') with &&)
    where (status in ('scheduled','reported'))
);
create index on public.appointments (organization_id, starts_at);
create index on public.appointments (closer_id, status, ends_at);
create index on public.appointments (contact_id);
create trigger appointments_updated_at before update on public.appointments for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- Objections catalog (per org; seeded with defaults)
-- ---------------------------------------------------------------------
create table public.objections (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  label           text not null check (char_length(label) between 1 and 80),
  active          boolean not null default true,
  position        int not null default 0,
  unique (organization_id, label),
  unique (organization_id, id)
);

create or replace function public.seed_objections(org uuid) returns void
language sql security definer set search_path = public as $$
  insert into public.objections (organization_id, label, position)
  select org, l, p from (values ('Price / money',1),('Needs to think about it',2),('Partner / spouse decision',3),
    ('Timing',4),('Trust / skepticism',5),('Not a fit',6),('Already tried something similar',7)) v(l, p)
  on conflict do nothing
$$;
revoke execute on function public.seed_objections(uuid) from public, anon, authenticated;

create or replace function public.org_seed_objections() returns trigger
language plpgsql security definer set search_path = public as $$
begin perform public.seed_objections(new.id); return new; end $$;
create trigger organizations_seed_objections after insert on public.organizations
  for each row execute function public.org_seed_objections();
do $$ begin perform public.seed_objections(id) from public.organizations; end $$;

-- ---------------------------------------------------------------------
-- Post-call reports
-- ---------------------------------------------------------------------
create table public.call_outcomes (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null,
  appointment_id    uuid not null unique,         -- one CURRENT report per appointment
  offer_id          uuid not null,
  contact_id        uuid not null,
  opportunity_id    uuid not null,
  closer_id         uuid not null references auth.users(id),
  attendance        text not null check (attendance in ('showed','no_show','cancelled')),
  outcome           text check (outcome in ('won','lost','follow_up','disqualified')),
  qualification     text check (qualification in ('qualified','unqualified')),
  lead_score        smallint check (lead_score between 1 and 5),
  urgency           text check (urgency in ('low','medium','high')),
  stated_budget     numeric(12,2) check (stated_budget is null or stated_budget >= 0),
  main_objection_id uuid,
  reason            text check (reason is null or char_length(reason) <= 500),
  notes             text check (notes is null or char_length(notes) <= 5000),
  -- reported sale figures; Phase 4 turns these into verifiable transactions
  contract_value    numeric(12,2) check (contract_value is null or contract_value >= 0),
  cash_collected    numeric(12,2) check (cash_collected is null or cash_collected >= 0),
  payment_type      text check (payment_type in ('paid_in_full','payment_plan','deposit')),
  follow_up_at      timestamptz,
  revision          int not null default 1,
  reported_by       uuid not null references auth.users(id),
  reported_at       timestamptz not null default now(),
  check (attendance = 'showed' or outcome is null),
  check (attendance <> 'showed' or outcome is not null),
  check (outcome is distinct from 'won' or (contract_value > 0 and payment_type is not null)),
  check (outcome is distinct from 'follow_up' or follow_up_at is not null),
  check (cash_collected is null or contract_value is null or cash_collected <= contract_value),
  unique (organization_id, id),
  foreign key (organization_id, appointment_id) references public.appointments(organization_id, id) on delete cascade,
  foreign key (organization_id, opportunity_id) references public.opportunities(organization_id, id) on delete cascade,
  foreign key (organization_id, contact_id)     references public.contacts(organization_id, id) on delete cascade,
  foreign key (organization_id, main_objection_id) references public.objections(organization_id, id)
);
create index on public.call_outcomes (organization_id, reported_at desc);
create index on public.call_outcomes (closer_id, reported_at desc);

create table public.call_outcome_objections (
  organization_id uuid not null,
  call_outcome_id uuid not null,
  objection_id    uuid not null,
  primary key (call_outcome_id, objection_id),
  foreign key (organization_id, call_outcome_id) references public.call_outcomes(organization_id, id) on delete cascade,
  foreign key (organization_id, objection_id)    references public.objections(organization_id, id) on delete cascade
);

create table public.call_outcome_revisions (
  id              bigint generated always as identity primary key,
  organization_id uuid not null,
  call_outcome_id uuid not null,
  revision        int not null,
  snapshot        jsonb not null,               -- the row as it was BEFORE this revision replaced it
  changed_by      uuid,
  created_at      timestamptz not null default now(),
  unique (call_outcome_id, revision),
  foreign key (organization_id, call_outcome_id) references public.call_outcomes(organization_id, id) on delete cascade
);

-- idempotency ledger: one row per applied submission key
create table public.call_report_submissions (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 120),
  appointment_id  uuid not null,
  call_outcome_id uuid not null,
  response        jsonb not null,
  created_at      timestamptz not null default now(),
  primary key (organization_id, idempotency_key)
);

-- ---------------------------------------------------------------------
-- Follow-ups, tasks, activity timeline
-- ---------------------------------------------------------------------
create table public.follow_ups (
  id                     uuid primary key default gen_random_uuid(),
  organization_id        uuid not null,
  contact_id             uuid not null,
  opportunity_id         uuid,
  owner_id               uuid not null references auth.users(id),
  due_at                 timestamptz not null,
  status                 text not null default 'open' check (status in ('open','done','cancelled')),
  notes                  text,
  source_call_outcome_id uuid unique,           -- re-submitting a report never duplicates its follow-up
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  completed_at           timestamptz,
  unique (organization_id, id),
  foreign key (organization_id, contact_id) references public.contacts(organization_id, id) on delete cascade,
  foreign key (organization_id, source_call_outcome_id) references public.call_outcomes(organization_id, id) on delete cascade
);
create index on public.follow_ups (owner_id, status, due_at);
create trigger follow_ups_updated_at before update on public.follow_ups for each row execute function public.set_updated_at();

create table public.tasks (
  id                     uuid primary key default gen_random_uuid(),
  organization_id        uuid not null references public.organizations(id) on delete cascade,
  contact_id             uuid,
  assignee_id            uuid not null references auth.users(id),
  title                  text not null check (char_length(title) between 1 and 200),
  due_at                 timestamptz,
  status                 text not null default 'open' check (status in ('open','done','cancelled')),
  source_kind            text not null default 'manual' check (source_kind in ('manual','follow_up','rebook_no_show')),
  source_call_outcome_id uuid,
  created_by             uuid references auth.users(id),
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  completed_at           timestamptz,
  unique (source_call_outcome_id, source_kind),
  foreign key (organization_id, contact_id) references public.contacts(organization_id, id) on delete cascade
);
create index on public.tasks (assignee_id, status, due_at);
create trigger tasks_updated_at before update on public.tasks for each row execute function public.set_updated_at();

create table public.activity_logs (
  id              bigint generated always as identity primary key,
  organization_id uuid not null,
  contact_id      uuid not null,
  actor_id        uuid,
  kind            text not null,
  summary         text not null,
  data            jsonb not null default '{}',
  created_at      timestamptz not null default now(),
  foreign key (organization_id, contact_id) references public.contacts(organization_id, id) on delete cascade
);
create index on public.activity_logs (contact_id, created_at desc);

create or replace function public.log_activity(org uuid, contact uuid, k text, s text, d jsonb default '{}')
returns void language sql security definer set search_path = public as $$
  insert into public.activity_logs (organization_id, contact_id, actor_id, kind, summary, data)
  values (org, contact, auth.uid(), k, s, coalesce(d, '{}'))
$$;
revoke execute on function public.log_activity(uuid, uuid, text, text, jsonb) from public, anon, authenticated;

-- audit
create trigger audit_contacts      after insert or update or delete on public.contacts      for each row execute function public.audit_row_change();
create trigger audit_opportunities after insert or update or delete on public.opportunities for each row execute function public.audit_row_change();
create trigger audit_appointments  after insert or update or delete on public.appointments  for each row execute function public.audit_row_change();
create trigger audit_call_outcomes after insert or update or delete on public.call_outcomes for each row execute function public.audit_row_change();
create trigger audit_pipeline_stages after insert or update or delete on public.pipeline_stages for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------
-- Internal: move an opportunity to a stage (history + status), no auth checks
-- ---------------------------------------------------------------------
create or replace function public._set_opportunity_stage(p_opp uuid, p_stage uuid, p_source text, p_value numeric default null)
returns void language plpgsql security definer set search_path = public as $$
declare o public.opportunities; k text;
begin
  select * into o from public.opportunities where id = p_opp for update;
  select kind into k from public.pipeline_stages where id = p_stage and pipeline_id = o.pipeline_id;
  if k is null then raise exception 'Stage does not belong to this pipeline' using errcode = 'P0001'; end if;
  if o.stage_id = p_stage and p_value is null then return; end if;
  update public.opportunities set
    stage_id  = p_stage,
    status    = case k when 'won' then 'won' when 'lost' then 'lost' when 'disqualified' then 'lost' else 'open' end,
    closed_at = case when k in ('won','lost','disqualified') then coalesce(o.closed_at, now()) else null end,
    value     = coalesce(p_value, o.value),
    version   = o.version + 1
  where id = p_opp;
  if o.stage_id <> p_stage then
    insert into public.pipeline_stage_history (organization_id, opportunity_id, from_stage_id, to_stage_id, source, actor_id)
    values (o.organization_id, p_opp, o.stage_id, p_stage, p_source, auth.uid());
  end if;
end $$;
revoke execute on function public._set_opportunity_stage(uuid, uuid, text, numeric) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- RPC: create_contact (dedupe by email / phone; creates the opportunity)
-- ---------------------------------------------------------------------
create or replace function public.create_contact(
  p_org uuid, p_offer uuid, p_full_name text, p_email text default null, p_phone text default null,
  p_setter uuid default null, p_closer uuid default null, p_tags text[] default '{}',
  p_attribution jsonb default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  cid uuid; dup uuid; pid uuid; email_n citext := nullif(lower(trim(p_email)), ''); phone_n text := public.normalize_phone(p_phone);
  my_role text := public.current_role_in(p_org);
  setter uuid := p_setter;
begin
  perform public.require_perm(p_org, 'contacts.write');
  if not public.can_access_offer(p_org, p_offer) then
    raise exception 'You don''t have access to this offer.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.offers where id = p_offer and organization_id = p_org and status = 'active') then
    raise exception 'Offer is not active' using errcode = 'P0001';
  end if;
  if char_length(trim(coalesce(p_full_name, ''))) = 0 then raise exception 'Name is required' using errcode = 'P0001'; end if;
  -- setters/SDRs creating a lead are its setter unless one is given
  if setter is null and my_role in ('setter','sdr') then setter := auth.uid(); end if;
  perform public.assert_active_member(p_org, setter, 'Setter');
  perform public.assert_active_member(p_org, p_closer, 'Closer');

  select id into dup from public.contacts where organization_id = p_org
    and ((email_n is not null and email = email_n) or (phone_n is not null and phone = phone_n)) limit 1;
  if dup is not null then
    raise exception 'A contact with this email or phone already exists' using errcode = '23505', hint = dup::text;
  end if;

  insert into public.contacts (organization_id, offer_id, full_name, email, phone, tags, owner_id, setter_id, closer_id, created_by)
  values (p_org, p_offer, trim(p_full_name), email_n, phone_n, coalesce(p_tags, '{}'), auth.uid(), setter, p_closer, auth.uid())
  returning id into cid;

  if p_attribution is not null and p_attribution <> '{}'::jsonb then
    insert into public.contact_attributions (organization_id, contact_id, touch_type, channel, utm_source, utm_medium,
      utm_campaign, utm_content, utm_term, campaign_id, adset_id, ad_id, creative_id, funnel, landing_page, source_system)
    values (p_org, cid, 'first', p_attribution->>'channel', p_attribution->>'utm_source', p_attribution->>'utm_medium',
      p_attribution->>'utm_campaign', p_attribution->>'utm_content', p_attribution->>'utm_term', p_attribution->>'campaign_id',
      p_attribution->>'adset_id', p_attribution->>'ad_id', p_attribution->>'creative_id', p_attribution->>'funnel',
      p_attribution->>'landing_page', coalesce(p_attribution->>'source_system', 'manual'));
  end if;

  select id into pid from public.pipelines where offer_id = p_offer and is_default;
  insert into public.opportunities (organization_id, offer_id, contact_id, pipeline_id, stage_id, setter_id, closer_id)
  values (p_org, p_offer, cid, pid, public.stage_by_kind(pid, 'new'), setter, p_closer);

  perform public.log_activity(p_org, cid, 'contact.created', 'Contact created');
  perform public.emit_event(p_org, 'contact.created', 'contact', cid, jsonb_build_object('offer_id', p_offer), 'contact.created:' || cid);
  return cid;
end $$;

-- ---------------------------------------------------------------------
-- RPC: update_contact
-- ---------------------------------------------------------------------
create or replace function public.update_contact(
  p_contact uuid, p_full_name text, p_email text, p_phone text, p_setter uuid, p_closer uuid, p_tags text[])
returns void language plpgsql security definer set search_path = public as $$
declare c public.contacts; email_n citext := nullif(lower(trim(p_email)), ''); phone_n text := public.normalize_phone(p_phone); dup uuid;
begin
  select * into c from public.contacts where id = p_contact for update;
  if c.id is null or not public.can_see_assigned(c.organization_id, c.offer_id, 'contacts.read_all', c.owner_id, c.setter_id, c.closer_id) then
    raise exception 'Contact not found' using errcode = 'P0002';
  end if;
  perform public.require_perm(c.organization_id, 'contacts.write');
  perform public.assert_active_member(c.organization_id, p_setter, 'Setter');
  perform public.assert_active_member(c.organization_id, p_closer, 'Closer');
  select id into dup from public.contacts where organization_id = c.organization_id and id <> c.id
    and ((email_n is not null and email = email_n) or (phone_n is not null and phone = phone_n)) limit 1;
  if dup is not null then
    raise exception 'A contact with this email or phone already exists' using errcode = '23505', hint = dup::text;
  end if;
  update public.contacts set full_name = trim(p_full_name), email = email_n, phone = phone_n,
    setter_id = p_setter, closer_id = p_closer, tags = coalesce(p_tags, '{}') where id = c.id;
  update public.opportunities set setter_id = coalesce(p_setter, setter_id), closer_id = coalesce(p_closer, closer_id)
    where contact_id = c.id and status = 'open';
  perform public.log_activity(c.organization_id, c.id, 'contact.updated', 'Contact details updated');
end $$;

-- ---------------------------------------------------------------------
-- RPC: add_contact_note
-- ---------------------------------------------------------------------
create or replace function public.add_contact_note(p_contact uuid, p_body text)
returns void language plpgsql security definer set search_path = public as $$
declare c public.contacts;
begin
  select * into c from public.contacts where id = p_contact;
  if c.id is null or not public.can_see_assigned(c.organization_id, c.offer_id, 'contacts.read_all', c.owner_id, c.setter_id, c.closer_id) then
    raise exception 'Contact not found' using errcode = 'P0002';
  end if;
  perform public.require_perm(c.organization_id, 'contacts.write');
  if char_length(trim(coalesce(p_body, ''))) not between 1 and 5000 then raise exception 'Note must be 1–5000 characters' using errcode = 'P0001'; end if;
  perform public.log_activity(c.organization_id, c.id, 'note', trim(p_body));
end $$;

-- ---------------------------------------------------------------------
-- RPC: move_opportunity (optimistic locking via version)
-- ---------------------------------------------------------------------
create or replace function public.move_opportunity(p_opp uuid, p_stage uuid, p_expected_version int)
returns int language plpgsql security definer set search_path = public as $$
declare o public.opportunities; v int;
begin
  select * into o from public.opportunities where id = p_opp for update;
  if o.id is null or not public.can_see_assigned(o.organization_id, o.offer_id, 'contacts.read_all', o.setter_id, o.closer_id, null) then
    raise exception 'Opportunity not found' using errcode = 'P0002';
  end if;
  perform public.require_perm(o.organization_id, 'contacts.write');
  if o.version <> p_expected_version then
    raise exception 'This deal was changed by someone else. Refresh and try again.' using errcode = '40001';
  end if;
  perform public._set_opportunity_stage(p_opp, p_stage, 'manual');
  select version into v from public.opportunities where id = p_opp;
  perform public.log_activity(o.organization_id, o.contact_id, 'stage.changed',
    'Moved to ' || (select name from public.pipeline_stages where id = p_stage));
  return v;
end $$;

-- ---------------------------------------------------------------------
-- RPC: book / cancel / reschedule appointments
-- ---------------------------------------------------------------------
create or replace function public.book_appointment(
  p_contact uuid, p_closer uuid, p_starts_at timestamptz, p_minutes int default 60,
  p_meeting_url text default null, p_notes text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare c public.contacts; o public.opportunities; aid uuid; setter uuid; kind_now text; my_role text;
begin
  select * into c from public.contacts where id = p_contact;
  if c.id is null or not public.can_see_assigned(c.organization_id, c.offer_id, 'contacts.read_all', c.owner_id, c.setter_id, c.closer_id) then
    raise exception 'Contact not found' using errcode = 'P0002';
  end if;
  perform public.require_perm(c.organization_id, 'appointments.book');
  if p_minutes not between 10 and 480 then raise exception 'Duration must be 10–480 minutes' using errcode = 'P0001'; end if;
  if p_starts_at < now() - interval '5 minutes' then raise exception 'Cannot book in the past' using errcode = 'P0001'; end if;
  -- the closer must be an active member who can run calls
  if not exists (select 1 from public.organization_memberships m join public.role_permissions rp on rp.role_key = m.role_key
                 where m.organization_id = c.organization_id and m.user_id = p_closer and m.status = 'active'
                   and rp.permission_key = 'call_outcomes.report') then
    raise exception 'Choose a closer who can run sales calls' using errcode = 'P0001';
  end if;
  my_role := public.current_role_in(c.organization_id);
  setter := coalesce(c.setter_id, case when my_role in ('setter','sdr') then auth.uid() end);

  -- latest open opportunity for this contact+offer, or a new one
  select * into o from public.opportunities where contact_id = c.id and offer_id = c.offer_id and status = 'open'
    order by created_at desc limit 1 for update;
  if o.id is null then
    insert into public.opportunities (organization_id, offer_id, contact_id, pipeline_id, stage_id, setter_id, closer_id)
    select c.organization_id, c.offer_id, c.id, p.id, public.stage_by_kind(p.id, 'new'), setter, p_closer
      from public.pipelines p where p.offer_id = c.offer_id and p.is_default
    returning * into o;
  end if;

  begin
    insert into public.appointments (organization_id, offer_id, contact_id, opportunity_id, closer_id, setter_id,
      starts_at, ends_at, meeting_url, notes, created_by)
    values (c.organization_id, c.offer_id, c.id, o.id, p_closer, setter, p_starts_at,
      p_starts_at + make_interval(mins => p_minutes), nullif(trim(p_meeting_url), ''), nullif(trim(p_notes), ''), auth.uid())
    returning id into aid;
  exception when exclusion_violation then
    raise exception 'That closer already has a call at this time' using errcode = 'P0001';
  end;

  update public.contacts set closer_id = p_closer, setter_id = coalesce(setter_id, setter) where id = c.id;
  update public.opportunities set closer_id = p_closer, setter_id = coalesce(setter_id, setter) where id = o.id;
  select s.kind into kind_now from public.pipeline_stages s where s.id = o.stage_id;
  if kind_now in ('new','contacted','qualified','follow_up','no_show') then
    perform public._set_opportunity_stage(o.id, public.stage_by_kind(o.pipeline_id, 'booked'), 'booking');
  end if;
  perform public.log_activity(c.organization_id, c.id, 'appointment.booked',
    'Call booked for ' || to_char(p_starts_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC', jsonb_build_object('appointment_id', aid));
  perform public.emit_event(c.organization_id, 'appointment.booked', 'appointment', aid,
    jsonb_build_object('closer_id', p_closer, 'starts_at', p_starts_at), 'appointment.booked:' || aid);
  return aid;
end $$;

create or replace function public._appointment_for_write(p_appt uuid) returns public.appointments
language plpgsql security definer set search_path = public as $$
declare a public.appointments;
begin
  select * into a from public.appointments where id = p_appt for update;
  if a.id is null or not public.can_see_assigned(a.organization_id, a.offer_id, 'appointments.read_all', a.closer_id, a.setter_id, null) then
    raise exception 'Appointment not found' using errcode = 'P0002';
  end if;
  perform public.require_perm(a.organization_id, 'appointments.book');
  if a.status <> 'scheduled' then raise exception 'Only scheduled calls can be changed' using errcode = 'P0001'; end if;
  return a;
end $$;
revoke execute on function public._appointment_for_write(uuid) from public, anon, authenticated;

create or replace function public.cancel_appointment(p_appt uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare a public.appointments := public._appointment_for_write(p_appt);
begin
  update public.appointments set status = 'cancelled', cancel_reason = nullif(trim(p_reason), '') where id = a.id;
  perform public.log_activity(a.organization_id, a.contact_id, 'appointment.cancelled',
    'Call cancelled' || coalesce(': ' || nullif(trim(p_reason), ''), ''), jsonb_build_object('appointment_id', a.id));
  perform public.emit_event(a.organization_id, 'appointment.cancelled', 'appointment', a.id, '{}', 'appointment.cancelled:' || a.id);
end $$;

create or replace function public.reschedule_appointment(p_appt uuid, p_starts_at timestamptz, p_minutes int default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare a public.appointments := public._appointment_for_write(p_appt); nid uuid; mins int;
begin
  if p_starts_at < now() - interval '5 minutes' then raise exception 'Cannot book in the past' using errcode = 'P0001'; end if;
  mins := coalesce(p_minutes, (extract(epoch from a.ends_at - a.starts_at) / 60)::int);
  update public.appointments set status = 'rescheduled' where id = a.id;
  begin
    insert into public.appointments (organization_id, offer_id, contact_id, opportunity_id, closer_id, setter_id,
      starts_at, ends_at, meeting_url, notes, rescheduled_from_id, created_by)
    values (a.organization_id, a.offer_id, a.contact_id, a.opportunity_id, a.closer_id, a.setter_id,
      p_starts_at, p_starts_at + make_interval(mins => mins), a.meeting_url, a.notes, a.id, auth.uid())
    returning id into nid;
  exception when exclusion_violation then
    raise exception 'That closer already has a call at this time' using errcode = 'P0001';
  end;
  perform public.log_activity(a.organization_id, a.contact_id, 'appointment.rescheduled',
    'Call rescheduled to ' || to_char(p_starts_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC', jsonb_build_object('appointment_id', nid));
  perform public.emit_event(a.organization_id, 'appointment.rescheduled', 'appointment', nid,
    jsonb_build_object('from', a.id), 'appointment.rescheduled:' || nid);
  return nid;
end $$;

-- ---------------------------------------------------------------------
-- RPC: submit_post_call_report — ONE transaction, idempotent by key.
--   Same key again              → returns the stored response, changes nothing.
--   New key, report exists      → revision (old row snapshotted), effects re-derived.
-- ---------------------------------------------------------------------
create or replace function public.submit_post_call_report(p_appointment uuid, p_payload jsonb, p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  a public.appointments; c public.contacts; prev public.call_outcomes; co public.call_outcomes;
  prior jsonb; resp jsonb; uid uuid := auth.uid();
  v_att text := p_payload->>'attendance';
  v_out text := nullif(p_payload->>'outcome', '');
  v_fu timestamptz := nullif(p_payload->>'follow_up_at', '')::timestamptz;
  v_main uuid := nullif(p_payload->>'main_objection_id', '')::uuid;
  v_objs uuid[] := coalesce(array(select jsonb_array_elements_text(coalesce(p_payload->'objection_ids', '[]'))::uuid), '{}');
  stage_kind text; fu_id uuid; task_id uuid; is_edit boolean;
begin
  if uid is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 120 then
    raise exception 'Invalid idempotency key' using errcode = 'P0001';
  end if;

  -- 1. lock the appointment: concurrent submissions for it serialize here
  select * into a from public.appointments where id = p_appointment for update;
  if a.id is null or not public.can_see_assigned(a.organization_id, a.offer_id, 'appointments.read_all', a.closer_id, a.setter_id, null) then
    raise exception 'Appointment not found' using errcode = 'P0002';
  end if;

  -- 2. idempotent replay
  select response into prior from public.call_report_submissions
    where organization_id = a.organization_id and idempotency_key = p_idempotency_key;
  if prior is not null then
    if (prior->>'appointment_id')::uuid <> a.id then
      raise exception 'Idempotency key already used for another call' using errcode = 'P0001';
    end if;
    return prior || jsonb_build_object('replayed', true);
  end if;

  -- authorization: the call's closer (with report permission) or someone with edit_any
  if not ((a.closer_id = uid and public.has_permission(a.organization_id, 'call_outcomes.report'))
          or public.has_permission(a.organization_id, 'call_outcomes.edit_any')) then
    raise exception 'Only the closer on this call (or a manager) can report it' using errcode = '42501';
  end if;
  if a.status not in ('scheduled','reported') then
    raise exception 'This call was % and cannot be reported', a.status using errcode = 'P0001';
  end if;
  if a.starts_at > now() then raise exception 'You can report a call once it has started' using errcode = 'P0001'; end if;

  -- validation (CHECK constraints are the backstop; these give readable messages)
  if v_att not in ('showed','no_show','cancelled') or v_att is null then raise exception 'Choose whether the lead showed' using errcode = 'P0001'; end if;
  if v_att = 'showed' and v_out is null then raise exception 'Choose the call outcome' using errcode = 'P0001'; end if;
  if v_att <> 'showed' then v_out := null; end if;
  if v_out = 'won' and (coalesce((p_payload->>'contract_value')::numeric, 0) <= 0 or nullif(p_payload->>'payment_type', '') is null) then
    raise exception 'A won call needs the contract value and payment type' using errcode = 'P0001';
  end if;
  if v_out = 'follow_up' and (v_fu is null or v_fu <= now()) then
    raise exception 'Pick a future date for the follow-up' using errcode = 'P0001';
  end if;
  if v_main is not null and not (v_main = any(v_objs)) then v_objs := v_objs || v_main; end if;

  select * into c from public.contacts where id = a.contact_id;
  select * into prev from public.call_outcomes where appointment_id = a.id for update;
  is_edit := prev.id is not null;

  -- 3. upsert the current report; snapshot the previous one
  if is_edit then
    insert into public.call_outcome_revisions (organization_id, call_outcome_id, revision, snapshot, changed_by)
    values (a.organization_id, prev.id, prev.revision, to_jsonb(prev)
              || jsonb_build_object('objection_ids', (select coalesce(jsonb_agg(objection_id), '[]') from public.call_outcome_objections where call_outcome_id = prev.id)),
            uid);
  end if;
  insert into public.call_outcomes as t (organization_id, appointment_id, offer_id, contact_id, opportunity_id, closer_id,
    attendance, outcome, qualification, lead_score, urgency, stated_budget, main_objection_id, reason, notes,
    contract_value, cash_collected, payment_type, follow_up_at, revision, reported_by, reported_at)
  values (a.organization_id, a.id, a.offer_id, a.contact_id, a.opportunity_id, a.closer_id,
    v_att, v_out,
    case when v_att = 'showed' then nullif(p_payload->>'qualification', '') end,
    case when v_att = 'showed' then nullif(p_payload->>'lead_score', '')::smallint end,
    case when v_att = 'showed' then nullif(p_payload->>'urgency', '') end,
    case when v_att = 'showed' then nullif(p_payload->>'stated_budget', '')::numeric end,
    case when v_att = 'showed' then v_main end,
    nullif(trim(p_payload->>'reason'), ''), nullif(trim(p_payload->>'notes'), ''),
    case when v_out = 'won' then nullif(p_payload->>'contract_value', '')::numeric end,
    case when v_out = 'won' then coalesce(nullif(p_payload->>'cash_collected', '')::numeric, 0) end,
    case when v_out = 'won' then nullif(p_payload->>'payment_type', '') end,
    case when v_out = 'follow_up' then v_fu end,
    1, uid, now())
  on conflict (appointment_id) do update set
    attendance = excluded.attendance, outcome = excluded.outcome, qualification = excluded.qualification,
    lead_score = excluded.lead_score, urgency = excluded.urgency, stated_budget = excluded.stated_budget,
    main_objection_id = excluded.main_objection_id, reason = excluded.reason, notes = excluded.notes,
    contract_value = excluded.contract_value, cash_collected = excluded.cash_collected, payment_type = excluded.payment_type,
    follow_up_at = excluded.follow_up_at, revision = t.revision + 1, reported_by = excluded.reported_by, reported_at = now()
  returning * into co;

  delete from public.call_outcome_objections where call_outcome_id = co.id;
  if v_att = 'showed' and array_length(v_objs, 1) > 0 then
    insert into public.call_outcome_objections (organization_id, call_outcome_id, objection_id)
    select a.organization_id, co.id, o.id from public.objections o
    where o.organization_id = a.organization_id and o.id = any(v_objs);
  end if;

  -- 4. appointment status
  update public.appointments set status = case when v_att = 'cancelled' then 'cancelled' else 'reported' end
  where id = a.id;

  -- 5. opportunity stage via stage KIND (history source = post_call_report)
  stage_kind := case
    when v_att = 'no_show' then 'no_show'
    when v_att = 'cancelled' then null
    when v_out = 'won' then 'won'
    when v_out = 'lost' then 'lost'
    when v_out = 'disqualified' then 'disqualified'
    when v_out = 'follow_up' then 'follow_up' end;
  if stage_kind is not null then
    perform public._set_opportunity_stage(a.opportunity_id,
      public.stage_by_kind((select pipeline_id from public.opportunities where id = a.opportunity_id), stage_kind),
      'post_call_report', case when v_out = 'won' then co.contract_value end);
  end if;

  -- 6. follow-up + task (unique per report → re-submits never duplicate); cancel if no longer applicable
  if v_out = 'follow_up' then
    insert into public.follow_ups (organization_id, contact_id, opportunity_id, owner_id, due_at, notes, source_call_outcome_id)
    values (a.organization_id, a.contact_id, a.opportunity_id, a.closer_id, v_fu, co.reason, co.id)
    on conflict (source_call_outcome_id) do update set due_at = excluded.due_at, status = 'open', notes = excluded.notes, completed_at = null
    returning id into fu_id;
    insert into public.tasks (organization_id, contact_id, assignee_id, title, due_at, source_kind, source_call_outcome_id, created_by)
    values (a.organization_id, a.contact_id, a.closer_id, 'Follow up with ' || c.full_name, v_fu, 'follow_up', co.id, uid)
    on conflict (source_call_outcome_id, source_kind) do update set due_at = excluded.due_at, status = 'open', completed_at = null
    returning id into task_id;
  else
    update public.follow_ups set status = 'cancelled' where source_call_outcome_id = co.id and status = 'open';
    update public.tasks set status = 'cancelled' where source_call_outcome_id = co.id and source_kind = 'follow_up' and status = 'open';
  end if;

  if v_att = 'no_show' then
    insert into public.tasks (organization_id, contact_id, assignee_id, title, due_at, source_kind, source_call_outcome_id, created_by)
    values (a.organization_id, a.contact_id, coalesce(a.setter_id, a.closer_id), 'Re-book no-show: ' || c.full_name,
            now() + interval '1 day', 'rebook_no_show', co.id, uid)
    on conflict (source_call_outcome_id, source_kind) do update set status = 'open', completed_at = null
    returning id into task_id;
  else
    update public.tasks set status = 'cancelled' where source_call_outcome_id = co.id and source_kind = 'rebook_no_show' and status = 'open';
  end if;

  -- 7. timeline + outbox
  perform public.log_activity(a.organization_id, a.contact_id, 'call.reported',
    case when is_edit then 'Call report edited: ' else 'Call reported: ' end ||
    case v_att when 'no_show' then 'no-show' when 'cancelled' then 'cancelled'
      else replace(v_out, '_', '-') ||
        case when v_out = 'won' then ' (' || co.contract_value::text || ')' else '' end end,
    jsonb_build_object('appointment_id', a.id, 'call_outcome_id', co.id, 'revision', co.revision));
  perform public.emit_event(a.organization_id, 'call_outcome.reported', 'call_outcome', co.id,
    jsonb_build_object('appointment_id', a.id, 'attendance', v_att, 'outcome', v_out, 'revision', co.revision,
                       'contract_value', co.contract_value, 'cash_collected', co.cash_collected),
    'call_outcome.reported:' || co.id || ':' || co.revision);

  resp := jsonb_build_object('call_outcome_id', co.id, 'appointment_id', a.id, 'revision', co.revision,
    'attendance', v_att, 'outcome', v_out, 'follow_up_id', fu_id, 'replayed', false);
  insert into public.call_report_submissions (organization_id, idempotency_key, appointment_id, call_outcome_id, response)
  values (a.organization_id, p_idempotency_key, a.id, co.id, resp);
  return resp;
end $$;

-- ---------------------------------------------------------------------
-- RPC: tasks & follow-ups
-- ---------------------------------------------------------------------
create or replace function public.create_task(p_org uuid, p_title text, p_due_at timestamptz default null,
  p_contact uuid default null, p_assignee uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare tid uuid; who uuid := coalesce(p_assignee, auth.uid());
begin
  if not public.is_org_member(p_org) then raise exception 'You don''t have permission to do that.' using errcode = '42501'; end if;
  if who <> auth.uid() and not public.has_permission(p_org, 'tasks.read_all') then
    raise exception 'Only managers can assign tasks to others' using errcode = '42501';
  end if;
  perform public.assert_active_member(p_org, who, 'Assignee');
  if p_contact is not null and not exists (select 1 from public.contacts c where c.id = p_contact and c.organization_id = p_org
      and public.can_see_assigned(c.organization_id, c.offer_id, 'contacts.read_all', c.owner_id, c.setter_id, c.closer_id)) then
    raise exception 'Contact not found' using errcode = 'P0002';
  end if;
  insert into public.tasks (organization_id, contact_id, assignee_id, title, due_at, created_by)
  values (p_org, p_contact, who, trim(p_title), p_due_at, auth.uid()) returning id into tid;
  return tid;
end $$;

create or replace function public.set_task_status(p_task uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
declare t public.tasks;
begin
  select * into t from public.tasks where id = p_task for update;
  if t.id is null or not (t.assignee_id = auth.uid() or public.has_permission(t.organization_id, 'tasks.read_all'))
     or not public.is_org_member(t.organization_id) then
    raise exception 'Task not found' using errcode = 'P0002';
  end if;
  if p_status not in ('open','done','cancelled') then raise exception 'Invalid status' using errcode = 'P0001'; end if;
  update public.tasks set status = p_status, completed_at = case when p_status = 'done' then now() end where id = t.id;
  -- completing a follow-up task completes its follow-up
  if t.source_kind = 'follow_up' then
    update public.follow_ups set status = p_status, completed_at = case when p_status = 'done' then now() end
    where source_call_outcome_id = t.source_call_outcome_id;
  end if;
  if t.contact_id is not null and p_status = 'done' then
    perform public.log_activity(t.organization_id, t.contact_id, 'task.done', 'Task done: ' || t.title);
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Pending outcomes (derived, never stored)
-- ---------------------------------------------------------------------
create view public.v_pending_outcomes with (security_invoker = true) as
  select a.id, a.organization_id, a.offer_id, a.contact_id, a.closer_id, a.setter_id, a.starts_at, a.ends_at,
         now() - a.ends_at as overdue_by
  from public.appointments a
  where a.status = 'scheduled' and a.ends_at <= now();

-- ---------------------------------------------------------------------
-- RLS: read-only for clients, every write through the RPCs above
-- ---------------------------------------------------------------------
alter table public.pipelines               enable row level security;
alter table public.pipeline_stages         enable row level security;
alter table public.contacts                enable row level security;
alter table public.contact_attributions    enable row level security;
alter table public.opportunities           enable row level security;
alter table public.pipeline_stage_history  enable row level security;
alter table public.appointments            enable row level security;
alter table public.objections              enable row level security;
alter table public.call_outcomes           enable row level security;
alter table public.call_outcome_objections enable row level security;
alter table public.call_outcome_revisions  enable row level security;
alter table public.call_report_submissions enable row level security;
alter table public.follow_ups              enable row level security;
alter table public.tasks                   enable row level security;
alter table public.activity_logs           enable row level security;

create policy pipelines_select on public.pipelines for select to authenticated
  using (public.is_org_member(organization_id) and public.can_access_offer(organization_id, offer_id)
         or exists (select 1 from public.opportunities o where o.pipeline_id = pipelines.id
                    and (o.setter_id = auth.uid() or o.closer_id = auth.uid())));
create policy stages_select on public.pipeline_stages for select to authenticated
  using (public.is_org_member(organization_id));
create policy contacts_select on public.contacts for select to authenticated
  using (public.can_see_assigned(organization_id, offer_id, 'contacts.read_all', owner_id, setter_id, closer_id));
create policy attributions_select on public.contact_attributions for select to authenticated
  using (exists (select 1 from public.contacts c where c.id = contact_id));
create policy opportunities_select on public.opportunities for select to authenticated
  using (public.can_see_assigned(organization_id, offer_id, 'contacts.read_all', setter_id, closer_id, null)
         or exists (select 1 from public.contacts c where c.id = contact_id));
create policy stage_history_select on public.pipeline_stage_history for select to authenticated
  using (exists (select 1 from public.opportunities o where o.id = opportunity_id));
create policy appointments_select on public.appointments for select to authenticated
  using (public.can_see_assigned(organization_id, offer_id, 'appointments.read_all', closer_id, setter_id, null));
create policy objections_select on public.objections for select to authenticated
  using (public.is_org_member(organization_id));
create policy objections_write on public.objections for all to authenticated
  using (public.has_permission(organization_id, 'pipelines.manage'))
  with check (public.has_permission(organization_id, 'pipelines.manage'));
create policy outcomes_select on public.call_outcomes for select to authenticated
  using (exists (select 1 from public.appointments a where a.id = appointment_id));
create policy outcome_objections_select on public.call_outcome_objections for select to authenticated
  using (exists (select 1 from public.call_outcomes o where o.id = call_outcome_id));
create policy outcome_revisions_select on public.call_outcome_revisions for select to authenticated
  using (exists (select 1 from public.call_outcomes o where o.id = call_outcome_id));
-- call_report_submissions: no policy → not readable by clients
create policy follow_ups_select on public.follow_ups for select to authenticated
  using (public.is_org_member(organization_id) and (owner_id = auth.uid() or public.has_permission(organization_id, 'tasks.read_all')));
create policy tasks_select on public.tasks for select to authenticated
  using (public.is_org_member(organization_id) and (assignee_id = auth.uid() or public.has_permission(organization_id, 'tasks.read_all')));
create policy activity_select on public.activity_logs for select to authenticated
  using (exists (select 1 from public.contacts c where c.id = contact_id));

do $$
declare t text;
begin
  foreach t in array array['pipelines','pipeline_stages','contacts','contact_attributions','opportunities',
    'pipeline_stage_history','appointments','call_outcomes','call_outcome_objections','call_outcome_revisions',
    'call_report_submissions','follow_ups','tasks','activity_logs','objections'] loop
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
grant insert, update, delete on public.objections to authenticated;
revoke all on public.call_report_submissions from authenticated;
revoke all on public.v_pending_outcomes from anon, authenticated;
grant select on public.v_pending_outcomes to authenticated;

-- internal helpers are not client-callable
revoke execute on function public.assert_active_member(uuid, uuid, text) from public, anon, authenticated;
revoke execute on function public.require_perm(uuid, text) from public, anon, authenticated;
revoke execute on function public.create_default_pipeline() from public, anon, authenticated;
revoke execute on function public.org_seed_objections() from public, anon, authenticated;
revoke execute on function public.stage_by_kind(uuid, text) from public, anon, authenticated;

-- client RPCs: authenticated only
do $$
declare f text;
begin
  foreach f in array array[
    'create_contact(uuid,uuid,text,text,text,uuid,uuid,text[],jsonb)',
    'update_contact(uuid,text,text,text,uuid,uuid,text[])',
    'add_contact_note(uuid,text)',
    'move_opportunity(uuid,uuid,int)',
    'book_appointment(uuid,uuid,timestamptz,int,text,text)',
    'cancel_appointment(uuid,text)',
    'reschedule_appointment(uuid,timestamptz,int)',
    'submit_post_call_report(uuid,jsonb,text)',
    'create_task(uuid,text,timestamptz,uuid,uuid)',
    'set_task_status(uuid,text)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- Realtime: appointments/tasks change live in the UI (no-op if the publication doesn't exist)
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.appointments, public.tasks, public.opportunities;
  end if;
end $$;
