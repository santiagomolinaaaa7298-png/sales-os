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

## Phase 2 — Core Sales Operations ✅ (2026-12-07)
| Deliverable | Status | Verification |
|---|---|---|
| Schema: contacts, attribution, pipelines/stages (semantic `kind`), opportunities (+history, optimistic lock), appointments (no double booking), call outcomes (+revisions, objections), follow-ups, tasks, activity timeline | ✅ | migration `20261207000001` applies on PG16; 17 DB tests |
| `submit_post_call_report` RPC: transactional, idempotent, revisions | ✅ | tests: same-key replay is a no-op; 4 concurrent same-key calls → 1 report; edits revise without duplicating follow-ups/tasks; outcome switch cancels them; other closers/setters rejected; manager can correct |
| RLS: reps see only assigned records; managers see all; clients cannot write tables directly | ✅ | DB tests |
| UI: Contacts (search, create, detail, timeline, notes, attribution), Pipeline Kanban (drag & drop, optimistic, realtime), Opportunities, Appointments (pending outcomes, book/cancel/reschedule), post-call report form, Tasks, Follow-ups | ✅ | typecheck/lint/build pass; live E2E against production Supabase (16 checks incl. 3 concurrent same-key reports → 1 outcome) |
| Calendars: rep weekly availability (timezones), round-robin calendars per offer, in-app slot booking, public booking links `/book/<slug>` | ✅ | migration `20261214000001`; 4 DB tests (79/79 suite); live E2E 14/14. Google Calendar sync: see below |
| Google Calendar sync (rep's primary calendar: add on booking, remove on cancel/reschedule; Postgres + pg_net worker, tokens in `private`) | 🟡 | migration `20261215000001`; 2 DB tests (81/81). Blocked on owner's Google OAuth client for live E2E |

## Phase 2b — Operations tooling ✅ (2026-12-08)
| Deliverable | Status | Verification |
|---|---|---|
| Pipeline editor: rename, add custom stages, reorder, delete custom stages (deals moved first) | ✅ | migration `20261208000001`; DB tests; live E2E 8/8 |
| CSV import (≤2,000 rows, dedupe, per-row errors, team mapping by email) via `import_contacts` → `create_contact` | 🟡 | DB + parser unit tests |
| CSV export (RLS-scoped, formula-injection safe) | 🟡 | parser unit tests; build |
| In-app reminders: unreported calls, calls in next 24 h, overdue/due tasks; topbar badge | 🟡 | derived live from tables (no stored state); build |
| Email/push reminders | ⏳ | needs an email provider — Phase 5 |

## Phase 3 — Analytics ✅ (2026-12-09)
| Deliverable | Status | Verification |
|---|---|---|
| `sales_metrics` (SECURITY INVOKER → RLS-scoped), grouped by closer/setter/offer/source/day, formulas per METRICS_DICTIONARY | 🟡 | migration `20261209000001`; 6 DB tests (formulas, grouping, RLS scoping, null on /0); live E2E (totals, source, RLS, leaderboard, outsider/anon denied) |
| `period_bounds`: today/7d/30d/commercial cycle in org timezone | 🟡 | DB test (cycle day 15, America/Bogota) |
| `leaderboard` (aggregates only, members only, offer-scoped) | ✅ | DB test |
| UI: My Dashboard, Sales Analytics (KPIs, daily trend, breakdown), Marketing Analytics (funnel by first-touch source, data-quality flag), Leaderboards (Realtime) | 🟡 | typecheck/lint/build |
| CPL / CAC / ROAS | ⏳ | needs ad spend (Phase 5 integrations) — shown as "missing" |
| Report snapshots + manager comments | ➜ | Phase 3b |
## Phase 3b — Reports ✅ (2026-12-10)
| Deliverable | Status | Verification |
|---|---|---|
| `report_snapshots`: daily / weekly / monthly / commercial-cycle, frozen per closed period, auto-generated on first visit (`ensure_reports`), regenerate bumps version | ✅ | migration `20261210000001`; DB tests; live E2E 11/11 |
| Manager comments (`reports.comment`), authors delete own | ✅ | DB test + live E2E |
| /reports UI | 🟡 | typecheck/lint/build; deployed READY; not clicked through logged-in |
| Scheduled generation + email delivery | ⏳ | needs a scheduler/email provider (Phase 5) |

## Phase 4 — Financial ✅ (2026-12-11)
| Deliverable | Status | Verification |
|---|---|---|
| `transactions` (payment/refund/chargeback · reported_unverified/verified/failed · idempotency key · external id unique per provider); won call report → unverified transaction via trigger (edits update it, lost removes it, verified ones are never rewritten) | ✅ | migration `20261211000001`; 8 DB tests; live E2E 18/18 |
| Verification queue (`review_transaction`, `transactions.verify`), manual payments (`record_payment`, new `transactions.record`) | ✅ | DB tests |
| Payment plans + installments (`create_payment_plan`, pay via `record_payment`, overdue derived) | ✅ | DB test (rounding, completion, replace guard) |
| Versioned commission rules (role × offer × person, most specific wins, new version closes the old) | ✅ | DB tests |
| Commission lifecycle estimated → pending → approved → paid / reversed; refunds & chargebacks create negative clawback records; paid rows immutable | ✅ | DB tests |
| `revenue_summary` (RLS-scoped): contracted, verified, unverified, refunds, chargebacks, net, collection rate, overdue | ✅ | DB test |
| UI: /revenue, /commissions | 🟡 | typecheck/lint/build; deployed READY; not clicked through logged-in |
| Product catalog, tiered/fixed commissions, provider sync (Stripe/Hotmart) | ⏳ | product catalog + tiers later; provider sync in Phase 5 |
## Multi-organization operation ✅ (2026-12-13)
- Create and switch organizations from the app; each one fully isolated (data, team, roles, offer access). Team Management can add a person to several orgs as independent memberships. Detail pages scoped to the active org.

## Phase 5a — Outbox delivery, integrations, automations ✅ (2026-12-12)
| Deliverable | Status | Verification |
|---|---|---|
| Outbox worker inside Postgres: `domain_events` → `deliveries` fan-out trigger; `dispatch_deliveries()` via pg_cron (every minute) + pg_net; retries with backoff (5 attempts), manual retry | 🟡 | migration `20261212000001`; DB tests with a pg_net shim; live E2E 11/11 (real HTTP 200 sent, HTTP 500 retried, via pg_cron) |
| Integrations: Slack incoming webhook, Discord webhook, generic webhook signed with HMAC-SHA256 (timestamp + body); URLs stored in `private.integration_secrets` (no client access); SSRF guard for private hosts; test message | ✅ webhook / 🟡 Slack·Discord | DB tests; live webhook delivery; Slack/Discord need a real channel URL |
| Automation rules: event → destination, key = value conditions, versioned, enable/disable | ✅ | DB tests |
| UI: /integrations (destinations, delivery log), /automations (rules) | 🟡 | typecheck/lint/build; deployed READY; not clicked through logged-in |
| Inbound lead sources: GoHighLevel workflow webhook / generic JSON → contact + deal, dedupe by GHL id/email/phone | 🟡 | migration `20261216000001`; 3 DB tests; live E2E 10/10 (via the RPC; GHL side needs the owner's workflow) |
## Phase 5b — Provider integrations ⏳
Email (reminders, invitations, report delivery) needs an email provider account (e.g. Resend); Stripe/Hotmart inbound payment webhooks need the provider's signing secret; Google Calendar/Zoom/Meta/Google Ads need OAuth apps. Each requires the owner's account — not simulated.
## Phase 6 — Production readiness ⏳
Load/perf, security review, Playwright E2E in CI, Sentry, backup restore drill, docs.

## Known blockers
- None. Phase 1 verified live against Supabase + Vercel on 2026-12-06.
