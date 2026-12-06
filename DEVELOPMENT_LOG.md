# Development Log

## 2026-12-06 — Phase 1 Foundation
**Repo state at start:** empty directory, no git history.
**Done**
- Scaffolded Next.js 15 / TS strict / Tailwind v4 / ESLint; deps: @supabase/ssr, supabase-js, zod, cmdk, sonner, next-themes, lucide, radix.
- Migration `20261206000001_foundation.sql`: profiles, roles/permissions, orgs, memberships (rank guard), workspaces, offers, offer_access, teams, audit (triggers), domain_events outbox, RPCs, full RLS.
- Auth (sign in/up, callback, middleware, open-redirect protection), onboarding, app shell, Overview, Team Management, Settings (+ audit log), honest placeholders for later-phase modules.
- Docs set + `.env.example`.

**Verified**
- `npm test`: 16 tests pass (12 DB integration: bootstrap, anonymous rejection, cross-tenant read/write isolation, audit immutability, outbox privacy, permission gating, offer-level visibility, escalation prevention, rank guard, audit on role change, profile isolation; 4 unit).
- `typecheck`, `lint`, `build` pass. Smoke: unauthenticated `/team` → 307 `/login?next=/team`; login/signup render (screenshot).

**Not verified / blocked**
- Live E2E with real Supabase Auth (Docker images blocked in container). Checklist once a project exists: sign up → onboarding → org created → add 2nd user → change role → suspend → offer access → switch org → audit log shows entries → closer account sees reduced sidebar.

**Next:** Phase 2 migration (contacts → appointments → call_outcomes) + `submit_post_call_report` RPC with idempotency tests first.

## 2026-12-06 — Phase 1 live + deploy
- Migration applied to the production Supabase project; signup → onboarding → overview → team → settings verified live (supabase-js + Playwright).
- GitHub repo + Vercel project. First deploy failed on `npm install` peer-dep conflict → `.npmrc legacy-peer-deps=true`; redeploy READY.

## 2026-12-07 — Phase 2 Core Sales Operations
**Done**
- Migration `20261207000001_sales_core.sql` (see ROADMAP Phase 2 and ADR-011…014).
- UI: contacts, contact detail, pipeline kanban, opportunities, appointments, post-call report, tasks, follow-ups. Realtime refresh on appointments/tasks/opportunities.

**Verified**
- `npm test`: 33 pass (17 new Phase 2 DB tests). `typecheck`, `lint`, `build` pass.

**Pending**
- Apply the migration in Supabase (SQL editor), then live E2E: create contact → book call → (move it to the past) → report won/follow-up → kanban + tasks update.

## 2026-12-07 — Phase 2 live
- Migration applied in production Supabase; `main` deployed (READY). Live E2E (supabase-js, 3 users): 16/16 checks pass.

## 2026-12-08 — Phase 2b Operations tooling
**Done**
- Migration `20261208000001_phase2b.sql`: `contacts.import`/`contacts.export` permissions, custom stages, `rename_stage`/`add_stage`/`reorder_stages`/`delete_stage`, `import_contacts`.
- UI: /pipelines/settings stage editor, /contacts/import, /contacts/export (CSV), reminders card on Overview + topbar badge.

**Verified**
- `npm test`: 41 pass (4 new DB + 4 CSV unit). typecheck, lint, build pass.

**Pending**
- Apply the migration in Supabase, merge to `main`, live check.

## 2026-12-08 — Phase 2b live
- Migration applied in production; `main` deployed (READY). Live E2E: 8/8 checks pass.

## 2026-12-09 — Phase 3 Analytics
**Done**
- Migration `20261209000001_analytics.sql`: `period_bounds`, `sales_metrics`, `leaderboard`, indexes.
- UI: /my-dashboard, /sales-analytics, /marketing-analytics, /leaderboards (all live in nav). Reports stays planned (Phase 3b).

**Verified**
- `npm test`: 49 pass (6 new analytics DB tests, 2 format unit). typecheck, lint, build pass.

**Pending**
- Apply the migration in Supabase, merge to `main`, live check.

## 2026-12-09 — Phase 3 live
- Migration applied; `main` deployed (READY). Live E2E against production Supabase: period bounds, totals, source split, closer RLS scope, leaderboard, outsider/anon denied.

## 2026-12-10 — Phase 3b Reports
**Done**
- Migration `20261210000001_reports.sql`: `report_snapshots`, `report_comments`, `reports.comment` permission, `ensure_reports`, `add_report_comment`, `delete_report_comment`.
- UI: /reports (type tabs, period picker, KPIs, closer/setter/offer/source tables, comments, regenerate).

**Verified**
- `npm test`: 53 pass (4 new). typecheck, lint, build pass.

**Pending**
- Apply the migration in Supabase, merge to `main`, live check.

## 2026-12-10 — Phase 3b live
- Migration applied; `main` deployed (READY). Live E2E against production Supabase: 11/11 (generation, idempotency, regenerate v2, comments, closer/outsider/direct-write denied).

## 2026-12-11 — Phase 4: financial
- Migration `20261211000001_financial.sql`: transactions, payment plans/installments, commission rules/records, RLS (reps see only their own money), RPCs `review_transaction`, `record_payment`, `record_refund`, `create_payment_plan`, `set_commission_rule`, `advance_commissions`, `revenue_summary`; backfills existing won reports.
- UI: Revenue (KPIs, verification queue, won deals → plans/payments, installments, refunds) and Commissions (totals by status, approve/pay, rates editor).
- Tests: 8 new DB tests; full suite 61/61. Live E2E after the SQL is applied.


## 2026-12-11 — Phase 4 live
- SQL applied in production; Vercel deployment READY. Live E2E 18/18: report → unverified tx + estimated commission, RBAC on verify/rules, verify, payment plan, idempotent installment payment, approve → paid, refund clawback (−50), revenue_summary totals, outsider isolation, direct inserts blocked.

## 2026-12-12 — Phase 5a: outbox delivery, integrations, automations
- Migration `20261212000001_integrations.sql` (enables pg_net/pg_cron, schedules `salesos-dispatch`). Tables integrations, automation_rules, deliveries; private.integration_secrets. RPCs create_integration, set_integration_status, delete_integration, test_integration, save_automation_rule, delete_automation_rule, retry_delivery.
- UI: /integrations, /automations (modules now live). Tests 64/64 (3 new, pg_net shim in supabase_shim.sql).

## 2026-12-12 — Phase 5a live
- SQL applied (RLS also enabled on private.integration_secrets); Vercel READY. Live E2E 11/11: URL validation, RBAC, secret table unreadable, rule fan-out, pg_cron+pg_net delivered real requests (HTTP 200 → sent; HTTP 500 → pending retry with error recorded).

## 2026-12-13 — Multi-organization operation
- No migration: tenancy was already per `organization_id` (RLS + RPC permission checks per org). This update makes it usable for one owner running several businesses.
- New `/organizations/new` (also "+ New organization…" in the topbar switcher) and a "Your organizations" card in Settings (role per org, Switch).
- Switching organization now lands on the same module's root, dropping ids/filters that belonged to the previous org.
- Detail pages (contact, call report) and report snapshots/comments are now scoped to the active org (404 otherwise), so a link from another business never renders inside the current one.
- Team Management is titled with the active org; "Add member" can tick several of the actor's orgs — one independent membership per org, rank/permission checked per org by the DB.
- Tests: `tests/db/multi-org.test.ts` (4) — full suite 68/68.

## 2026-12-13 — Member invitations
- Migration `20261213000001_invitations.sql`: `organization_invitations`, RPCs `invite_member` (adds an existing user or stores a pending invite; checks members.manage + rank) and `revoke_invitation`; trigger on `auth.users` turns pending invites into memberships once the email is confirmed.
- Team: "Add member" no longer fails for people without an account; pending invitations list with Revoke. Tests 71/71 (3 new).

## 2026-12-13 — Only admins create organizations
- Migration `20261213000004_admin_only_orgs.sql`: `can_create_organization()` (Super Admin/Business Owner somewhere, or listed in `private.platform_admins`); `create_organization` refuses everyone else; creators become Super Admin (existing creators upgraded) so they can onboard other admins.
- UI: "+ New organization", Settings button and /organizations/new only for admins; onboarding shows "Waiting for an invitation" to everyone else. Signup lands on /overview; pending invitations are also accepted on login (`20261213000003`).
- Reps no longer see admin surfaces: Settings (needs org/workspace/offer/audit permission), Team Management (members.manage or teams.manage), Overview org counts and build status (org.manage). Reps get reminders + quick links.
- Tests 75/75 (new `admin-orgs.test.ts`).

## 2026-12-14 — Calendars (Phase 2)
**Done**
- Migration `20261214000001_calendars.sql`: `calendars.manage` permission (super_admin, business_owner, sales_manager); availability tables; calendars + members; appointments.calendar_id/booked_via; slot engine; round-robin booking; public booking RPCs.
- UI: `/calendars` (my availability editor, calendars list with copy link, team availability, managers edit any rep's hours), `/calendars/[id]` (create/edit/delete), contact page "Book from a calendar" slot picker, public `/book/[slug]`.

**Verified**
- `npm test` 79/79 (new `tests/db/calendars.test.ts`: validation, permissions, offer access, slot removal after booking, round-robin uses both closers, anon booking creates contact + attribution + event, duplicate/private links refused). typecheck, lint, build pass.

- Migration applied in production; live E2E 14/14 (availability, permissions, anon slots/booking, round-robin assignment, in-app booking, private link hidden).

## 2026-12-16 — Inbound lead sources (GoHighLevel)
- Migration `20261216000001_lead_sources.sql`: `lead_sources` (token SHA-256 in `private.lead_source_tokens`, shown once), `lead_source_links` (external id → contact), `inbound_leads` log; RPCs `create_lead_source`, `set_lead_source_status`, `delete_lead_source`, anon `ingest_lead(token, payload)` (GHL flat/nested fields, customData, attributionSource; match by GHL id → email → phone; enrich instead of duplicate; 1,000/hour per source).
- `POST /api/inbound/leads/<token>` (JSON or form-encoded, 64 KB cap). Integrations page: "Lead sources (inbound)" card with one-time URL, enable/disable/delete, recent received log.
- Tests 82/82 (new `lead-sources.test.ts`). typecheck/lint/build pass. Live E2E after the SQL is applied.
- Live E2E found that an update carrying only the GHL id (no email/phone) was rejected → fix `20261216000002_lead_sources_fix.sql` (reject only unmatched leads without email/phone); test updated.
- Fix applied; live E2E 10/10: create, dedupe by GHL id (id-only update), reject without email/phone, bad/disabled token 404, one deal, log, anon cannot list sources.

## 2026-12-17 — Setter booking links + simplified Sales menu
- GoHighLevel stays the system for leads/pipeline/messaging; Sales OS takes over from the booked call. Sidebar/palette hide Contacts, Opportunities, Pipelines, Follow-ups, Tasks (`hidden` in the module registry; routes still work from links, e.g. appointment → contact).
- Migration `20261217000001_setter_booking_links.sql`: `booking_refs` (one random 8-char code per setter per org), `my_booking_ref`, `public_book_ref` (books via `public_book`, then credits the ref's setter on appointment, deal, and contact if unset; unknown/foreign refs book without credit).
- `/book/<slug>?ref=<code>`; setters see their personal link on /calendars.
- Tests 83/83 (new setter-link test). typecheck/lint/build pass.
- Applied in production; live E2E 7/7 (closer has no ref, setter ref stable, anon booking through ref credits the setter, setter sees the call).
## 2026-12-15 — Google Calendar sync
**Done**
- Migration `20261215000001_google_calendar.sql`, `/api/google/connect|callback`, Google Calendar card on `/calendars` (status, connect/reconnect/disconnect, retry failed, recent sync rows).
**Verified**
- DB tests (81/81): unconfigured refusal, redirect allowlist, state single-use and user-bound, code exchange payload, email from id_token, token response wiped, secrets unreadable, event create/delete payloads, 401 → refresh → retry, disconnect revokes and stops queueing. typecheck/lint/build pass.
**Blocked:** live E2E needs the owner's Google OAuth client (inserted via SQL into `private.google_oauth_app`).
