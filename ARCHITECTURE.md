# Architecture

## Overview
```
Browser ──► Next.js (Vercel)
             ├─ middleware.ts         session refresh + auth redirect
             ├─ Server Components     read via user-scoped Supabase client (RLS)
             ├─ Server Actions        zod validation → RLS writes / SECURITY DEFINER RPCs
             └─ Route handlers        auth callback; (Phase 5) signed webhooks
                     │
                     ▼
           Supabase Postgres ── RLS policies (tenant isolation + RBAC)
             ├─ RPCs (transactional business operations, idempotent)
             ├─ triggers (audit log, updated_at, membership rank guard)
             ├─ domain_events outbox ──► (Phase 5) worker → adapters (Slack, Discord, Meta, Stripe…)
             └─ views / materialized views for metrics (Phase 3)
```

## Layers
| Layer | Responsibility | Where |
|---|---|---|
| Security boundary | Tenant isolation, permissions, rank guard | Postgres RLS + triggers (`supabase/migrations`) |
| Business operations | Multi-entity writes (org bootstrap, post-call report, payments) | SECURITY DEFINER SQL functions — one transaction each, idempotency key |
| Application | Validation, UX-level permission checks, routing | `src/lib/**/actions.ts`, `src/lib/auth/context.ts` |
| Presentation | Server Components first; client components only for interaction | `src/app`, `src/components` |
| Integration | Event outbox + adapters (one adapter per provider, common interface) | `domain_events` table; `src/integrations/*` (Phase 5) |

## Multi-tenancy
Organization → Workspaces → Offers → (Teams, Pipelines, Calendars, Commission rules…). Every tenant row carries `organization_id`.
Child tables use **composite FKs** `(organization_id, parent_id)` so a row can never reference a parent from another org even if a policy were wrong.
Offer-level visibility: roles with rank ≥ 60 (managers/owners) see every offer; others only offers in `offer_access`.

## Authorization
- Roles (8) and permissions (25) are DB data. `has_permission(org, perm)` powers RLS; `my_permissions(org)` feeds the UI.
- Membership changes pass `guard_membership_change()`: you can only grant/modify roles below your rank, never your own row.
- Frontend gating (sidebar, buttons) is cosmetic; server actions re-check; RLS is final.

## Events & integrations
Business RPCs call `emit_event(org, type, aggregate, id, payload, idempotency_key)` inside the same transaction (transactional outbox).
Phase 5 adds a worker (Supabase Edge Function / cron) that delivers pending events to adapters, with retries and HMAC-signed outbound webhooks. Inbound webhooks will be stored raw in `webhook_events` (unique provider event id) before processing.

## Realtime
Dashboards will subscribe to Supabase Realtime on operational tables (appointments, call_outcomes, transactions); RLS applies to Realtime too.

## Reliability
- Idempotency: unique constraints on idempotency keys (events now; reports/transactions in Phase 2/4).
- Audit: row-level triggers write before/after JSON to `audit_logs` (append-only for clients).
- Backups: Supabase daily backups (Pro: PITR). Restore drill scheduled in Phase 6.
- Error handling: DB errors mapped to safe messages (`dbFail`), raw errors only in server logs.
