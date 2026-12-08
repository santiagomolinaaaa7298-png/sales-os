import Link from "next/link";
import { requirePermission } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { deleteRule, saveRule } from "@/lib/integrations/actions";
import { PageHeader } from "@/components/shell/page-header";
import { Card, CardContent, CardHeader, CardTitle, EmptyState } from "@/components/ui/card";
import { ActionForm } from "@/components/ui/action-form";
import { SubmitButton } from "@/components/ui/submit-button";

type Rule = { id: string; name: string; event_type: string; conditions: Record<string, string>; integration_id: string; enabled: boolean; version: number };
const inp = "h-9 rounded-md border bg-background px-2 text-sm";
const LABEL: Record<string, string> = {
  "contact.created": "Nuevo contacto", "appointment.booked": "Llamada agendada", "appointment.cancelled": "Llamada cancelada",
  "appointment.rescheduled": "Llamada reagendada", "call_outcome.reported": "Llamada reportada", "transaction.verified": "Pago verificado",
  "transaction.failed": "Pago fallido", "transaction.refund": "Reembolso", "transaction.chargeback": "Contracargo",
  "commissions.approved": "Comisiones aprobadas", "commissions.paid": "Comisiones pagadas",
};

function RuleFields({ r, ints, events }: { r?: Rule; ints: { id: string; name: string }[]; events: string[] }) {
  const [ck, cv] = Object.entries(r?.conditions ?? {})[0] ?? ["", ""];
  return (
    <>
      {r && <input type="hidden" name="id" value={r.id} />}
      <label className="grid gap-1 text-xs text-muted-foreground">Nombre
        <input name="name" required maxLength={80} defaultValue={r?.name} placeholder="Publicar ventas en Slack" className={inp} /></label>
      <label className="grid gap-1 text-xs text-muted-foreground">Cuando
        <select name="event" defaultValue={r?.event_type ?? "call_outcome.reported"} className={inp}>
          {events.map((e) => <option key={e} value={e}>{LABEL[e] ?? e}</option>)}
        </select></label>
      <label className="grid gap-1 text-xs text-muted-foreground">Solo si el campo
        <input name="cond_key" defaultValue={ck} maxLength={40} placeholder="outcome" className={inp + " w-28"} /></label>
      <label className="grid gap-1 text-xs text-muted-foreground">es igual a
        <input name="cond_value" defaultValue={cv} maxLength={120} placeholder="won" className={inp + " w-24"} /></label>
      <label className="grid gap-1 text-xs text-muted-foreground">Enviar a
        <select name="integration" defaultValue={r?.integration_id} className={inp}>
          {ints.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
        </select></label>
      {r && <label className="flex h-9 items-center gap-1 text-xs"><input type="checkbox" name="enabled" defaultChecked={r.enabled} /> Activa</label>}
    </>
  );
}

export default async function Automations() {
  const ctx = await requirePermission("automations.manage");
  const supabase = await createClient();
  const [{ data: rulesRaw }, { data: intsRaw }, { data: evs }] = await Promise.all([
    supabase.from("automation_rules").select("id, name, event_type, conditions, integration_id, enabled, version").eq("organization_id", ctx.org.id).order("created_at"),
    supabase.from("integrations").select("id, name").eq("organization_id", ctx.org.id).order("created_at"),
    supabase.rpc("automation_event_types"),
  ]);
  const rules = (rulesRaw ?? []) as Rule[];
  const ints = intsRaw ?? [];
  const events = ((evs ?? []) as string[]).filter((e) => e !== "integration.test");

  return (
    <div className="space-y-6">
      <PageHeader title="Automatizaciones" description="Cuando algo pasa en Sales OS, envíalo a un destino. Las condiciones comparan campos del evento (p. ej. outcome = won)." />
      {ints.length === 0 ? (
        <EmptyState title="Primero conecta un destino" description="Las reglas envían eventos a Slack, Discord o un webhook.">
          {ctx.permissions.has("integrations.manage") && <Link href="/integrations" className="text-sm font-medium underline">Ir a Integraciones</Link>}
        </EmptyState>
      ) : (
        <>
          <Card>
            <CardHeader><CardTitle>Nueva regla</CardTitle></CardHeader>
            <CardContent>
              <ActionForm action={saveRule} resetOnSuccess className="flex flex-wrap items-end gap-2">
                <RuleFields ints={ints} events={events} />
                <SubmitButton size="sm" pendingText="Guardando…">Crear regla</SubmitButton>
              </ActionForm>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Reglas</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {rules.length === 0 && <p className="text-sm text-muted-foreground">Aún no hay reglas.</p>}
              {rules.map((r) => (
                <div key={r.id} className={`rounded-md border p-3 ${r.enabled ? "" : "opacity-60"}`}>
                  <ActionForm action={saveRule} className="flex flex-wrap items-end gap-2">
                    <RuleFields r={r} ints={ints} events={events} />
                    <SubmitButton size="sm" variant="outline" pendingText="…">Guardar</SubmitButton>
                    <span className="ml-auto text-xs text-muted-foreground">v{r.version}</span>
                  </ActionForm>
                  <ActionForm action={deleteRule} className="mt-2">
                    <input type="hidden" name="id" value={r.id} />
                    <button className="text-xs text-destructive hover:underline">Eliminar regla</button>
                  </ActionForm>
                </div>
              ))}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
