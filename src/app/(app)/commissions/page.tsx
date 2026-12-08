import Link from "next/link";
import { redirect } from "next/navigation";
import { getAppContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { getActiveOffers, getMembers, nameOf } from "@/lib/sales/data";
import { getOrgCurrency } from "@/lib/analytics/data";
import { money } from "@/lib/analytics/format";
import { advanceCommissions, setCommissionRule } from "@/lib/finance/actions";
import { PageHeader } from "@/components/shell/page-header";
import { Card, CardContent, CardHeader, CardTitle, EmptyState } from "@/components/ui/card";
import { ActionForm } from "@/components/ui/action-form";
import { SubmitButton } from "@/components/ui/submit-button";
import { LocalTime } from "@/components/ui/datetime";

const STATUSES = ["estimated", "pending", "approved", "paid", "reversed"] as const;
const HINT: Record<string, string> = {
  estimated: "Según cobro reportado sin verificar", pending: "Pago verificado, pendiente de aprobación",
  approved: "Aprobada, aún sin pagar", paid: "Pagada", reversed: "Pago fallido: sin comisión",
};
const STATUS_LABEL: Record<string, string> = { estimated: "Estimada", pending: "Pendiente", approved: "Aprobada", paid: "Pagada", reversed: "Revertida" };
const ROLE_LABEL: Record<string, string> = { closer: "Closer", setter: "Setter" };
type Rec = { id: string; transaction_id: string; beneficiary_id: string; role: string; rate_percent: string; base_amount: string; amount: string; status: string; created_at: string };
type Rule = { id: string; role: string; offer_id: string | null; user_id: string | null; rate_percent: string; effective_from: string };
const inp = "h-9 rounded-md border bg-background px-2 text-sm";

export default async function Commissions({ searchParams }: { searchParams: Promise<{ status?: string; who?: string }> }) {
  const ctx = await getAppContext();
  const all = ctx.permissions.has("commissions.read_all");
  if (!all && !ctx.permissions.has("commissions.read_own")) redirect("/overview?denied=commissions");
  const manage = ctx.permissions.has("commissions.manage");
  const sp = await searchParams;
  const status = STATUSES.find((s) => s === sp.status) ?? null;
  const who = all ? (sp.who || null) : ctx.user.id;
  const supabase = await createClient();

  let q = supabase.from("commission_records").select("*").eq("organization_id", ctx.org.id).order("created_at", { ascending: false }).limit(300);
  if (who) q = q.eq("beneficiary_id", who);
  const [{ data: totalsRaw }, { data: recsRaw, error }, { data: rulesRaw }, members, offers, currency] = await Promise.all([
    (who ? supabase.from("commission_records").select("status, amount").eq("organization_id", ctx.org.id).eq("beneficiary_id", who)
         : supabase.from("commission_records").select("status, amount").eq("organization_id", ctx.org.id)).limit(10000),
    status ? q.eq("status", status) : q,
    supabase.from("commission_rules").select("id, role, offer_id, user_id, rate_percent, effective_from").eq("organization_id", ctx.org.id).is("effective_to", null).order("role"),
    getMembers(ctx.org.id), getActiveOffers(ctx.org.id), getOrgCurrency(ctx.org.id),
  ]);
  if (error) throw new Error(error.message);
  const recs = (recsRaw ?? []) as Rec[];
  const totals = Object.fromEntries(STATUSES.map((s) => [s, (totalsRaw ?? []).filter((r) => r.status === s).reduce((a, r) => a + Number(r.amount), 0)]));
  const rules = (rulesRaw ?? []) as Rule[];
  const offerName = (id: string | null) => (id ? offers.find((o) => o.id === id)?.name ?? "Oferta archivada" : "Todas las ofertas");
  const link = (p: Record<string, string | null>) => {
    const u = new URLSearchParams(); const v = { status, who: all ? who : null, ...p };
    Object.entries(v).forEach(([k, x]) => x && u.set(k, x)); return `/commissions?${u}`;
  };
  const reps = members.filter((m) => ["closer", "setter", "sdr", "sales_manager"].includes(m.role));

  return (
    <div className="space-y-6">
      <PageHeader title="Comisiones" description="Se calculan automáticamente a partir de las transacciones, con la tasa vigente al momento del pago. Los reembolsos y contracargos revierten la comisión." />
      {all && (
        <form method="get" className="flex items-end gap-2">
          {status && <input type="hidden" name="status" value={status} />}
          <label className="grid gap-1 text-xs text-muted-foreground">Persona
            <select name="who" defaultValue={who ?? ""} className={inp}>
              <option value="">Todos</option>
              {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select></label>
          <button className="h-9 rounded-md border px-3 text-sm font-medium hover:bg-muted">Aplicar</button>
        </form>
      )}
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {STATUSES.map((s) => (
          <Link key={s} href={link({ status: status === s ? null : s })}
            className={`rounded-lg border p-4 hover:bg-muted ${status === s ? "ring-2 ring-foreground" : ""}`}>
            <p className="text-xs capitalize text-muted-foreground">{STATUS_LABEL[s]}</p>
            <p className="text-xl font-semibold tabular-nums">{money(totals[s], currency)}</p>
            <p className="text-xs text-muted-foreground">{HINT[s]}</p>
          </Link>
        ))}
      </div>

      <Card>
        <CardHeader><CardTitle>{status ? `Comisiones: ${STATUS_LABEL[status].toLowerCase()}` : "Todas las comisiones"}</CardTitle></CardHeader>
        {recs.length === 0 ? <CardContent><EmptyState title="Sin comisiones" description={rules.length === 0 ? "Aún no hay tasas de comisión configuradas." : "Las comisiones aparecen cuando se reportan o registran pagos."} /></CardContent> : (
          <ActionForm action={advanceCommissions}>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b text-left text-xs text-muted-foreground">
                  <tr>{manage && <th className="w-8 px-4 py-2" />}<th className="px-4 py-2">Fecha</th><th className="px-4 py-2">Persona</th><th className="px-4 py-2">Rol</th>
                    <th className="px-4 py-2 text-right">Base</th><th className="px-4 py-2 text-right">Tasa</th><th className="px-4 py-2 text-right">Comisión</th><th className="px-4 py-2">Estado</th></tr>
                </thead>
                <tbody className="divide-y">
                  {recs.map((r) => (
                    <tr key={r.id}>
                      {manage && <td className="px-4 py-2">{["pending", "approved"].includes(r.status) && <input type="checkbox" name="ids" value={r.id} aria-label="Seleccionar" />}</td>}
                      <td className="px-4 py-2"><LocalTime iso={r.created_at} mode="date" /></td>
                      <td className="px-4 py-2">{nameOf(members, r.beneficiary_id)}</td>
                      <td className="px-4 py-2 capitalize">{ROLE_LABEL[r.role] ?? r.role}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{money(Number(r.base_amount), currency)}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{Number(r.rate_percent)}%</td>
                      <td className={`px-4 py-2 text-right font-medium tabular-nums ${Number(r.amount) < 0 ? "text-destructive" : ""}`}>{money(Number(r.amount), currency)}</td>
                      <td className="px-4 py-2 capitalize">{Number(r.amount) < 0 ? `reversión · ${STATUS_LABEL[r.status] ?? r.status}` : STATUS_LABEL[r.status] ?? r.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {manage && (
              <div className="flex gap-2 border-t p-4">
                <SubmitButton size="sm" name="to" value="approved" pendingText="…">Aprobar seleccionadas</SubmitButton>
                <SubmitButton size="sm" variant="outline" name="to" value="paid" pendingText="…">Marcar seleccionadas como pagadas</SubmitButton>
              </div>
            )}
          </ActionForm>
        )}
      </Card>

      {(all || manage) && (
        <Card>
          <CardHeader><CardTitle>Tasas de comisión</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <p className="text-xs text-muted-foreground">Porcentaje del cobro. Gana la tasa más específica: persona › oferta › todos. Cambiar una tasa crea una nueva versión desde ahora; los pagos anteriores mantienen su tasa.</p>
            {rules.length === 0 ? <p className="text-sm text-muted-foreground">No hay tasas configuradas: no se calculan comisiones.</p> : (
              <div className="divide-y rounded-md border">
                {rules.map((r) => (
                  <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                    <span><span className="capitalize font-medium">{ROLE_LABEL[r.role] ?? r.role}</span> · {r.user_id ? nameOf(members, r.user_id) : "Todos"} · {offerName(r.offer_id)}</span>
                    <span className="flex items-center gap-3">
                      <span className="font-semibold tabular-nums">{Number(r.rate_percent)}%</span>
                      <span className="text-xs text-muted-foreground">desde <LocalTime iso={r.effective_from} mode="date" /></span>
                      {manage && (
                        <ActionForm action={setCommissionRule}>
                          <input type="hidden" name="role" value={r.role} />
                          <input type="hidden" name="offer" value={r.offer_id ?? ""} />
                          <input type="hidden" name="user" value={r.user_id ?? ""} />
                          <input type="hidden" name="rate" value="" />
                          <button className="text-xs text-destructive hover:underline">Finalizar</button>
                        </ActionForm>
                      )}
                    </span>
                  </div>
                ))}
              </div>
            )}
            {manage && (
              <ActionForm action={setCommissionRule} resetOnSuccess className="flex flex-wrap items-end gap-2">
                <label className="grid gap-1 text-xs text-muted-foreground">Rol
                  <select name="role" className={inp}><option value="closer">Closer</option><option value="setter">Setter</option></select></label>
                <label className="grid gap-1 text-xs text-muted-foreground">Persona
                  <select name="user" className={inp}><option value="">Todos</option>
                    {reps.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
                <label className="grid gap-1 text-xs text-muted-foreground">Oferta
                  <select name="offer" className={inp}><option value="">Todas las ofertas</option>
                    {offers.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
                <label className="grid gap-1 text-xs text-muted-foreground">Tasa %
                  <input name="rate" type="number" min={0} max={100} step="0.01" required className={inp + " w-24"} /></label>
                <SubmitButton size="sm" pendingText="Guardando…">Guardar tasa</SubmitButton>
              </ActionForm>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
