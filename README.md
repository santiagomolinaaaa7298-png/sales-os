# Sales OS — High-Ticket Sales Operating System

Proprietary multi-tenant CRM that removes admin work from high-ticket sales teams: one post-call report updates pipeline, metrics, revenue, commissions and reports automatically.

**Status:** Phase 1 (Foundation) implemented and tested. See [ROADMAP.md](ROADMAP.md).

## Stack
Next.js 15 (App Router, Server Actions) · TypeScript strict · Tailwind v4 · shadcn-style components · Supabase (Postgres, Auth, RLS, Realtime) · Vitest · Vercel.

## Setup

1. **Create a Supabase project** at supabase.com (free tier is fine).
2. **Apply the schema.** Either:
   - Supabase CLI: `npx supabase link --project-ref <ref>` then `npx supabase db push`, or
   - Dashboard → SQL Editor: run each file in `supabase/migrations/` in order.
3. **Auth settings** (Dashboard → Authentication → URL Configuration): Site URL = `http://localhost:3000` (and your Vercel URL later); add `<site>/auth/callback` to Redirect URLs. For local testing you may disable "Confirm email".
4. **Env vars:** `cp .env.example .env.local` and fill `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` (Dashboard → Project Settings → API). Do **not** set the service-role key in any `NEXT_PUBLIC_` variable.
5. `npm install && npm run dev` → open http://localhost:3000, sign up, create your organization.

To add teammates: they sign up, then an owner/admin adds them by email in **Team Management**.

## Tests
Integration tests run the real migrations + RLS on a local Postgres 16 using a small Supabase `auth` shim:
```
npm run test:db:setup
npm test
```
`TEST_DATABASE_URL` defaults to `postgres://postgres:postgres@localhost:5432/salesos_test`.

## Deploy (Vercel)
Import the repo, set the same `NEXT_PUBLIC_*` env vars, add the production URL to Supabase Auth redirect URLs.

## Docs
ARCHITECTURE.md · DATABASE_SCHEMA.md · PRODUCT_REQUIREMENTS.md · METRICS_DICTIONARY.md · DECISIONS.md · DEVELOPMENT_LOG.md · CLAUDE.md
