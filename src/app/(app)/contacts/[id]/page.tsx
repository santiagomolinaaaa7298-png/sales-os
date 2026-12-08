import Link from "next/link";
import { notFound } from "next/navigation";
import { getAppContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { canReport, getMembers, nameOf } from "@/lib/sales/data";
import { addNote, bookAppointment, createTask, updateContact } from "@/lib/sales/actions";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label, Select } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { Badge, Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DateTimeInput, LocalTime } from "@/components/ui/datetime";
import { PageHeader } from "@/components/shell/page-header";
import { apptState, StateBadge } from "../../appointments/state";
import { CalendarBooker } from "@/components/calendar/calendar-booker";

export default async function ContactPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const ctx = await getAppContext();
  const supabase = await createClient();
  const { data: c } = await supabase.from("contacts").select("*").eq("id", id).eq("organization_id", ctx.org.id).maybeSingle();
  if (!c) notFound();

  const [members, { data: opps }, { data: appts }, { data: activity }, { data: attribution }, { data: tasks }] = await Promise.all([
    getMembers(ctx.org.id),
    supabase.from("opportunities").select("id, stage_id, status, value, closed_at, created_at").eq("contact_id", id).order("created_at", { ascending: false }),
    supabase.from("appointments").select("id, starts_at, ends_at, status, closer_id, meeting_url").eq("contact_id", id).order("starts_at", { ascending: false }),
    supabase.from("activity_logs").select("id, kind, summary, actor_id, created_at").eq("contact_id", id).order("created_at", { ascending: false }).limit(100),
    supabase.from("contact_attributions").select("*").eq("contact_id", id).order("captured_at"),
    supabase.from("tasks").select("id, title, due_at, status, assignee_id").eq("contact_id", id).eq("status", "open").order("due_at"),
  ]);
  // calendars the viewer can book into (RLS: appointments.book + offer access)
  const { data: calendars } = ctx.permissions.has("appointments.book")
    ? await supabase.from("calendars").select("id, name, max_days_ahead").eq("organization_id", ctx.org.id).eq("active", true).order("name")
    : { data: [] };
  const stageIds = [...new Set((opps ?? []).map((o) => o.stage_id))];
  const { data: stages } = stageIds.length ? await supabase.from("pipeline_stages").select("id, name").in("id", stageIds) : { data: [] };
  const stageName = new Map((stages ?? []).map((s) => [s.id, s.name]));
  const canWrite = ctx.permissions.has("contacts.write");
  const canBook = ctx.permissions.has("appointments.book");
  const closers = members.filter((m) => m.canRunCalls);
  const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1); tomorrow.setHours(10, 0, 0, 0);

  return (
    <div className="space-y-6">
      <PageHeader title={c.full_name} description={[c.email, c.phone].filter(Boolean).join(" · ") || "Sin datos de contacto"}>
        <Link href="/contacts" className="text-sm text-muted-foreground hover:underline">← Contactos</Link>
      </PageHeader>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader><CardTitle>Oportunidades</CardTitle></CardHeader>
            <CardContent className="space-y-2">
              {(opps ?? []).map((o) => (
                <div key={o.id} className="flex flex-wrap items-center gap-2 text-sm">
                  <Badge>{stageName.get(o.stage_id) ?? "—"}</Badge>
                  <span className="text-muted-foreground">{({ open: "Abierta", won: "Ganada", lost: "Perdida" } as Record<string, string>)[o.status] ?? o.status}</span>
                  {o.value != null && <span className="tabular-nums">{Number(o.value).toLocaleString("es")}</span>}
                  <span className="ml-auto text-xs text-muted-foreground">abierta el <LocalTime iso={o.created_at} mode="date" /></span>
                </div>
              ))}
              <Link href="/pipelines" className="text-xs text-muted-foreground hover:underline">Abrir pipeline →</Link>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Llamadas</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {(appts ?? []).length === 0 && <p className="text-sm text-muted-foreground">Aún no hay llamadas.</p>}
              {(appts ?? []).map((a) => {
                const st = apptState(a);
                return (
                  <div key={a.id} className="flex flex-wrap items-center gap-2 text-sm">
                    <LocalTime iso={a.starts_at} /> <StateBadge state={st} />
                    <span className="text-muted-foreground">con {nameOf(members, a.closer_id)}</span>
                    {(st === "pending_outcome" || st === "reported") && canReport(ctx, a.closer_id) && (
                      <Link href={`/appointments/${a.id}/report`} className="ml-auto text-xs font-medium hover:underline">
                        {st === "reported" ? "Editar reporte" : "Reportar resultado →"}</Link>
                    )}
                  </div>
                );
              })}
              {canBook && (calendars ?? []).length > 0 && (
                <details className="rounded-md border border-border" open>
                  <summary className="cursor-pointer select-none px-3 py-2 text-sm font-medium">Agendar desde un calendario</summary>
                  <CalendarBooker contactId={c.id} calendars={calendars!} />
                </details>
              )}
              {canBook && closers.length > 0 && (
                <details className="rounded-md border border-border">
                  <summary className="cursor-pointer select-none px-3 py-2 text-sm font-medium">{(calendars ?? []).length ? "Agendar manualmente (elige closer y horario)" : "Agendar llamada"}</summary>
                  <ActionForm action={bookAppointment} resetOnSuccess className="grid gap-3 p-3 sm:grid-cols-2">
                    <input type="hidden" name="contact" value={c.id} />
                    <div className="space-y-1"><Label htmlFor="closer">Closer</Label>
                      <Select id="closer" name="closer" className="w-full" defaultValue={c.closer_id ?? closers[0].id}>
                        {closers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select></div>
                    <div className="space-y-1"><Label htmlFor="starts">Inicio</Label><DateTimeInput id="starts" name="starts_at" required defaultDate={tomorrow} min="now" /></div>
                    <div className="space-y-1"><Label htmlFor="minutes">Duración</Label>
                      <Select id="minutes" name="minutes" className="w-full" defaultValue="60">
                        {[15, 30, 45, 60, 90, 120].map((m) => <option key={m} value={m}>{m} min</option>)}</Select></div>
                    <div className="space-y-1"><Label htmlFor="meeting_url">Link de la reunión</Label><Input id="meeting_url" name="meeting_url" type="url" placeholder="https://zoom.us/…" /></div>
                    <div className="space-y-1 sm:col-span-2"><Label htmlFor="notes">Notas para el closer</Label><Input id="notes" name="notes" maxLength={2000} /></div>
                    <div><SubmitButton pendingText="Agendando…">Agendar llamada</SubmitButton></div>
                  </ActionForm>
                </details>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Historial</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              {canWrite && (
                <ActionForm action={addNote} resetOnSuccess className="flex gap-2">
                  <input type="hidden" name="id" value={c.id} />
                  <Input name="body" placeholder="Agrega una nota…" required maxLength={5000} aria-label="Nota" />
                  <SubmitButton size="default" pendingText="…">Agregar</SubmitButton>
                </ActionForm>
              )}
              <ol className="space-y-3 border-l border-border pl-4">
                {(activity ?? []).map((ev) => (
                  <li key={ev.id} className="text-sm">
                    <div className={ev.kind === "note" ? "whitespace-pre-wrap" : ""}>{ev.summary}</div>
                    <div className="text-xs text-muted-foreground">{nameOf(members, ev.actor_id)} · <LocalTime iso={ev.created_at} /></div>
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader><CardTitle>Detalles</CardTitle></CardHeader>
            <CardContent>
              {canWrite ? (
                <ActionForm action={updateContact} className="space-y-3">
                  <input type="hidden" name="id" value={c.id} />
                  <div className="space-y-1"><Label htmlFor="e-name">Nombre</Label><Input id="e-name" name="full_name" defaultValue={c.full_name} required /></div>
                  <div className="space-y-1"><Label htmlFor="e-email">Email</Label><Input id="e-email" name="email" type="email" defaultValue={c.email ?? ""} /></div>
                  <div className="space-y-1"><Label htmlFor="e-phone">Teléfono</Label><Input id="e-phone" name="phone" defaultValue={c.phone ?? ""} /></div>
                  <div className="space-y-1"><Label htmlFor="e-setter">Setter</Label>
                    <Select id="e-setter" name="setter" className="w-full" defaultValue={c.setter_id ?? ""}><option value="">—</option>
                      {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select></div>
                  <div className="space-y-1"><Label htmlFor="e-closer">Closer</Label>
                    <Select id="e-closer" name="closer" className="w-full" defaultValue={c.closer_id ?? ""}><option value="">—</option>
                      {closers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select></div>
                  <div className="space-y-1"><Label htmlFor="e-tags">Etiquetas</Label><Input id="e-tags" name="tags" defaultValue={(c.tags ?? []).join(", ")} /></div>
                  <SubmitButton variant="outline" size="sm">Guardar</SubmitButton>
                </ActionForm>
              ) : (
                <dl className="space-y-1 text-sm"><dt className="text-muted-foreground">Setter</dt><dd>{nameOf(members, c.setter_id)}</dd>
                  <dt className="text-muted-foreground">Closer</dt><dd>{nameOf(members, c.closer_id)}</dd></dl>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Tareas abiertas</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-sm">
              {(tasks ?? []).length === 0 && <p className="text-muted-foreground">Ninguna.</p>}
              {(tasks ?? []).map((t) => (
                <div key={t.id}>{t.title}<div className="text-xs text-muted-foreground">{nameOf(members, t.assignee_id)}{t.due_at && <> · <LocalTime iso={t.due_at} /></>}</div></div>
              ))}
              <ActionForm action={createTask} resetOnSuccess className="flex gap-2 pt-2">
                <input type="hidden" name="contact" value={c.id} />
                <Input name="title" placeholder="Nueva tarea…" required maxLength={200} aria-label="Tarea" />
                <SubmitButton variant="outline" pendingText="…">Agregar</SubmitButton>
              </ActionForm>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Atribución</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-sm">
              {(attribution ?? []).length === 0 ? <p className="text-muted-foreground">Sin fuente registrada.</p> : (attribution ?? []).map((a) => (
                <div key={a.id} className="space-y-0.5">
                  <Badge>Toque {a.touch_type}</Badge>
                  {(["channel", "utm_source", "utm_medium", "utm_campaign", "campaign_id", "ad_id", "funnel", "landing_page"] as const)
                    .filter((k) => a[k]).map((k) => <div key={k} className="text-xs"><span className="text-muted-foreground">{k}:</span> {a[k]}</div>)}
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
