# CLAUDE.md — working memory for AI sessions

High-Ticket Sales OS: multi-tenant CRM for high-ticket sales teams (Next.js 15 + Supabase).
Read in this order before changing anything: ROADMAP.md → DEVELOPMENT_LOG.md (latest entry) → DECISIONS.md → DATABASE_SCHEMA.md.

## Non-negotiable rules
- The database is the security boundary. Every tenant table has `organization_id` + RLS. Server-side checks in actions are UX, not security.
- Permissions live ONLY in `public.role_permissions`. The app reads them via `my_permissions(org)`. Never hard-code a role→permission map in TS.
- Never use the service-role key in request handlers or client code. Business writes go through the user-scoped client or SECURITY DEFINER RPCs that re-check permissions.
- Multi-table business operations (e.g. post-call report) = ONE Postgres function, transactional, keyed by an idempotency key. No business logic duplicated in TS.
- Metrics are computed from operational tables (views/queries). Never from rep-entered totals. Formulas live in METRICS_DICTIONARY.md and a single SQL view per metric family.
- No fake integrations, no decorative buttons, no hard-coded data as source of truth. Planned modules render an honest "Scheduled for Phase N" state.
- Status vocabulary in docs: Implemented · Tested · Pending · Blocked.

## Layout
- `supabase/migrations/` — schema, RLS, RPCs (timestamped, append-only; never edit an applied migration).
- `supabase/tests/supabase_shim.sql` — LOCAL TEST ONLY emulation of `auth` schema for plain Postgres.
- `tests/db/` — RLS/RBAC integration tests (vitest + pg, impersonating users via `set local role authenticated`).
- `src/lib/navigation.ts` — module registry (add a module = add an entry + route).
- `src/lib/auth/context.ts` — `getAppContext()` / `requirePermission()`.
- `src/lib/orgs/actions.ts` — server actions for org/offers/members (zod validated).

## Commands
```
npm run test:db:setup   # recreate local test DB (needs Postgres on localhost:5432, user postgres/postgres)
npm test                # unit + DB integration tests
npm run typecheck && npm run lint && npm run build
```
