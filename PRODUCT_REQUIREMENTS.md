# Product Requirements (condensed)

**Vision:** a Sales Operating System for high-ticket offers where reps only sell; the system records, distributes and reports.

## Principles
Single source of truth · enter data once · automation first · rep experience first · data integrity · real-time reporting · minimal admin friction · scalable multi-tenant.

## Hierarchy
Organization → Workspaces → Offers → Teams → Users; Contacts → Opportunities → Appointments → Call outcomes → Transactions → Commissions.

## Roles
Super Admin, Business Owner, Sales Manager, Marketing Manager, Finance Manager, Closer, Setter, SDR — enforced in UI, server and RLS.

## Modules
Overview, My Dashboard, Contacts, Opportunities, Pipelines, Calendars, Appointments, Follow-ups, Tasks, Sales Analytics, Marketing Analytics, Revenue, Commissions, Leaderboards, Team Management, Reports, Automations, Integrations, Settings.

## Core feature: Post-Call Report
Linked to appointment/contact/opportunity/closer/setter/offer/attribution; asks nothing already known. Attendance (show/no-show/cancelled/rescheduled) → if show: outcome (won/lost/follow-up/disqualified), qualification, lead quality (1–5, reason, interest, stated budget, urgency), multi-select objections; won → product, contract value, reported cash, method, plan, down payment, balance, reference, notes; follow-up → reason, datetime, next action, notes (auto task); lost/DQ → reason, main objection, notes. Target 15–30 s. Submission is transactional and idempotent and fans out to the 16 downstream effects (pipeline, metrics, revenue, unverified payments, commissions, tasks, leaderboards, reports, audit, events).

## Pending outcomes
Statuses: upcoming, in progress, pending outcome, reported, cancelled, rescheduled. Indicators, manager view by rep, configurable reminders, permissioned/audited edits.

## Dashboards, marketing, contacts, pipelines, calendar, commissions, reporting
As specified in the original brief (sections 9–15); formulas in METRICS_DICTIONARY.md; schema in DATABASE_SCHEMA.md.

## Non-functional
Premium minimal UI (Linear/Stripe/Attio inspired), dark/light, ⌘K, shortcuts, responsive, accessible; RLS everywhere; no secrets in frontend; audit logs; idempotency; tests before "done".
