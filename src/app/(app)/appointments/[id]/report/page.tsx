import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getAppContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { canReport, getMembers, nameOf } from "@/lib/sales/data";
import { LocalTime } from "@/components/ui/datetime";
import { PageHeader } from "@/components/shell/page-header";
import { ReportForm, type Existing } from "./report-form";

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const ctx = await getAppContext();
  const supabase = await createClient();
  const { data: a } = await supabase.from("appointments").select("id, contact_id, closer_id, starts_at, ends_at, status, offer_id").eq("id", id).eq("organization_id", ctx.org.id).maybeSingle();
  if (!a) notFound();
  if (!canReport(ctx, a.closer_id)) redirect("/appointments");
  if (a.status === "cancelled" || a.status === "rescheduled") redirect("/appointments");

  const [{ data: contact }, { data: objections }, { data: existing }, { data: offer }, members] = await Promise.all([
    supabase.from("contacts").select("full_name").eq("id", a.contact_id).maybeSingle(),
    supabase.from("objections").select("id, label").eq("organization_id", ctx.org.id).eq("active", true).order("position"),
    supabase.from("call_outcomes").select("id, attendance, outcome, qualification, lead_score, urgency, stated_budget, main_objection_id, reason, notes, contract_value, cash_collected, payment_type, follow_up_at, revision").eq("appointment_id", id).maybeSingle(),
    supabase.from("offers").select("currency").eq("id", a.offer_id).maybeSingle(),
    getMembers(ctx.org.id),
  ]);
  let objIds: string[] = [];
  if (existing) {
    const { data } = await supabase.from("call_outcome_objections").select("objection_id").eq("call_outcome_id", existing.id);
    objIds = (data ?? []).map((o) => o.objection_id);
  }
  const started = new Date(a.starts_at).getTime() <= Date.now();

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader title={existing ? `Editar reporte (revisión ${existing.revision})` : "Reporte post-llamada"}
        description={`${contact?.full_name ?? "Contacto"} · Closer ${nameOf(members, a.closer_id)}`}>
        <Link href="/appointments" className="text-sm text-muted-foreground hover:underline">← Citas</Link>
      </PageHeader>
      <p className="text-sm text-muted-foreground">Llamada el <LocalTime iso={a.starts_at} />. Puedes reintentar el envío sin problema: el mismo envío nunca se aplica dos veces.</p>
      {started
        ? <ReportForm appointmentId={a.id} objections={objections ?? []} currency={offer?.currency ?? "USD"}
            existing={existing ? ({ ...existing, objection_ids: objIds } as Existing) : null} />
        : <p className="rounded-md border border-border p-4 text-sm">Esta llamada aún no empieza. Podrás reportarla cuando inicie.</p>}
    </div>
  );
}
