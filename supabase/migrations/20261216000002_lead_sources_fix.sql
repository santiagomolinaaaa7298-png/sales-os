-- Updates matched by external id (GHL contact id) need no email/phone; only brand-new leads do.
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

  -- match: external id → email → phone
  if ext is not null then select contact_id into cid from public.lead_source_links where source_id = src.id and external_id = ext; end if;
  if cid is null and email_n is not null then select id into cid from public.contacts where organization_id = src.organization_id and email = email_n; end if;
  if cid is null and phone_n is not null then select id into cid from public.contacts where organization_id = src.organization_id and phone = phone_n limit 1; end if;

  if cid is null and email_n is null and phone_n is null then
    err := 'Lead has no valid email or phone';
    insert into public.inbound_leads (organization_id, source_id, result, summary, error)
    values (src.organization_id, src.id, 'rejected', left(nm, 160), err);
    update public.lead_sources set received_count = received_count + 1, last_received_at = now() where id = src.id;
    return jsonb_build_object('ok', false, 'error', err);
  end if;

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
