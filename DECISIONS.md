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
