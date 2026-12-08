import Link from "next/link";
import { redirect } from "next/navigation";
import { getAppContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { canReport, getMembers, nameOf } from "@/lib/sales/data";
import { Card, CardContent, CardHeader, CardTitle, EmptyState } from "@/components/ui/card";
import { LocalTime } from "@/components/ui/datetime";
import { withRef } from "@/components/calendar/external-booking";
import { PageHeader } from "@/components/shell/page-header";
import { apptState, StateBadge } from "./state";
import { ApptActions } from "./appt-actions";
import { RealtimeRefresh } from "@/components/realtime-refresh";

type Appt = { id: string; contact_id: string; closer_id: string; setter_id: string | null; starts_at: string; ends_at: string; status: string; meeting_url: string | null };

export default async function AppointmentsPage({ searchParams }: { searchParams: Promise<{ reported?: string; who?: string }> }) {
  const ctx = await getAppContext();
  const seeAll = ctx.permissions.has("appointments.read_all");
  if (!seeAll && !ctx.permissions.has("call_outcomes.report") && !ctx.permissions.has("appointments.book")) redirect("/overview?denied=appointments");
  const { reported, who = seeAll ? "all" : "me" } = await searchParams;
  const supabase = await createClient();
  const since = new Date(Date.now() - 30 * 86400e3).toISOString();

  let base = supabase.from("appointments").select("id, contact_id, closer_id, setter_id, starts_at, ends_at, status, meeting_url")
    .eq("organization_id", ctx.org.id);
  if (who === "me") base = base.or(`closer_id.eq.${ctx.user.id},setter_id.eq.${ctx.user.id}`);
  let past = supabase.from("appointments").select("id, contact_id, closer_id, setter_id, starts_at, ends_at, status, meeting_url")
    .eq("organization_id", ctx.org.id).neq("status", "scheduled").gte("starts_at", since);
  if (who === "me") past = past.or(`closer_id.eq.${ctx.user.id},setter_id.eq.${ctx.user.id}`);
  const [{ data: scheduled, error }, { data: recent }, members] = await Promise.all([
    base.eq("status", "scheduled").order("starts_at").limit(300),
    past.order("starts_at", { ascending: false }).limit(100),
    getMembers(ctx.org.id),
  ]);
  if (error) throw new Error(error.message);
  const all = [...(scheduled ?? []), ...(recent ?? [])] as Appt[];
  const cids = [...new Set(all.map((a) => a.contact_id))];
  const { data: contacts } = cids.length ? await supabase.from("contacts").select("id, full_name").in("id", cids) : { data: [] };
  const cname = new Map((contacts ?? []).map((c) => [c.id, c.full_name]));
  const pending = (scheduled ?? []).filter((a) => apptState(a) === "pending_outcome") as Appt[];
  const upcoming = (scheduled ?? []).filter((a) => apptState(a) === "upcoming") as Appt[];
  const canBook = ctx.permissions.has("appointments.book");
  const isSetter = ctx.org.role === "setter" || ctx.org.role === "sdr";
  const [{ data: extLinks }, myRef] = await Promise.all([
    supabase.from("external_booking_links").select("id, name, url").eq("organization_id", ctx.org.id).order("created_at"),
    isSetter ? supabase.rpc("my_booking_ref", { p_org: ctx.org.id }).then((r) => r.data as string | null) : Promise.resolve(null),
  ]);

  const Row = ({ a }: { a: Appt }) => {
    const st = apptState(a);
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3 text-sm">
        <div className="min-w-48 flex-1">
          <Link href={`/contacts/${a.contact_id}`} className="font-medium hover:underline">{cname.get(a.contact_id) ?? "Contacto"}</Link>
          <div className="text-xs text-muted-foreground"><LocalTime iso={a.starts_at} /> · Closer {nameOf(members, a.closer_id)}{a.setter_id && <> · Setter {nameOf(members, a.setter_id)}</>}</div>
        </div>
        <StateBadge state={st} />
        {a.meeting_url && st === "upcoming" && <a href={a.meeting_url} target="_blank" rel="noreferrer" className="text-xs hover:underline">Unirse</a>}
        {(st === "pending_outcome" || st === "reported") && canReport(ctx, a.closer_id) && (
          <Link href={`/appointments/${a.id}/report`}
            className={st === "pending_outcome" ? "rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90" : "text-xs hover:underline"}>
            {st === "pending_outcome" ? "Reportar resultado" : "Editar reporte"}</Link>
        )}
        {st === "upcoming" && canBook && <ApptActions id={a.id} />}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <RealtimeRefresh table="appointments" orgId={ctx.org.id} />
      <PageHeader title="Citas" description="Agenda con el botón “Agendar cita”: la cita llega sola desde GHL, asignada al closer. Las llamadas pasadas quedan pendientes hasta que su closer reporte el resultado.">
        {(extLinks ?? []).map((l) => (
          <a key={l.id} href={withRef(l.url, myRef)} target="_blank" rel="noreferrer"
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
            Agendar cita{(extLinks ?? []).length > 1 ? ` · ${l.name}` : ""}</a>
        ))}
        {(extLinks ?? []).length === 0 && ctx.permissions.has("calendars.manage") && (
          <Link href="/calendars" className="rounded-md border border-border px-3 py-2 text-sm hover:bg-muted">Configurar botón “Agendar cita”</Link>
        )}
        {seeAll && (
          <div className="flex gap-1 text-sm">
            {(["all", "me"] as const).map((w) => (
              <Link key={w} href={`?who=${w}`} className={`rounded-md px-3 py-1.5 ${who === w ? "bg-muted font-medium" : "text-muted-foreground hover:bg-muted"}`}>
                {w === "all" ? "Todos" : "Mías"}</Link>
            ))}
          </div>
        )}
      </PageHeader>
      {reported && <div role="status" className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm">Reporte guardado.</div>}

      <Card className={pending.length ? "border-amber-500/50" : ""}>
        <CardHeader><CardTitle>Resultados pendientes ({pending.length})</CardTitle>
          <p className="text-xs text-muted-foreground">Llamadas que terminaron sin reporte. Las métricas de ventas solo cuentan llamadas reportadas.</p></CardHeader>
        <CardContent className="divide-y divide-border p-0">
          {pending.length === 0 ? <p className="px-5 pb-5 text-sm text-muted-foreground">Todo al día.</p> : pending.map((a) => <Row key={a.id} a={a} />)}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Próximas ({upcoming.length})</CardTitle></CardHeader>
        <CardContent className="divide-y divide-border p-0">
          {upcoming.length === 0 ? <div className="px-5 pb-5"><EmptyState title="No hay llamadas próximas" description={(extLinks ?? []).length ? "Usa el botón “Agendar cita” de arriba." : "Falta configurar el link de agenda de GHL en Calendarios."} /></div>
            : upcoming.map((a) => <Row key={a.id} a={a} />)}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Últimos 30 días</CardTitle></CardHeader>
        <CardContent className="divide-y divide-border p-0">
          {(recent ?? []).length === 0 ? <p className="px-5 pb-5 text-sm text-muted-foreground">Nada todavía.</p> : (recent as Appt[]).map((a) => <Row key={a.id} a={a} />)}
        </CardContent>
      </Card>
    </div>
  );
}
