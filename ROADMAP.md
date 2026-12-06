# Roadmap

Legend: ✅ Implemented & tested · 🟡 Implemented, not fully verified · ⏳ Pending · ⛔ Blocked

## Phase 1 — Foundation ✅ (2026-12-06)
| Deliverable | Status | Verification |
|---|---|---|
| Next.js 15 + TS strict + Tailwind + lint | ✅ | `typecheck`, `lint`, `build` pass |
| Schema: tenancy, RBAC, teams, audit, outbox | ✅ | migration applies cleanly on PG16 |
| RLS tenant isolation + RBAC + rank guard | ✅ | 12 DB integration tests |
| Supabase Auth (email/password, callback, middleware) | 🟡 | build + redirect smoke test; needs a live Supabase project for full E2E |
| Onboarding (create org → owner + workspace + offer + event) | ✅ DB / 🟡 UI | RPC tested; UI pending live E2E |
| App shell: collapsible sidebar, permission-filtered nav (19 modules), ⌘K palette, `g o/t/s` shortcuts, dark/light, skeletons, error boundary, toasts | ✅ | unit tests + screenshot |
| Settings: org (timezone, currency, commercial cycle), workspaces, offers, audit log | 🟡 | live E2E pending |
| Team Management: add by email, change role, suspend, offer access | 🟡 | DB rules tested; UI live E2E pending |

## Phase 2 — Core Sales Operations ⏳
Contacts (+CSV import/export, dedupe), attributions, pipelines/stages (Kanban, DnD), opportunities, calendars/appointments, **submit_post_call_report RPC** (idempotent, transactional), Pending Outcomes view + reminders, follow-ups, tasks, activity timeline.
Exit criteria: DB tests proving re-submission creates no duplicate transactions/tasks/follow-ups; closer cannot report others' calls; manager sees pending-by-rep; form completes common cases in < 30 s (measured with Playwright).

## Phase 3 — Analytics ⏳
Metric views per METRICS_DICTIONARY.md, rep/manager/marketing dashboards (Recharts), commercial-cycle filters, leaderboards (Realtime), automated report snapshots + manager comments.
## Phase 4 — Financial ⏳
Products, transactions & verification, payment plans, versioned commission rules, commission lifecycle, refunds/chargebacks/clawbacks.
## Phase 5 — Integrations & Automations ⏳
Outbox worker, adapters (Slack, Discord, email, webhooks first; then Meta/Google Ads, Google Calendar, Zoom, Stripe, Hotmart…), signed inbound webhooks, automation rules, email invitations.
## Phase 6 — Production readiness ⏳
Load/perf, security review, Playwright E2E in CI, Sentry, backup restore drill, docs.

## Known blockers
- ⛔ Live end-to-end test against Supabase: this dev container cannot pull Supabase Docker images. Needs a Supabase project (see README) — then run the E2E checklist in DEVELOPMENT_LOG.md.
