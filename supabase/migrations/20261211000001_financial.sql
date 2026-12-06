-- =====================================================================
-- High-Ticket Sales OS — Phase 4: financial
-- transactions (reported → verified), payment plans, versioned commission
-- rules, commission lifecycle, refunds/chargebacks with clawbacks.
-- Additive only. Safe to run once after 20261210000001_reports.sql.
--
-- Money flow:
--   won call report (cash > 0) ──trigger──▶ transaction  reported_unverified ─▶ commissions  estimated
--   finance verifies              ─────────▶ transaction  verified            ─▶ commissions  pending
--   finance rejects               ─────────▶ transaction  failed              ─▶ commissions  reversed
--   finance records refund/chargeback ─────▶ negative transaction            ─▶ clawback records (negative)
--   manager approves / marks paid ─────────▶ commissions  approved ─▶ paid (paid rows are never changed)
-- Clients get SELECT only (RLS); every write is a SECURITY DEFINER RPC.
-- =====================================================================

insert into public.permissions (key, description) values
  ('transactions.record', 'Record payments, refunds and payment plans')
on conflict (key) do nothing;
insert into public.role_permissions (role_key, permission_key) values
  ('super_admin','transactions.record'),('business_owner','transactions.record'),('finance_manager','transactions.record')
on conflict do nothing;

-- ---------------------------------------------------------------------
-- Payment plans
-- ---------------------------------------------------------------------
create table if not exists public.payment_plans (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  call_outcome_id  uuid not null unique,
  offer_id         uuid not null,
  contact_id       uuid not null,
  closer_id        uuid not null,
  setter_id        uuid,
  total_amount     numeric(12,2) not null check (total_amount > 0),
  frequency        text not null check (frequency in ('weekly','biweekly','monthly')),
  status           text not null default 'active' check (status in ('active','completed','cancelled')),
  created_by       uuid references auth.users(id),
  created_at       timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, call_outcome_id) references public.call_outcomes(organization_id, id) on delete cascade,
  foreign key (organization_id, contact_id) references public.contacts(organization_id, id) on delete cascade
);

create table if not exists public.payment_installments (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  plan_id          uuid not null,
  seq              int not null check (seq between 1 and 60),
  due_date         date not null,
  amount           numeric(12,2) not null check (amount > 0),
  status           text not null default 'pending' check (status in ('pending','paid','cancelled')),
  transaction_id   uuid,
  paid_at          timestamptz,
  unique (plan_id, seq),
  unique (organization_id, id),
  foreign key (organization_id, plan_id) references public.payment_plans(organization_id, id) on delete cascade
);
create index if not exists installments_due_idx on public.payment_installments (organization_id, status, due_date);

-- ---------------------------------------------------------------------
-- Transactions
-- ---------------------------------------------------------------------
create table if not exists public.transactions (
  id                     uuid primary key default gen_random_uuid(),
  organization_id        uuid not null references public.organizations(id) on delete cascade,
  offer_id               uuid not null,
  contact_id             uuid not null,
  closer_id              uuid,
  setter_id              uuid,
  type                   text not null check (type in ('payment','refund','chargeback')),
  status                 text not null check (status in ('reported_unverified','verified','failed')),
  source                 text not null check (source in ('call_report','manual','installment')),
  amount                 numeric(12,2) not null check (amount > 0),   -- always positive; type gives the sign
  currency               text not null,
  method                 text check (method is null or char_length(method) <= 40),
  reference              text check (reference is null or char_length(reference) <= 120),
  external_provider      text,
  external_id            text,
  call_outcome_id        uuid,
  installment_id         uuid,
  related_transaction_id uuid references public.transactions(id) on delete cascade,
  occurred_at            timestamptz not null,
  idempotency_key        text check (idempotency_key is null or char_length(idempotency_key) between 8 and 120),
  recorded_by            uuid references auth.users(id),
  reviewed_by            uuid references auth.users(id),
  reviewed_at            timestamptz,
  review_note            text check (review_note is null or char_length(review_note) <= 500),
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  check (type = 'payment' or related_transaction_id is not null),
  unique (organization_id, id),
  unique (organization_id, idempotency_key),
  unique (organization_id, external_provider, external_id),
  foreign key (organization_id, contact_id) references public.contacts(organization_id, id) on delete cascade,
  foreign key (organization_id, call_outcome_id) references public.call_outcomes(organization_id, id) on delete set null (call_outcome_id)
);
-- one reported payment per call report (re-submits update it, never duplicate)
create unique index if not exists transactions_one_per_report on public.transactions (call_outcome_id) where source = 'call_report';
create index if not exists transactions_org_time_idx on public.transactions (organization_id, occurred_at desc);
create index if not exists transactions_contact_idx on public.transactions (contact_id);
create trigger transactions_updated_at before update on public.transactions for each row execute function public.set_updated_at();
create trigger audit_transactions after insert or update or delete on public.transactions for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------
-- Commission rules (versioned) and records
-- A "scope" = (role, offer or all, user or all). Changing a rate closes the
-- open version and starts a new one; old transactions keep the version that
-- was effective when they occurred.
-- ---------------------------------------------------------------------
create table if not exists public.commission_rules (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  role             text not null check (role in ('closer','setter')),
  offer_id         uuid,
  user_id          uuid references auth.users(id),
  rate_percent     numeric(5,2) not null check (rate_percent >= 0 and rate_percent <= 100),
  effective_from   timestamptz not null,
  effective_to     timestamptz,
  created_by       uuid references auth.users(id),
  created_at       timestamptz not null default now(),
  check (effective_to is null or effective_to > effective_from),
  unique (organization_id, id)
);
create unique index if not exists commission_rules_one_open on public.commission_rules
  (organization_id, role, coalesce(offer_id, '00000000-0000-0000-0000-000000000000'), coalesce(user_id, '00000000-0000-0000-0000-000000000000'))
  where effective_to is null;
create trigger audit_commission_rules after insert or update or delete on public.commission_rules for each row execute function public.audit_row_change();

create table if not exists public.commission_records (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  transaction_id   uuid not null references public.transactions(id) on delete cascade,
  beneficiary_id   uuid not null references auth.users(id),
  role             text not null check (role in ('closer','setter')),
  rule_id          uuid references public.commission_rules(id),
  rate_percent     numeric(5,2) not null,
  base_amount      numeric(12,2) not null,          -- signed: negative for refunds/chargebacks
  amount           numeric(12,2) not null,          -- signed: negative = clawback
  status           text not null check (status in ('estimated','pending','approved','paid','reversed')),
  approved_by      uuid references auth.users(id),
  approved_at      timestamptz,
  paid_by          uuid references auth.users(id),
  paid_at          timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (transaction_id, beneficiary_id, role)
);
create index if not exists commission_records_benef_idx on public.commission_records (organization_id, beneficiary_id, status);
create trigger commission_records_updated_at before update on public.commission_records for each row execute function public.set_updated_at();
create trigger audit_commission_records after insert or update or delete on public.commission_records for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------
-- RLS: read-only for clients
-- ---------------------------------------------------------------------
alter table public.transactions          enable row level security;
alter table public.payment_plans         enable row level security;
alter table public.payment_installments  enable row level security;
alter table public.commission_rules      enable row level security;
alter table public.commission_records    enable row level security;

drop policy if exists transactions_select on public.transactions;
create policy transactions_select on public.transactions for select to authenticated
  using (public.can_see_assigned(organization_id, offer_id, 'revenue.read', closer_id, setter_id, null));
drop policy if exists payment_plans_select on public.payment_plans;
create policy payment_plans_select on public.payment_plans for select to authenticated
  using (public.can_see_assigned(organization_id, offer_id, 'revenue.read', closer_id, setter_id, null));
drop policy if exists payment_installments_select on public.payment_installments;
create policy payment_installments_select on public.payment_installments for select to authenticated
  using (exists (select 1 from public.payment_plans p where p.id = plan_id));   -- inherits the plan's RLS
drop policy if exists commission_rules_select on public.commission_rules;
create policy commission_rules_select on public.commission_rules for select to authenticated
  using (public.has_permission(organization_id, 'commissions.read_all')
         or (user_id = auth.uid() and public.has_permission(organization_id, 'commissions.read_own')));
drop policy if exists commission_records_select on public.commission_records;
create policy commission_records_select on public.commission_records for select to authenticated
  using (public.has_permission(organization_id, 'commissions.read_all')
         or (beneficiary_id = auth.uid() and public.has_permission(organization_id, 'commissions.read_own')));

revoke all on public.transactions, public.payment_plans, public.payment_installments,
  public.commission_rules, public.commission_records from anon, authenticated;
grant select on public.transactions, public.payment_plans, public.payment_installments,
  public.commission_rules, public.commission_records to authenticated;

-- ---------------------------------------------------------------------
-- Commission engine (internal)
-- ---------------------------------------------------------------------
create or replace function public._commission_rule(p_org uuid, p_role text, p_offer uuid, p_user uuid, p_at timestamptz)
returns public.commission_rules language sql stable security definer set search_path = public as $$
  select r.* from public.commission_rules r
  where r.organization_id = p_org and r.role = p_role
    and (r.offer_id is null or r.offer_id = p_offer) and (r.user_id is null or r.user_id = p_user)
    and r.effective_from <= p_at and (r.effective_to is null or r.effective_to > p_at)
  order by (r.user_id is not null) desc, (r.offer_id is not null) desc, r.effective_from desc
  limit 1
$$;

-- (Re)derives the commission records of one transaction. Paid records are never touched.
create or replace function public._sync_commissions(p_tx uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  t public.transactions; orig public.transactions; b record; r public.commission_records; rule public.commission_rules;
  base numeric; rate numeric; rid uuid; target text;
begin
  select * into t from public.transactions where id = p_tx;
  if t.id is null then return; end if;
  base := case when t.type = 'payment' then t.amount else -t.amount end;
  target := case t.status when 'failed' then 'reversed' when 'reported_unverified' then 'estimated' else 'pending' end;
  if t.type <> 'payment' then select * into orig from public.transactions where id = t.related_transaction_id; end if;

  for b in select * from (values ('closer', t.closer_id), ('setter', t.setter_id)) v(role, uid) where v.uid is not null loop
    select * into r from public.commission_records where transaction_id = t.id and beneficiary_id = b.uid and role = b.role;
    if r.id is null then
      if t.status = 'failed' then continue; end if;
      if t.type = 'payment' then
        rule := public._commission_rule(t.organization_id, b.role, t.offer_id, b.uid, t.occurred_at);
        if rule.id is null then continue; end if;
        rate := rule.rate_percent; rid := rule.id;
      else
        -- clawback mirrors the commission earned on the original payment
        select c.rate_percent, c.rule_id into rate, rid from public.commission_records c
        where c.transaction_id = orig.id and c.beneficiary_id = b.uid and c.role = b.role and c.status <> 'reversed';
        if rate is null then continue; end if;
      end if;
      insert into public.commission_records (organization_id, transaction_id, beneficiary_id, role, rule_id, rate_percent, base_amount, amount, status)
      values (t.organization_id, t.id, b.uid, b.role, rid, rate, base, round(base * rate / 100, 2), target);
      rate := null;
    elsif r.status in ('estimated','pending') or (r.status = 'approved' and target = 'reversed') then
      update public.commission_records
        set base_amount = base, amount = round(base * r.rate_percent / 100, 2),
            status = case when target = 'pending' and r.status = 'pending' then 'pending' else target end
      where id = r.id;
    elsif r.status = 'reversed' and target <> 'reversed' then
      update public.commission_records set base_amount = base, amount = round(base * r.rate_percent / 100, 2), status = target,
        approved_by = null, approved_at = null where id = r.id;
    end if;
  end loop;
end $$;

-- Mirrors a won call report's reported cash into a reported_unverified transaction.
create or replace function public._sync_reported_payment() returns trigger
language plpgsql security definer set search_path = public as $$
declare t public.transactions; a public.appointments; cur text;
begin
  select * into t from public.transactions where call_outcome_id = new.id and source = 'call_report';
  if new.outcome = 'won' and coalesce(new.cash_collected, 0) > 0 then
    select * into a from public.appointments where id = new.appointment_id;
    select currency into cur from public.offers where id = new.offer_id;
    if t.id is null then
      insert into public.transactions (organization_id, offer_id, contact_id, closer_id, setter_id, type, status, source,
        amount, currency, call_outcome_id, occurred_at, recorded_by)
      values (new.organization_id, new.offer_id, new.contact_id, new.closer_id, a.setter_id, 'payment', 'reported_unverified',
        'call_report', new.cash_collected, coalesce(cur, 'USD'), new.id, a.starts_at, new.reported_by)
      returning * into t;
    elsif t.status = 'reported_unverified' then
      update public.transactions set amount = new.cash_collected, closer_id = new.closer_id, setter_id = a.setter_id
      where id = t.id returning * into t;
    end if;   -- verified/failed transactions are finance's record; a later report edit does not rewrite them
    perform public._sync_commissions(t.id);
  elsif t.id is not null and t.status = 'reported_unverified' then
    delete from public.transactions where id = t.id;   -- report no longer claims cash; estimated commissions go with it
  end if;
  return new;
end $$;
drop trigger if exists call_outcomes_reported_payment on public.call_outcomes;
create trigger call_outcomes_reported_payment after insert or update on public.call_outcomes
  for each row execute function public._sync_reported_payment();

revoke execute on function public._commission_rule(uuid, text, uuid, uuid, timestamptz), public._sync_commissions(uuid),
  public._sync_reported_payment() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- RPCs: transactions
-- ---------------------------------------------------------------------
create or replace function public.review_transaction(p_tx uuid, p_status text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare t public.transactions;
begin
  select * into t from public.transactions where id = p_tx for update;
  if t.id is null then raise exception 'Transaction not found' using errcode = 'P0002'; end if;
  perform public.require_perm(t.organization_id, 'transactions.verify');
  if not public.can_access_offer(t.organization_id, t.offer_id) then raise exception 'Transaction not found' using errcode = 'P0002'; end if;
  if p_status not in ('verified','failed') then raise exception 'Choose verified or failed' using errcode = 'P0001'; end if;
  if t.status <> 'reported_unverified' then raise exception 'This transaction was already reviewed' using errcode = 'P0001'; end if;
  update public.transactions set status = p_status, reviewed_by = auth.uid(), reviewed_at = now(),
    review_note = nullif(left(trim(p_note), 500), '') where id = t.id;
  perform public._sync_commissions(t.id);
  perform public.log_activity(t.organization_id, t.contact_id, 'payment.' || p_status,
    'Payment of ' || t.amount || ' ' || t.currency || case when p_status = 'verified' then ' verified' else ' marked failed' end,
    jsonb_build_object('transaction_id', t.id));
  perform public.emit_event(t.organization_id, 'transaction.' || p_status, 'transaction', t.id,
    jsonb_build_object('amount', t.amount, 'currency', t.currency), 'transaction.reviewed:' || t.id);
end $$;

-- Finance records money it has seen land (status verified). Optionally settles an installment.
create or replace function public.record_payment(
  p_contact uuid, p_amount numeric, p_occurred_at timestamptz, p_method text, p_reference text,
  p_installment uuid, p_idempotency_key text) returns uuid
language plpgsql security definer set search_path = public as $$
declare c public.contacts; i public.payment_installments; p public.payment_plans; tid uuid; cur text;
begin
  select * into c from public.contacts where id = p_contact;
  if c.id is null then raise exception 'Contact not found' using errcode = 'P0002'; end if;
  perform public.require_perm(c.organization_id, 'transactions.record');
  if not public.can_access_offer(c.organization_id, c.offer_id) then raise exception 'Contact not found' using errcode = 'P0002'; end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 120 then
    raise exception 'Invalid idempotency key' using errcode = 'P0001';
  end if;
  select id into tid from public.transactions where organization_id = c.organization_id and idempotency_key = p_idempotency_key;
  if tid is not null then return tid; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Amount must be greater than zero' using errcode = 'P0001'; end if;
  if p_occurred_at is null or p_occurred_at > now() + interval '1 day' then
    raise exception 'Payment date cannot be in the future' using errcode = 'P0001';
  end if;
  if p_installment is not null then
    select * into i from public.payment_installments where id = p_installment for update;
    select * into p from public.payment_plans where id = i.plan_id;
    if i.id is null or p.contact_id <> c.id then raise exception 'Installment not found' using errcode = 'P0002'; end if;
    if i.status <> 'pending' then raise exception 'This installment is already %', i.status using errcode = 'P0001'; end if;
  end if;
  select currency into cur from public.offers where id = c.offer_id;
  insert into public.transactions (organization_id, offer_id, contact_id, closer_id, setter_id, type, status, source, amount,
    currency, method, reference, installment_id, call_outcome_id, occurred_at, idempotency_key, recorded_by, reviewed_by, reviewed_at)
  values (c.organization_id, c.offer_id, c.id, coalesce(p.closer_id, c.closer_id), coalesce(p.setter_id, c.setter_id), 'payment', 'verified',
    case when i.id is null then 'manual' else 'installment' end, round(p_amount, 2), coalesce(cur, 'USD'),
    nullif(left(trim(p_method), 40), ''), nullif(left(trim(p_reference), 120), ''), i.id, p.call_outcome_id,
    p_occurred_at, p_idempotency_key, auth.uid(), auth.uid(), now())
  returning id into tid;
  if i.id is not null then
    update public.payment_installments set status = 'paid', transaction_id = tid, paid_at = now() where id = i.id;
    if not exists (select 1 from public.payment_installments where plan_id = p.id and status = 'pending') then
      update public.payment_plans set status = 'completed' where id = p.id;
    end if;
  end if;
  perform public._sync_commissions(tid);
  perform public.log_activity(c.organization_id, c.id, 'payment.recorded', 'Payment of ' || round(p_amount, 2) || ' recorded',
    jsonb_build_object('transaction_id', tid));
  perform public.emit_event(c.organization_id, 'transaction.verified', 'transaction', tid,
    jsonb_build_object('amount', round(p_amount, 2)), 'transaction.recorded:' || tid);
  return tid;
end $$;

create or replace function public.record_refund(p_tx uuid, p_type text, p_amount numeric, p_note text, p_idempotency_key text) returns uuid
language plpgsql security definer set search_path = public as $$
declare t public.transactions; done numeric; tid uuid;
begin
  select * into t from public.transactions where id = p_tx for update;
  if t.id is null then raise exception 'Transaction not found' using errcode = 'P0002'; end if;
  perform public.require_perm(t.organization_id, 'transactions.record');
  if not public.can_access_offer(t.organization_id, t.offer_id) then raise exception 'Transaction not found' using errcode = 'P0002'; end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 120 then
    raise exception 'Invalid idempotency key' using errcode = 'P0001';
  end if;
  select id into tid from public.transactions where organization_id = t.organization_id and idempotency_key = p_idempotency_key;
  if tid is not null then return tid; end if;
  if p_type not in ('refund','chargeback') then raise exception 'Choose refund or chargeback' using errcode = 'P0001'; end if;
  if t.type <> 'payment' or t.status <> 'verified' then
    raise exception 'Only verified payments can be refunded' using errcode = 'P0001';
  end if;
  select coalesce(sum(amount), 0) into done from public.transactions where related_transaction_id = t.id and status <> 'failed';
  if coalesce(p_amount, 0) <= 0 or round(p_amount, 2) > t.amount - done then
    raise exception 'Amount must be between 0 and % (not yet refunded)', t.amount - done using errcode = 'P0001';
  end if;
  insert into public.transactions (organization_id, offer_id, contact_id, closer_id, setter_id, type, status, source, amount,
    currency, related_transaction_id, call_outcome_id, occurred_at, idempotency_key, recorded_by, reviewed_by, reviewed_at, review_note)
  values (t.organization_id, t.offer_id, t.contact_id, t.closer_id, t.setter_id, p_type, 'verified', 'manual', round(p_amount, 2),
    t.currency, t.id, null, now(), p_idempotency_key, auth.uid(), auth.uid(), now(), nullif(left(trim(p_note), 500), ''))
  returning id into tid;
  perform public._sync_commissions(tid);
  perform public.log_activity(t.organization_id, t.contact_id, 'payment.' || p_type,
    initcap(p_type) || ' of ' || round(p_amount, 2) || ' ' || t.currency, jsonb_build_object('transaction_id', tid));
  perform public.emit_event(t.organization_id, 'transaction.' || p_type, 'transaction', tid,
    jsonb_build_object('amount', round(p_amount, 2), 'original', t.id), 'transaction.' || p_type || ':' || tid);
  return tid;
end $$;

-- Splits what remains of a won deal (contract − verified/reported cash on that report) into equal installments.
create or replace function public.create_payment_plan(p_call_outcome uuid, p_installments int, p_first_due date, p_frequency text) returns uuid
language plpgsql security definer set search_path = public as $$
declare co public.call_outcomes; a public.appointments; p public.payment_plans; paid numeric; remaining numeric; each numeric; pid uuid; k int;
begin
  select * into co from public.call_outcomes where id = p_call_outcome;
  if co.id is null then raise exception 'Deal not found' using errcode = 'P0002'; end if;
  perform public.require_perm(co.organization_id, 'transactions.record');
  if not public.can_access_offer(co.organization_id, co.offer_id) then raise exception 'Deal not found' using errcode = 'P0002'; end if;
  if co.outcome is distinct from 'won' then raise exception 'Only won deals can have a payment plan' using errcode = 'P0001'; end if;
  if p_installments is null or p_installments not between 1 and 60 then raise exception 'Use 1 to 60 installments' using errcode = 'P0001'; end if;
  if p_frequency not in ('weekly','biweekly','monthly') then raise exception 'Unknown frequency' using errcode = 'P0001'; end if;
  if p_first_due is null then raise exception 'Choose the first due date' using errcode = 'P0001'; end if;
  select * into p from public.payment_plans where call_outcome_id = co.id for update;
  if p.id is not null then
    if exists (select 1 from public.payment_installments where plan_id = p.id and status = 'paid') then
      raise exception 'This plan already has paid installments and cannot be replaced' using errcode = 'P0001';
    end if;
    delete from public.payment_plans where id = p.id;
  end if;
  select coalesce(sum(amount), 0) into paid from public.transactions
    where call_outcome_id = co.id and type = 'payment' and status <> 'failed';
  remaining := co.contract_value - paid;
  if remaining <= 0 then raise exception 'Nothing left to collect on this deal' using errcode = 'P0001'; end if;
  select * into a from public.appointments where id = co.appointment_id;
  insert into public.payment_plans (organization_id, call_outcome_id, offer_id, contact_id, closer_id, setter_id, total_amount, frequency, created_by)
  values (co.organization_id, co.id, co.offer_id, co.contact_id, co.closer_id, a.setter_id, remaining, p_frequency, auth.uid())
  returning id into pid;
  each := trunc(remaining / p_installments, 2);
  for k in 1..p_installments loop
    insert into public.payment_installments (organization_id, plan_id, seq, due_date, amount)
    values (co.organization_id, pid, k,
      p_first_due + (k - 1) * case p_frequency when 'weekly' then interval '1 week' when 'biweekly' then interval '2 weeks' else interval '1 month' end,
      case when k = p_installments then remaining - each * (p_installments - 1) else each end);
  end loop;
  perform public.log_activity(co.organization_id, co.contact_id, 'payment_plan.created',
    'Payment plan: ' || p_installments || ' × ' || p_frequency || ' for ' || remaining, jsonb_build_object('plan_id', pid));
  return pid;
end $$;

-- ---------------------------------------------------------------------
-- RPCs: commissions
-- ---------------------------------------------------------------------
-- p_rate null = end the scope's open rule without replacing it.
create or replace function public.set_commission_rule(p_org uuid, p_role text, p_offer uuid, p_user uuid, p_rate numeric,
  p_effective_from timestamptz default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare cur public.commission_rules; eff timestamptz := coalesce(p_effective_from, now()); nid uuid;
begin
  perform public.require_perm(p_org, 'commissions.manage');
  if p_role not in ('closer','setter') then raise exception 'Unknown role' using errcode = 'P0001'; end if;
  if p_rate is not null and (p_rate < 0 or p_rate > 100) then raise exception 'Rate must be between 0 and 100%%' using errcode = 'P0001'; end if;
  if p_offer is not null and not exists (select 1 from public.offers where id = p_offer and organization_id = p_org) then
    raise exception 'Offer not found' using errcode = 'P0002';
  end if;
  perform public.assert_active_member(p_org, p_user, 'The person');
  select * into cur from public.commission_rules where organization_id = p_org and role = p_role
    and offer_id is not distinct from p_offer and user_id is not distinct from p_user and effective_to is null for update;
  if cur.id is not null then
    if eff <= cur.effective_from then
      raise exception 'The new rate must start after the current one (%)', cur.effective_from using errcode = 'P0001';
    end if;
    update public.commission_rules set effective_to = eff where id = cur.id;
  elsif p_rate is null then
    raise exception 'There is no active rule to end' using errcode = 'P0001';
  end if;
  if p_rate is null then return null; end if;
  insert into public.commission_rules (organization_id, role, offer_id, user_id, rate_percent, effective_from, created_by)
  values (p_org, p_role, p_offer, p_user, round(p_rate, 2), eff, auth.uid()) returning id into nid;
  return nid;
end $$;

-- pending → approved, approved → paid. Returns how many rows changed; others are skipped.
create or replace function public.advance_commissions(p_org uuid, p_ids uuid[], p_to text) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform public.require_perm(p_org, 'commissions.manage');
  if p_to = 'approved' then
    update public.commission_records set status = 'approved', approved_by = auth.uid(), approved_at = now()
    where organization_id = p_org and id = any(p_ids) and status = 'pending';
  elsif p_to = 'paid' then
    update public.commission_records set status = 'paid', paid_by = auth.uid(), paid_at = now()
    where organization_id = p_org and id = any(p_ids) and status = 'approved';
  else raise exception 'Unknown status' using errcode = 'P0001';
  end if;
  get diagnostics n = row_count;
  if n > 0 then
    perform public.emit_event(p_org, 'commissions.' || p_to, 'commission_batch', null,
      jsonb_build_object('count', n), 'commissions.' || p_to || ':' || gen_random_uuid());
  end if;
  return n;
end $$;

-- ---------------------------------------------------------------------
-- Revenue summary (SECURITY INVOKER → RLS scopes what each user sums)
-- Contracted: won reports whose call started in the period.
-- Cash: verified payments by occurred_at; net = verified − refunds − chargebacks.
-- Collection rate: net cash ever collected on the period's won deals ÷ their contract value.
-- ---------------------------------------------------------------------
create or replace function public.revenue_summary(p_org uuid, p_from timestamptz, p_to timestamptz, p_offer uuid default null)
returns table (contracted numeric, won int, cash_verified numeric, cash_unverified numeric, refunds numeric,
               chargebacks numeric, net_cash numeric, collection_rate numeric, overdue_installments int, overdue_amount numeric)
language sql stable security invoker set search_path = public as $$
  with deals as (
    select co.id, co.contract_value from public.call_outcomes co join public.appointments a on a.id = co.appointment_id
    where co.organization_id = p_org and co.outcome = 'won' and a.starts_at >= p_from and a.starts_at < p_to
      and (p_offer is null or co.offer_id = p_offer)
  ),
  tx as (
    select * from public.transactions t where t.organization_id = p_org and t.occurred_at >= p_from and t.occurred_at < p_to
      and (p_offer is null or t.offer_id = p_offer)
  ),
  cohort as (
    select coalesce(sum(case when t.type = 'payment' then t.amount else -t.amount end), 0) v
    from public.transactions t
    where t.status = 'verified'
      and coalesce(t.call_outcome_id, (select x.call_outcome_id from public.transactions x where x.id = t.related_transaction_id)) in (select id from deals)
  ),
  due as (
    select count(*)::int n, coalesce(sum(i.amount), 0) v from public.payment_installments i join public.payment_plans p on p.id = i.plan_id
    where p.organization_id = p_org and i.status = 'pending' and i.due_date < current_date and p.status = 'active'
      and (p_offer is null or p.offer_id = p_offer)
  )
  select
    (select coalesce(sum(contract_value), 0) from deals),
    (select count(*)::int from deals),
    (select coalesce(sum(amount), 0) from tx where type = 'payment' and status = 'verified'),
    (select coalesce(sum(amount), 0) from tx where type = 'payment' and status = 'reported_unverified'),
    (select coalesce(sum(amount), 0) from tx where type = 'refund' and status = 'verified'),
    (select coalesce(sum(amount), 0) from tx where type = 'chargeback' and status = 'verified'),
    (select coalesce(sum(case when type = 'payment' then amount else -amount end), 0) from tx where status = 'verified'),
    round((select v from cohort) / nullif((select sum(contract_value) from deals), 0), 4),
    (select n from due), (select v from due)
$$;

revoke execute on function public.review_transaction(uuid, text, text),
  public.record_payment(uuid, numeric, timestamptz, text, text, uuid, text),
  public.record_refund(uuid, text, numeric, text, text),
  public.create_payment_plan(uuid, int, date, text),
  public.set_commission_rule(uuid, text, uuid, uuid, numeric, timestamptz),
  public.advance_commissions(uuid, uuid[], text),
  public.revenue_summary(uuid, timestamptz, timestamptz, uuid) from public, anon;
grant execute on function public.review_transaction(uuid, text, text),
  public.record_payment(uuid, numeric, timestamptz, text, text, uuid, text),
  public.record_refund(uuid, text, numeric, text, text),
  public.create_payment_plan(uuid, int, date, text),
  public.set_commission_rule(uuid, text, uuid, uuid, numeric, timestamptz),
  public.advance_commissions(uuid, uuid[], text),
  public.revenue_summary(uuid, timestamptz, timestamptz, uuid) to authenticated;

-- Backfill: existing won reports with cash become reported_unverified transactions.
update public.call_outcomes set outcome = outcome where outcome = 'won' and coalesce(cash_collected, 0) > 0;
