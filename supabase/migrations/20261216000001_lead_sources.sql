-- Inbound lead sources: an external system (GoHighLevel workflow webhook, Zapier,
-- a form) POSTs each new lead to /api/inbound/leads/<token>. The token is shown
-- once on creation; only its SHA-256 is stored (private schema). Leads are
-- matched to existing contacts by external id, then email, then phone: matches
-- are enriched (missing email/phone, tags), new ones get a contact + open deal.

create table public.lead_sources (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  offer_id         uuid not null,
  name             text not null check (char_length(name) between 1 and 80),
  kind             text not null default 'ghl' check (kind in ('ghl','webhook')),
  token_hint       text not null,
  status           text not null default 'active' check (status in ('active','disabled')),
  received_count   int not null default 0,
  last_received_at timestamptz,
  created_by       uuid references auth.users(id),
  created_at       timestamptz not null default now(),
  foreign key (organization_id, offer_id) references public.offers(organization_id, id) on delete cascade
);
create index on public.lead_sources (organization_id);

create table private.lead_source_tokens (
  source_id  uuid primary key references public.lead_sources(id) on delete cascade,
  token_hash bytea not null unique
);
alter table private.lead_source_tokens enable row level security;

-- external id → contact, per source (GHL contact id)
create table public.lead_source_links (
  source_id   uuid not null references public.lead_sources(id) on delete cascade,
  external_id text not null,
  contact_id  uuid not null references public.contacts(id) on delete cascade,
  primary key (source_id, external_id)
);
alter table public.lead_source_links enable row level security;   -- internal only

create table public.inbound_leads (
  id              bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  source_id       uuid not null references public.lead_sources(id) on delete cascade,
  result          text not null check (result in ('created','updated','rejected')),
  contact_id      uuid references public.contacts(id) on delete set null,
  summary         text,
  error           text,
  received_at     timestamptz not null default now()
);
create index on public.inbound_leads (source_id, received_at desc);
create index on public.inbound_leads (organization_id, received_at desc);

alter table public.lead_sources enable row level security;
alter table public.inbound_leads enable row level security;
create policy lead_sources_read on public.lead_sources for select to authenticated
  using (public.has_permission(organization_id, 'integrations.manage'));
create policy inbound_leads_read on public.inbound_leads for select to authenticated
  using (public.has_permission(organization_id, 'integrations.manage'));
revoke all on public.lead_sources, public.inbound_leads, public.lead_source_links from anon, authenticated;
grant select on public.lead_sources, public.inbound_leads to authenticated;

-- ---------------------------------------------------------------------
-- Management RPCs (integrations.manage)
-- ---------------------------------------------------------------------
create or replace function public.create_lead_source(p_org uuid, p_offer uuid, p_name text, p_kind text default 'ghl')
returns jsonb language plpgsql security definer set search_path = public as $$
declare sid uuid; tok text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  perform public.require_perm(p_org, 'integrations.manage');
  if not exists (select 1 from public.offers where id = p_offer and organization_id = p_org and status = 'active') then
    raise exception 'Choose an active offer' using errcode = 'P0001';
  end if;
  if char_length(trim(coalesce(p_name, ''))) not between 1 and 80 then raise exception 'Name it' using errcode = 'P0001'; end if;
  if p_kind not in ('ghl','webhook') then raise exception 'Unknown source type' using errcode = 'P0001'; end if;
  insert into public.lead_sources (organization_id, offer_id, name, kind, token_hint, created_by)
  values (p_org, p_offer, trim(p_name), p_kind, '…' || right(tok, 4), auth.uid()) returning id into sid;
  insert into private.lead_source_tokens (source_id, token_hash) values (sid, extensions.digest(tok, 'sha256'));
  return jsonb_build_object('id', sid, 'token', tok);
end $$;

create or replace function public.set_lead_source_status(p_id uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
declare o uuid;
begin
  select organization_id into o from public.lead_sources where id = p_id;
  if o is null then raise exception 'Lead source not found' using errcode = 'P0002'; end if;
  perform public.require_perm(o, 'integrations.manage');
  if p_status not in ('active','disabled') then raise exception 'Invalid status' using errcode = 'P0001'; end if;
  update public.lead_sources set status = p_status where id = p_id;
end $$;

create or replace function public.delete_lead_source(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare o uuid;
begin
  select organization_id into o from public.lead_sources where id = p_id;
  if o is null then raise exception 'Lead source not found' using errcode = 'P0002'; end if;
  perform public.require_perm(o, 'integrations.manage');
  delete from public.lead_sources where id = p_id;   -- contacts stay
end $$;

-- ---------------------------------------------------------------------
-- Payload helpers: GHL sends flat fields (first_name, email, phone, tags,
-- contact_id) and nested ones (contact.*, attributionSource.*, customData.*).
-- ---------------------------------------------------------------------
create or replace function public._lead_pick(p jsonb, variadic keys text[])
returns text language plpgsql immutable as $$
declare k text; v text;
begin
  foreach k in array keys loop
    v := nullif(trim(coalesce(p #>> string_to_array(k, '.'), '')), '');
    if v is not null and v <> 'null' then return left(v, 500); end if;
  end loop;
  return null;
end $$;

create or replace function public.ingest_lead(p_token text, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  src public.lead_sources; p jsonb := coalesce(p_payload, '{}'::jsonb);
  ext text; nm text; fn text; ln text; email_n citext; phone_n text; in_tags text[] := '{}'; traw jsonb;
  cid uuid; c public.contacts; pid uuid; res text; err text;
begin
  select s.* into src from private.lead_source_tokens t join public.lead_sources s on s.id = t.source_id
  where t.token_hash = extensions.digest(coalesce(p_token, ''), 'sha256');
  if src.id is null or src.status <> 'active' then raise exception 'Unknown or disabled lead source' using errcode = '42501'; end if;
  if (select count(*) from public.inbound_leads where source_id = src.id and received_at > now() - interval '1 hour') >= 1000 then
    raise exception 'Rate limit: too many leads this hour' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p) <> 'object' then p := '{}'::jsonb; end if;
  if jsonb_typeof(p->'customData') = 'object' then p := (p->'customData') || p; end if;

  ext := public._lead_pick(p, 'contact_id', 'contact.id', 'contactId', 'id');
  fn  := public._lead_pick(p, 'first_name', 'contact.first_name', 'contact.firstName', 'firstName');
  ln  := public._lead_pick(p, 'last_name', 'contact.last_name', 'contact.lastName', 'lastName');
  nm  := coalesce(public._lead_pick(p, 'full_name', 'contact.full_name', 'contact.name', 'name', 'nombre'),
                  nullif(trim(concat_ws(' ', fn, ln)), ''));
  email_n := lower(public._lead_pick(p, 'email', 'contact.email'));
  if email_n is not null and (email_n !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(email_n) > 254) then email_n := null; end if;
  phone_n := public.normalize_phone(public._lead_pick(p, 'phone', 'contact.phone'));
  if phone_n is not null and phone_n !~ '^\+?[0-9]{6,16}$' then phone_n := null; end if;
  nm := left(coalesce(nm, email_n::text, phone_n), 160);

  traw := coalesce(p->'tags', p#>'{contact,tags}');
  if jsonb_typeof(traw) = 'array' then
    select coalesce(array_agg(distinct left(trim(x), 60)) filter (where trim(x) <> ''), '{}') into in_tags from jsonb_array_elements_text(traw) x;
  elsif jsonb_typeof(traw) = 'string' then
    select coalesce(array_agg(distinct left(trim(x), 60)) filter (where trim(x) <> ''), '{}') into in_tags from unnest(string_to_array(traw #>> '{}', ',')) x;
  end if;
  in_tags := (select array_agg(distinct t) from unnest(in_tags[1:30] || array[src.kind]) t);

  if email_n is null and phone_n is null then
    err := 'Lead has no valid email or phone';
    insert into public.inbound_leads (organization_id, source_id, result, summary, error)
    values (src.organization_id, src.id, 'rejected', left(nm, 160), err);
    update public.lead_sources set received_count = received_count + 1, last_received_at = now() where id = src.id;
    return jsonb_build_object('ok', false, 'error', err);
  end if;

  -- match: external id → email → phone
  if ext is not null then select contact_id into cid from public.lead_source_links where source_id = src.id and external_id = ext; end if;
  if cid is null and email_n is not null then select id into cid from public.contacts where organization_id = src.organization_id and email = email_n; end if;
  if cid is null and phone_n is not null then select id into cid from public.contacts where organization_id = src.organization_id and phone = phone_n limit 1; end if;

  if cid is not null then
    select * into c from public.contacts where id = cid for update;
    update public.contacts set
      email = coalesce(c.email, case when not exists (select 1 from public.contacts where organization_id = c.organization_id and email = email_n) then email_n end),
      phone = coalesce(c.phone, phone_n),
      tags  = (select array_agg(distinct t) from unnest(c.tags || in_tags) t)
    where id = cid;
    res := 'updated';
    perform public.log_activity(src.organization_id, cid, 'contact.updated', 'Updated from lead source ' || src.name);
  else
    insert into public.contacts (organization_id, offer_id, full_name, email, phone, tags)
    values (src.organization_id, src.offer_id, nm, email_n, phone_n, in_tags) returning id into cid;
    select id into pid from public.pipelines where offer_id = src.offer_id and is_default;
    insert into public.opportunities (organization_id, offer_id, contact_id, pipeline_id, stage_id)
    values (src.organization_id, src.offer_id, cid, pid, public.stage_by_kind(pid, 'new'));
    insert into public.contact_attributions (organization_id, contact_id, touch_type, channel, utm_source, utm_medium,
      utm_campaign, utm_content, utm_term, campaign_id, adset_id, ad_id, funnel, landing_page, source_system)
    values (src.organization_id, cid, 'first',
      coalesce(public._lead_pick(p, 'contact_source', 'source', 'contact.source', 'attributionSource.medium'), src.kind),
      public._lead_pick(p, 'utm_source', 'attributionSource.utmSource', 'contact.attributionSource.utmSource'),
      public._lead_pick(p, 'utm_medium', 'attributionSource.utmMedium', 'contact.attributionSource.utmMedium'),
      public._lead_pick(p, 'utm_campaign', 'attributionSource.campaign', 'attributionSource.utmCampaign', 'contact.attributionSource.campaign'),
      public._lead_pick(p, 'utm_content', 'attributionSource.utmContent', 'contact.attributionSource.utmContent'),
      public._lead_pick(p, 'utm_term', 'attributionSource.utmKeyword', 'attributionSource.utmTerm'),
      public._lead_pick(p, 'campaign_id', 'attributionSource.campaignId', 'attributionSource.utmCampaignId'),
      public._lead_pick(p, 'adset_id', 'attributionSource.adSetId'),
      public._lead_pick(p, 'ad_id', 'attributionSource.adId'),
      public._lead_pick(p, 'funnel', 'attributionSource.sessionSource'),
      public._lead_pick(p, 'landing_page', 'attributionSource.url', 'contact.attributionSource.url'),
      src.kind);
    res := 'created';
    perform public.log_activity(src.organization_id, cid, 'contact.created', 'Contact created from lead source ' || src.name);
    perform public.emit_event(src.organization_id, 'contact.created', 'contact', cid,
      jsonb_build_object('offer_id', src.offer_id, 'source', src.kind), 'contact.created:' || cid);
  end if;

  if ext is not null then
    insert into public.lead_source_links (source_id, external_id, contact_id) values (src.id, left(ext, 200), cid)
    on conflict (source_id, external_id) do update set contact_id = excluded.contact_id;
  end if;
  insert into public.inbound_leads (organization_id, source_id, result, contact_id, summary)
  values (src.organization_id, src.id, res, cid, left(nm, 160));
  update public.lead_sources set received_count = received_count + 1, last_received_at = now() where id = src.id;
  return jsonb_build_object('ok', true, 'result', res, 'contact_id', cid);
end $$;

revoke execute on function public.create_lead_source(uuid, uuid, text, text), public.set_lead_source_status(uuid, text),
  public.delete_lead_source(uuid), public.ingest_lead(text, jsonb), public._lead_pick(jsonb, text[]) from public, anon;
grant execute on function public.create_lead_source(uuid, uuid, text, text), public.set_lead_source_status(uuid, text),
  public.delete_lead_source(uuid) to authenticated;
grant execute on function public.ingest_lead(text, jsonb) to anon, authenticated;
