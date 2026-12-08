import { randomUUID } from "node:crypto";
import Link from "next/link";
import { requirePermission } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { getActiveOffers, getMembers, nameOf } from "@/lib/sales/data";
import { getBounds, getOrgCurrency, parsePeriod } from "@/lib/analytics/data";
import { money, pct } from "@/lib/analytics/format";
import { createPaymentPlan, recordPayment, recordRefund, reviewTransaction } from "@/lib/finance/actions";
import { PageHeader } from "@/components/shell/page-header";
import { Filters } from "@/components/analytics/filters";
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState } from "@/components/ui/card";
import { ActionForm } from "@/components/ui/action-form";
import { SubmitButton } from "@/components/ui/submit-button";
import { LocalTime } from "@/components/ui/datetime";

type Tx = { id: string; contact_id: string; closer_id: string | null; type: string; status: string; source: string; amount: string; currency: string;
  method: string | null; reference: string | null; occurred_at: string; related_transaction_id: string | null; review_note: string | null };
type Inst = { id: string; plan_id: string; seq: number; due_date: string; amount: string; status: string };
type Plan = { id: string; call_outcome_id: string; contact_id: string; total_amount: string; frequency: string; status: string };
type Deal = { id: string; contact_id: string; closer_id: string; contract_value: string; reported_at: string };

const inp = "h-8 rounded-md border bg-background px-2 text-sm";
const STATUS: Record<string, string> = { reported_unverified: "Sin verificar", verified: "Verificado", failed: "Fallido" };

export default async function Revenue({ searchParams }: { searchParams: Promise<{ period?: string; offer?: string }> }) {
  const ctx = await requirePermission("revenue.read");
  const sp = await searchParams;
  const period = parsePeriod(sp.period);
  const offer = sp.offer || null;
  const supabase = await createClient();
  const { from, to } = await getBounds(ctx.org.id, period);
  const base = (table: string, cols: string) => {
    const qb = supabase.from(table).select(cols).eq("organization_id", ctx.org.id);
    return offer ? qb.eq("offer_id", offer) : qb;
  };

  const [sum, unverified, recent, deals, plans, installments, members, offers, currency] = await Promise.all([
    supabase.rpc("revenue_summary", { p_org: ctx.org.id, p_from: from, p_to: to, p_offer: offer }).single(),
    base("transactions", "*").eq("status", "reported_unverified").order("occurred_at").limit(100),
    base("transactions", "*").neq("status", "reported_unverified")
      .gte("occurred_at", from).lt("occurred_at", to).order("occurred_at", { ascending: false }).limit(100),
    base("call_outcomes", "id, contact_id, closer_id, contract_value, reported_at").eq("outcome", "won")
      .order("reported_at", { ascending: false }).limit(50),
    base("payment_plans", "id, call_outcome_id, contact_id, total_amount, frequency, status").limit(200),
    supabase.from("payment_installments").select("id, plan_id, seq, due_date, amount, status").eq("organization_id", ctx.org.id).eq("status", "pending").order("due_date").limit(100),
    getMembers(ctx.org.id), getActiveOffers(ctx.org.id), getOrgCurrency(ctx.org.id),
  ]);
  if (sum.error) throw new Error(sum.error.message);
  const s = Object.fromEntries(Object.entries(sum.data as Record<string, unknown>).map(([k, v]) => [k, v === null ? null : Number(v)])) as Record<string, number | null>;
  const planList = (plans.data ?? []) as unknown as Plan[];
  const planIds = new Set(planList.map((p) => p.id));
  const inst = ((installments.data ?? []) as Inst[]).filter((i) => planIds.has(i.plan_id));
  const txs = [...((unverified.data ?? []) as unknown as Tx[]), ...((recent.data ?? []) as unknown as Tx[])];
  const dealList = (deals.data ?? []) as unknown as Deal[];
  const contactIds = [...new Set([...txs.map((t) => t.contact_id), ...dealList.map((d) => d.contact_id), ...planList.map((p) => p.contact_id)])];
  const { data: contacts } = contactIds.length
    ? await supabase.from("contacts").select("id, full_name").in("id", contactIds)
    : { data: [] as { id: string; full_name: string }[] };
  const who = (id: string) => contacts?.find((c) => c.id === id)?.full_name ?? "Contacto";
  const canVerify = ctx.permissions.has("transactions.verify");
  const canRecord = ctx.permissions.has("transactions.record");
  const today = new Date().toISOString().slice(0, 10);
  const m = (v: number | null | string) => money(v === null ? null : Number(v), currency);

  const kpis = [
    { label: "Contratado", value: m(s.contracted), hint: `${s.won ?? 0} oportunidades ganadas (por fecha de llamada)` },
    { label: "Cash cobrado (verificado)", value: m(s.cash_verified), hint: "Pagos verificados por finanzas" },
    { label: "Reportado, sin verificar", value: m(s.cash_unverified), hint: "Declarado en reportes de llamada — aún sin confirmar" },
    { label: "Reembolsos + contracargos", value: m((s.refunds ?? 0) + (s.chargebacks ?? 0)), hint: `${m(s.refunds)} reembolsos · ${m(s.chargebacks)} contracargos` },
    { label: "Cash neto", value: m(s.net_cash), hint: "Verificado − reembolsos − contracargos" },
    { label: "Tasa de cobro", value: pct(s.collection_rate), hint: "Cash neto de las oportunidades ganadas del periodo ÷ su valor contratado" },
    { label: "Cuotas vencidas", value: String(s.overdue_installments ?? 0), hint: m(s.overdue_amount) + " vencido (todos los periodos)" },
  ];

  return (
    <div className="space-y-6">
      <PageHeader title="Ingresos" description="Contratado vs. cobrado. Solo los pagos verificados por finanzas cuentan como cash cobrado." />
      <Filters period={period} offer={offer ?? undefined} offers={offers} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {kpis.map((k) => (
          <Card key={k.label}><CardContent className="space-y-1 p-4">
            <p className="text-xs text-muted-foreground">{k.label}</p>
            <p className="text-2xl font-semibold tabular-nums">{k.value}</p>
            <p className="text-xs text-muted-foreground">{k.hint}</p>
          </CardContent></Card>
        ))}
      </div>

      <Card>
        <CardHeader><CardTitle>Cola de verificación</CardTitle></CardHeader>
        <CardContent>
          {(unverified.data ?? []).length === 0 ? <p className="text-sm text-muted-foreground">No hay pagos esperando verificación.</p> : (
            <div className="divide-y">
              {((unverified.data ?? []) as unknown as Tx[]).map((t) => (
                <div key={t.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
                  <div>
                    <Link href={`/contacts/${t.contact_id}`} className="font-medium hover:underline">{who(t.contact_id)}</Link>
                    <span className="text-muted-foreground"> · {nameOf(members, t.closer_id)} · <LocalTime iso={t.occurred_at} mode="date" /></span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold tabular-nums">{money(Number(t.amount), t.currency)}</span>
                    {canVerify && (
                      <ActionForm action={reviewTransaction} className="flex items-center gap-1">
                        <input type="hidden" name="id" value={t.id} />
                        <input name="note" maxLength={500} placeholder="Nota (opcional)" className={inp + " w-40"} />
                        <SubmitButton size="sm" name="status" value="verified" pendingText="…">Verificar</SubmitButton>
                        <SubmitButton size="sm" variant="outline" name="status" value="failed" pendingText="…">Fallido</SubmitButton>
                      </ActionForm>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Oportunidades ganadas y planes de pago</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {dealList.length === 0 && <p className="text-sm text-muted-foreground">Aún no hay oportunidades ganadas.</p>}
            {dealList.map((d) => {
              const plan = planList.find((p) => p.call_outcome_id === d.id);
              return (
                <details key={d.id} className="rounded-md border p-3 text-sm">
                  <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2">
                    <span><span className="font-medium">{who(d.contact_id)}</span> <span className="text-muted-foreground">· {nameOf(members, d.closer_id)}</span></span>
                    <span className="flex items-center gap-2">
                      <span className="tabular-nums">{m(d.contract_value)}</span>
                      {plan ? <Badge>{plan.status === "completed" ? "Plan completado" : `Plan · ${({ weekly: "semanal", biweekly: "quincenal", monthly: "mensual" } as Record<string, string>)[plan.frequency] ?? plan.frequency}`}</Badge> : <Badge>Sin plan</Badge>}
                    </span>
                  </summary>
                  <div className="mt-3 space-y-3">
                    {plan && (
                      <p className="text-xs text-muted-foreground">Plan por {m(plan.total_amount)} restante. Las cuotas pendientes aparecen en Próximas cuotas.</p>
                    )}
                    {canRecord && (
                      <ActionForm action={createPaymentPlan} className="flex flex-wrap items-end gap-2">
                        <input type="hidden" name="deal" value={d.id} />
                        <label className="grid gap-1 text-xs text-muted-foreground">Cuotas
                          <input name="installments" type="number" min={1} max={60} defaultValue={3} required className={inp + " w-20"} /></label>
                        <label className="grid gap-1 text-xs text-muted-foreground">Cada
                          <select name="frequency" defaultValue="monthly" className={inp}>
                            <option value="weekly">Semana</option><option value="biweekly">2 semanas</option><option value="monthly">Mes</option>
                          </select></label>
                        <label className="grid gap-1 text-xs text-muted-foreground">Primer vencimiento
                          <input name="first_due" type="date" defaultValue={today} required className={inp} /></label>
                        <SubmitButton size="sm" variant="outline" pendingText="Guardando…">{plan ? "Reemplazar plan" : "Crear plan"}</SubmitButton>
                      </ActionForm>
                    )}
                    {canRecord && (
                      <ActionForm action={recordPayment} resetOnSuccess className="flex flex-wrap items-end gap-2">
                        <input type="hidden" name="contact" value={d.contact_id} />
                        <input type="hidden" name="key" value={randomUUID()} />
                        <label className="grid gap-1 text-xs text-muted-foreground">Monto
                          <input name="amount" type="number" min="0.01" step="0.01" required className={inp + " w-28"} /></label>
                        <label className="grid gap-1 text-xs text-muted-foreground">Fecha
                          <input name="occurred_at" type="date" defaultValue={today} max={today} required className={inp} /></label>
                        <input name="method" maxLength={40} placeholder="Método" className={inp + " w-24"} />
                        <input name="reference" maxLength={120} placeholder="Referencia" className={inp + " w-28"} />
                        <SubmitButton size="sm" variant="outline" pendingText="Guardando…">Registrar pago</SubmitButton>
                      </ActionForm>
                    )}
                  </div>
                </details>
              );
            })}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Próximas cuotas</CardTitle></CardHeader>
          <CardContent>
            {inst.length === 0 ? <p className="text-sm text-muted-foreground">No hay cuotas pendientes.</p> : (
              <div className="divide-y">
                {inst.map((i) => {
                  const plan = planList.find((p) => p.id === i.plan_id)!;
                  const overdue = i.due_date < today;
                  return (
                    <div key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                      <span>
                        <span className="font-medium">{who(plan.contact_id)}</span>
                        <span className="text-muted-foreground"> · #{i.seq} · vence {i.due_date}</span>
                        {overdue && <span className="ml-2 rounded bg-destructive/15 px-1.5 py-0.5 text-xs text-destructive">Vencida</span>}
                      </span>
                      <span className="flex items-center gap-2">
                        <span className="tabular-nums">{m(i.amount)}</span>
                        {canRecord && (
                          <ActionForm action={recordPayment}>
                            <input type="hidden" name="contact" value={plan.contact_id} />
                            <input type="hidden" name="installment" value={i.id} />
                            <input type="hidden" name="amount" value={i.amount} />
                            <input type="hidden" name="occurred_at" value={today} />
                            <input type="hidden" name="key" value={randomUUID()} />
                            <SubmitButton size="sm" variant="outline" pendingText="…">Marcar pagada</SubmitButton>
                          </ActionForm>
                        )}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle>Transacciones del periodo</CardTitle></CardHeader>
        {(recent.data ?? []).length === 0 ? <CardContent><EmptyState title="No hay transacciones revisadas en este periodo" /></CardContent> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b text-left text-xs text-muted-foreground">
                <tr><th className="px-4 py-2">Fecha</th><th className="px-4 py-2">Contacto</th><th className="px-4 py-2">Tipo</th><th className="px-4 py-2">Estado</th><th className="px-4 py-2 text-right">Monto</th><th className="px-4 py-2" /></tr>
              </thead>
              <tbody className="divide-y">
                {((recent.data ?? []) as unknown as Tx[]).map((t) => (
                  <tr key={t.id}>
                    <td className="px-4 py-2"><LocalTime iso={t.occurred_at} mode="date" /></td>
                    <td className="px-4 py-2">{who(t.contact_id)}{t.reference && <span className="text-muted-foreground"> · {t.reference}</span>}</td>
                    <td className="px-4 py-2 capitalize">{({ payment: "pago", refund: "reembolso", chargeback: "contracargo" } as Record<string, string>)[t.type] ?? t.type}{t.source === "installment" && " · cuota"}</td>
                    <td className="px-4 py-2">{STATUS[t.status]}{t.review_note && <span className="text-muted-foreground"> · {t.review_note}</span>}</td>
                    <td className={`px-4 py-2 text-right tabular-nums ${t.type !== "payment" ? "text-destructive" : ""}`}>
                      {t.type !== "payment" && "−"}{money(Number(t.amount), t.currency)}</td>
                    <td className="px-4 py-2">
                      {canRecord && t.type === "payment" && t.status === "verified" && (
                        <details><summary className="cursor-pointer text-xs text-muted-foreground hover:underline">Reembolsar…</summary>
                          <ActionForm action={recordRefund} className="mt-2 flex flex-wrap items-center gap-1">
                            <input type="hidden" name="id" value={t.id} />
                            <input type="hidden" name="key" value={randomUUID()} />
                            <select name="type" className={inp}><option value="refund">Reembolso</option><option value="chargeback">Contracargo</option></select>
                            <input name="amount" type="number" min="0.01" step="0.01" max={t.amount} defaultValue={t.amount} required className={inp + " w-24"} />
                            <input name="note" maxLength={500} placeholder="Motivo" className={inp + " w-28"} />
                            <SubmitButton size="sm" variant="outline" pendingText="…">Guardar</SubmitButton>
                          </ActionForm>
                        </details>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
