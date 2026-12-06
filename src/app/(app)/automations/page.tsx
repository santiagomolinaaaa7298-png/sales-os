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
  "contact.created": "New contact", "appointment.booked": "Call booked", "appointment.cancelled": "Call cancelled",
  "appointment.rescheduled": "Call rescheduled", "call_outcome.reported": "Call reported", "transaction.verified": "Payment verified",
  "transaction.failed": "Payment failed", "transaction.refund": "Refund", "transaction.chargeback": "Chargeback",
  "commissions.approved": "Commissions approved", "commissions.paid": "Commissions paid",
};

function RuleFields({ r, ints, events }: { r?: Rule; ints: { id: string; name: string }[]; events: string[] }) {
  const [ck, cv] = Object.entries(r?.conditions ?? {})[0] ?? ["", ""];
  return (
    <>
      {r && <input type="hidden" name="id" value={r.id} />}
      <label className="grid gap-1 text-xs text-muted-foreground">Name
        <input name="name" required maxLength={80} defaultValue={r?.name} placeholder="Post wins to Slack" className={inp} /></label>
      <label className="grid gap-1 text-xs text-muted-foreground">When
        <select name="event" defaultValue={r?.event_type ?? "call_outcome.reported"} className={inp}>
          {events.map((e) => <option key={e} value={e}>{LABEL[e] ?? e}</option>)}
        </select></label>
      <label className="grid gap-1 text-xs text-muted-foreground">Only if field
        <input name="cond_key" defaultValue={ck} maxLength={40} placeholder="outcome" className={inp + " w-28"} /></label>
      <label className="grid gap-1 text-xs text-muted-foreground">equals
        <input name="cond_value" defaultValue={cv} maxLength={120} placeholder="won" className={inp + " w-24"} /></label>
      <label className="grid gap-1 text-xs text-muted-foreground">Send to
        <select name="integration" defaultValue={r?.integration_id} className={inp}>
          {ints.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
        </select></label>
      {r && <label className="flex h-9 items-center gap-1 text-xs"><input type="checkbox" name="enabled" defaultChecked={r.enabled} /> Enabled</label>}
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
      <PageHeader title="Automations" description="When something happens in Sales OS, send it to a destination. Conditions match fields of the event (e.g. outcome = won)." />
      {ints.length === 0 ? (
        <EmptyState title="Connect a destination first" description="Rules send events to Slack, Discord or a webhook.">
          {ctx.permissions.has("integrations.manage") && <Link href="/integrations" className="text-sm font-medium underline">Go to Integrations</Link>}
        </EmptyState>
      ) : (
        <>
          <Card>
            <CardHeader><CardTitle>New rule</CardTitle></CardHeader>
            <CardContent>
              <ActionForm action={saveRule} resetOnSuccess className="flex flex-wrap items-end gap-2">
                <RuleFields ints={ints} events={events} />
                <SubmitButton size="sm" pendingText="Saving…">Create rule</SubmitButton>
              </ActionForm>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Rules</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {rules.length === 0 && <p className="text-sm text-muted-foreground">No rules yet.</p>}
              {rules.map((r) => (
                <div key={r.id} className={`rounded-md border p-3 ${r.enabled ? "" : "opacity-60"}`}>
                  <ActionForm action={saveRule} className="flex flex-wrap items-end gap-2">
                    <RuleFields r={r} ints={ints} events={events} />
                    <SubmitButton size="sm" variant="outline" pendingText="…">Save</SubmitButton>
                    <span className="ml-auto text-xs text-muted-foreground">v{r.version}</span>
                  </ActionForm>
                  <ActionForm action={deleteRule} className="mt-2">
                    <input type="hidden" name="id" value={r.id} />
                    <button className="text-xs text-destructive hover:underline">Delete rule</button>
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
