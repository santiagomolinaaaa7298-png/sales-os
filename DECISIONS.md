# Architecture Decision Records

## ADR-001 Database is the security boundary (2026-12-06)
RLS on every table; SECURITY DEFINER helpers (`has_permission`) avoid policy recursion. App-level checks are UX only. *Why:* a bug in one server action must not leak tenant data.

## ADR-002 Permissions as data
Roles/permissions in `role_permissions`; UI loads them via `my_permissions()`. *Why:* one source shared by RLS and UI; enables per-org custom roles later (add nullable `organization_id` to role_permissions). Global defaults only for now.

## ADR-003 Role rank + membership guard
Numeric `rank` per role; you may only grant/modify roles strictly below yours (super_admin exempt); nobody edits own membership. Prevents privilege escalation even with `members.manage`.

## ADR-004 Composite tenant FKs
Child tables reference `(organization_id, parent_id)`. Cross-tenant references become impossible at the constraint level.

## ADR-005 Business operations as SQL functions
Multi-table writes (org bootstrap, post-call report, payments) are single Postgres functions with idempotency keys. *Why:* transactional integrity without a separate backend; no duplicated logic between UI and API. *Trade-off:* more PL/pgSQL; mitigated by DB integration tests.

## ADR-006 Transactional outbox for events
`domain_events` written in the same transaction; delivered by a worker in Phase 5. Unique (org, idempotency_key).

## ADR-007 Metrics from views, never counters
Dashboards query views over operational rows. Materialized views only when measured slow.

## ADR-008 Local DB tests on plain Postgres with an auth shim
Supabase Docker stack unavailable in the dev container; `supabase/tests/supabase_shim.sql` emulates `auth.uid()`/roles. Tests impersonate via `set local role authenticated` + `request.jwt.claim.sub`. Real Supabase E2E still required before production.

## ADR-009 Member addition by existing account (Phase 1)
`add_member_by_email` only adds already-registered users. Email invitations need the service role + email provider → Phase 5, implemented server-side only.

## ADR-010 Next.js 15 (not 16) + Tailwind v4, hand-written shadcn-style primitives
Stable, Vercel-native. Components follow shadcn conventions (cva, Radix Slot) so the shadcn CLI can be adopted later without churn.

## ADR-011 Phase 2 tables are write-only through RPCs
Clients get `SELECT` (RLS-scoped) and nothing else on contacts, opportunities, appointments, call outcomes, follow-ups, tasks and activity. Every write is a SECURITY DEFINER RPC that re-checks permissions (`create_contact`, `update_contact`, `add_contact_note`, `move_opportunity`, `book_appointment`, `cancel_appointment`, `reschedule_appointment`, `submit_post_call_report`, `create_task`, `set_task_status`). Business rules and side effects (stage history, timeline, outbox) live in one place and cannot be skipped by a client.

## ADR-012 "Pending outcome" is derived, not stored
An appointment is pending when `status = 'scheduled' and ends_at <= now()` (`v_pending_outcomes`). No cron job has to flip a flag, so it can't drift.

## ADR-013 Post-call report idempotency
`submit_post_call_report(appointment, payload, key)` locks the appointment row, then looks the key up in `call_report_submissions`. Same key → stored response, no writes. New key on a reported call → revision (previous row snapshotted in `call_outcome_revisions`). Follow-ups/tasks are unique per `(call_outcome, kind)` and are re-derived on every revision (updated or cancelled), so retries and edits never duplicate. The form generates one key per form instance.

## ADR-014 Deferred from the Phase 2 design
- `calendars` (availability, round-robin, public booking links): calls are booked per closer from the contact page; double booking is prevented by an exclusion constraint. Superseded 2026-12-14: calendars shipped without external sync (ADR-020). Google Calendar sync stays Phase 5.
- Won calls store reported `contract_value` / `cash_collected` / `payment_type` on the outcome; `transactions` + payment plans + commission records arrive in Phase 4 and will be generated from these rows.
- CSV import/export and custom pipeline/stage editing: pending (Phase 2b).

## ADR-015 Phase 2b: custom stages, import, reminders
- Stages get kind `custom` (many per pipeline); built-in kinds stay unique and undeletable because post-call automation and metrics target `kind`, never names. Deleting a custom stage first moves its deals (history source `system`).
- CSV import runs row by row inside one RPC that calls `create_contact`, so permissions, offer access and dedupe are identical to the UI; each row is its own subtransaction so one bad row doesn't abort the batch. Header-mapped client-side-free parsing on the server; 2 MB / 2,000 rows cap.
- Export uses the user's own client (RLS) and prefixes cells starting with `= + - @` to block spreadsheet formula injection.
- Reminders are derived queries (pending outcomes, upcoming calls, due tasks), not stored notifications. Email/push delivery waits for the Phase 5 outbox worker.

## ADR-016 — Analytics as one invoker function, not materialized views
`sales_metrics()` is SECURITY INVOKER so RLS decides what each user aggregates (reps: their own calls; managers: everything) — no second permission model. Booked calls are attributed by `appointments.created_at` and exclude reschedules (a reschedule is not a new booking); attendance/outcomes by `starts_at`; leads by `contacts.created_at`; source = first-touch `utm_source`/`channel`, else "Unattributed". Cash is the rep-reported amount, labelled unverified until Phase 4 transactions. Qualified close rate = won among qualified ÷ qualified. Leaderboards use a SECURITY DEFINER wrapper exposing only per-person aggregates to members, filtered to offers the caller can access. Materialized snapshots are deferred until volume needs them.

## ADR-017 — Reports are frozen snapshots generated lazily
A report is `sales_metrics()` frozen in `report_snapshots` for the latest CLOSED day/week/month/cycle (org timezone). It is created the first time a report reader opens /reports after the period closes, so no cron or service-role key is needed. Later corrections to call reports do not change a published report until a manager clicks Regenerate (version + 1). Generation requires rank ≥ 60 (sees every offer) so snapshots are org-wide. Scheduled generation/email delivery comes with Phase 5's worker.

## ADR-018 — Financial: reported vs verified money, derived commissions
- A won call report's cash becomes a `reported_unverified` transaction through a trigger on `call_outcomes`, so `submit_post_call_report` is untouched and replays stay idempotent. Only finance (`transactions.verify`) turns it into `verified` or `failed`; once reviewed, report edits no longer change it.
- Cash collected (METRICS_DICTIONARY) = verified payments − refunds − chargebacks. Unverified cash is always shown separately.
- Commission records are derived per transaction × beneficiary (closer, setter) with the rule version effective at `occurred_at`; rules are versioned (closing the open version) and the most specific scope wins (person › offer › everyone). Status follows the transaction (estimated → pending → reversed); approve/paid are manager steps. Paid rows are never modified: a refund/chargeback is a new negative transaction producing negative clawback records at the original rate.
- Percent-of-cash only for now; tiers/fixed bonuses and a product catalog are deferred until needed. Payment plans split the remaining balance into equal installments (last absorbs rounding); paying an installment is a verified `record_payment`.


## ADR-019 — Outbox delivered from inside Postgres
`dispatch_deliveries()` runs every minute under pg_cron and posts with pg_net, so delivery needs no service-role key and no external worker. A trigger on `domain_events` creates one `deliveries` row per matching enabled rule (unique per event × rule → no duplicates); the next run reads `net._http_response` (2xx → sent, else exponential backoff, 5 attempts → failed). Destination URLs are secrets and live in `private.integration_secrets` (schema revoked from client roles) — chosen over Supabase Vault for portability of local tests; move to Vault if encryption at rest per secret is required. Webhooks are signed: `X-SalesOS-Signature: sha256=hex(HMAC(secret, timestamp + "." + body))`, secret shown once. Private-network URLs are refused (SSRF).

## ADR-020 Calendars without external sync
Free slots are computed in SQL from rep weekly hours (in the rep's timezone) minus their scheduled/reported calls (+ calendar buffer), across all orgs (the no-double-booking constraint is per closer). Booking locks the calendar row and assigns the least-recently-assigned free closer. Public links are anon RPCs exposing start times only; a visitor can create a contact but never overwrite an existing one; limits: 1 upcoming call per email per calendar, 60 public bookings/hour per calendar, honeypot. No confirmation email until an email provider is configured.

## ADR-021 Google Calendar sync runs in Postgres
Same pattern as integrations (ADR for Phase 5a): `google_sync_tick()` via pg_cron + pg_net. The OAuth client secret and refresh/access tokens live in `private.*` (no client grants); token responses are deleted from `net._http_response` right after they are read. The OAuth code exchange also happens in the database, so the secret exists in exactly one place (no Vercel env var). Next.js only starts the flow (`google_oauth_begin` → single-use state bound to the user) and hands the code back (`google_oauth_finish`). Scope: `openid email calendar.events`. One-way (Sales OS → Google); reading Google busy times to block slots is a later step.
