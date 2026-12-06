# Metrics Dictionary

Single source of formulas. Implementation (Phase 3) = SQL views over operational tables; the UI never recomputes.
Date attribution: appointment metrics use `appointments.starts_at` in the org timezone; cash uses `transactions.paid_at`.
**Commercial cycle:** with `cycle_start_day = d`, a cycle is the half-open interval `[d of month M 00:00, d of month M+1 00:00)` in org timezone — boundary dates counted once.

| Metric | Formula |
|---|---|
| Calls booked | appointments created in period (excl. test) |
| Calls taken / Shows | outcomes with attendance = show |
| No-shows / Cancelled / Rescheduled | outcomes (or appointment status) with that attendance |
| Show rate | shows ÷ (shows + no-shows) — cancellations/reschedules excluded from denominator |
| Qualified shows | shows with qualification = qualified |
| Qualification rate | qualified shows ÷ shows |
| Offers made | shows with outcome ∈ {won, lost, follow_up} |
| Closed won / lost / Follow-ups | shows with that outcome |
| Close rate | closed won ÷ shows |
| Qualified close rate | closed won among qualified shows ÷ qualified shows |
| Contracted revenue | Σ contract_value of won outcomes |
| Cash collected | Σ verified payment transactions − refunds − chargebacks (reported-unverified shown separately) |
| AOV | contracted revenue ÷ closed won |
| Cash per show | cash collected ÷ shows |
| Cash per booked call | cash collected ÷ calls booked |
| Collection rate | cash collected ÷ contracted revenue (same cohort of deals) |
| Estimated / Confirmed commissions | Σ commission_records by status (estimated vs approved+paid) |
| Pending follow-ups | open follow_ups with due date ≤ now |
| CPL / Cost per booking / Cost per qualified show / CAC | spend ÷ leads / bookings / qualified shows / closed won |
| ROAS / Cash ROAS | contracted revenue ÷ spend / cash collected ÷ spend |

Rules: division by zero → null (rendered "—"). Every marketing metric carries a data-quality flag: **verified** (integration/authorized spend + verified transactions), **estimated** (includes unverified reported cash), **missing** (no spend or no attribution). Leads with unknown attribution are grouped as "Unattributed" — never assigned to a campaign.
