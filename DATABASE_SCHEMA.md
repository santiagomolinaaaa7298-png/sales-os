# Database Schema

Status legend: ✅ Implemented & tested · 🗓 Designed (pending)

## Phase 1 — Foundation (`20261206000001_foundation.sql`) ✅
| Table | Purpose | Key constraints |
|---|---|---|
| profiles | 1:1 with auth.users (auto-created by trigger) | pk = auth user id |
| roles | 8 roles with `rank` | pk key |
| permissions | 25 permission keys | pk key |
| role_permissions | role → permission (single source of truth) | pk (role, perm) |
| organizations | tenant root; currency, timezone, `cycle_start_day` | unique slug |
| organization_memberships | user ↔ org with role, status | unique (org, user); rank guard trigger |
| workspaces | grouping inside an org | unique (org, slug) |
| offers | commercial offer | unique (org, slug); composite FK → workspace |
| offer_access | per-offer visibility for non-manager roles | pk (offer, user) |
| teams / team_memberships | sales teams, optional per offer | composite FKs |
| audit_logs | append-only change log (triggers) | client read needs `audit.read` |
| domain_events | transactional outbox | unique (org, idempotency_key); no client access |

RPCs: `create_organization`, `add_member_by_email`, `my_permissions`. Helpers: `is_org_member`, `has_permission`, `can_access_offer`, `current_role_in`, `role_rank`, `emit_event` (not executable by clients).

## Phase 2 — Core Sales Operations 🗓
All rows carry `organization_id` + `offer_id`; RLS: managers via `contacts.read_all`, reps see rows where they are assigned setter/closer/owner.
- **contacts** (name, email citext, phone E.164, timezone, custom_fields jsonb, tags text[]); unique (org, lower(email)) partial; dedupe index on phone.
- **contact_attributions** (contact_id, touch_type first|last|other, utm_*, campaign_id, adset_id, ad_id, creative_id, funnel, landing_page, channel, captured_at, source system) — append-only; first/last touch derived.
- **pipelines / pipeline_stages** (per offer; stage `kind` enum maps semantic states: new, contacted, qualified, booked, confirmed, showed, follow_up, won, lost, no_show, disqualified — automations target `kind`, not names).
- **opportunities** (contact, offer, pipeline, stage, setter_id, closer_id, value, status open|won|lost, version int for optimistic locking).
- **pipeline_stage_history** (opportunity, from, to, source manual|automation|post_call_report, actor, at).
- **rep_schedules** (org, user, timezone) + **availability_windows** (weekday 0=Sun, start_time, end_time). **calendars** (offer, slug unique, duration, slot interval, buffer, min notice, max days ahead, meeting_url https, is_public, active) + **calendar_members** (closers, last_assigned_at for round-robin). Writes only via RPCs `set_availability`, `save_calendar`, `delete_calendar`, `book_from_calendar`; anon: `public_calendar`, `public_calendar_slots` (times only), `public_book`. **appointments** (+ calendar_id, booked_via internal|calendar|public_link) (contact, opportunity, calendar, closer, setter, starts_at, ends_at, status upcoming|in_progress|pending_outcome|reported|cancelled|rescheduled, rescheduled_from_id). Exclusion constraint (`btree_gist`) prevents double booking per closer.
- **call_outcomes** (appointment_id UNIQUE → one current report; attendance, outcome, qualification, lead_score 1–5, interest, stated_budget, urgency, reason, notes, revision int, idempotency_key unique) + **call_outcome_revisions** (history of edits).
- **objections** (catalog per org) / **call_outcome_objections** (m:n, `is_main`).
- **tasks**, **follow_ups** (source_call_outcome_id unique per follow-up → re-submits don't duplicate).
- **activity_logs** (contact timeline: denormalized feed written by RPCs).

### `submit_post_call_report(appointment_id, payload jsonb, idempotency_key)` — design
One SECURITY DEFINER function, one transaction:
1. lock appointment `FOR UPDATE`; verify caller is the closer (or has `call_outcomes.edit_any`);
2. if idempotency_key already applied → return existing result (no-op);
3. upsert call_outcome (revision+1, old version → revisions);
4. appointment.status = reported/cancelled/rescheduled;
5. opportunity status + stage via stage `kind` (history row, source = post_call_report);
6. won → `transactions` row status `reported_unverified` (unique per outcome) + payment plan/installments;
7. follow-up → follow_up + task (unique by outcome);
8. commission_records status `estimated` (Phase 4 rules engine);
9. activity_log + audit + `emit_event('call_outcome.reported')`.
Metrics/leaderboards/dashboards update by being views over these rows (no counters to drift).

## Phase 3 🗓 marketing_campaigns, marketing_adsets, marketing_ads, marketing_spend (date, level, entity id, amount, currency, source integration|manual_authorized, unique (org, source, entity, date)); report_snapshots; manager_comments. Metric views per METRICS_DICTIONARY.md.
## Phase 4 🗓 products, transactions (type payment|refund|chargeback, status reported_unverified|verified|failed, external_id unique per provider), payment_plans, payment_installments, commission_rules (versioned: effective_from/to, scope org/offer/role/user/product, percent|fixed|tiers jsonb), commission_records (status estimated|pending|approved|paid|reversed, source transaction, rule version).
## Phase 5 🗓 integrations (provider, config, encrypted credentials ref via Supabase Vault), webhook_events (provider, external_id unique, signature_valid, payload, processed_at), automation_rules (trigger event type, conditions jsonb, actions jsonb, version).
