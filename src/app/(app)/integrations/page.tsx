import { requirePermission } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { integrationCommand } from "@/lib/integrations/actions";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ActionForm } from "@/components/ui/action-form";
import { LocalTime } from "@/components/ui/datetime";
import { CreateIntegrationForm } from "./create-form";

type Integration = { id: string; kind: string; name: string; url_hint: string; status: string; created_at: string };
type Delivery = { id: string; integration_id: string; event_type: string; status: string; attempts: number; response_status: number | null; last_error: string | null; created_at: string };
const KIND: Record<string, string> = { slack: "Slack", discord: "Discord", webhook: "Webhook" };
const btn = "text-xs hover:underline";

function Cmd({ id, op, label, danger }: { id: string; op: string; label: string; danger?: boolean }) {
  return (
    <ActionForm action={integrationCommand}>
      <input type="hidden" name="id" value={id} /><input type="hidden" name="op" value={op} />
      <button className={`${btn} ${danger ? "text-destructive" : ""}`}>{label}</button>
    </ActionForm>
  );
}

export default async function Integrations() {
  const ctx = await requirePermission("integrations.manage");
  const supabase = await createClient();
  const [{ data: ints }, { data: dels }] = await Promise.all([
    supabase.from("integrations").select("id, kind, name, url_hint, status, created_at").eq("organization_id", ctx.org.id).order("created_at"),
    supabase.from("deliveries").select("id, integration_id, event_type, status, attempts, response_status, last_error, created_at")
      .eq("organization_id", ctx.org.id).order("created_at", { ascending: false }).limit(50),
  ]);
  const list = (ints ?? []) as Integration[];
  const deliveries = (dels ?? []) as Delivery[];

  return (
    <div className="space-y-6">
      <PageHeader title="Integrations" description="Destinations for automation rules. Messages are sent from the database within about a minute, retried up to 5 times." />
      <Card>
        <CardHeader><CardTitle>Add a destination</CardTitle></CardHeader>
        <CardContent><CreateIntegrationForm /></CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Connected</CardTitle></CardHeader>
        <CardContent>
          {list.length === 0 ? <p className="text-sm text-muted-foreground">Nothing connected yet.</p> : (
            <div className="divide-y">
              {list.map((i) => (
                <div key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <span><span className="font-medium">{i.name}</span> <span className="text-muted-foreground">· {KIND[i.kind]} · {i.url_hint}</span></span>
                  <span className="flex items-center gap-3">
                    <Badge>{i.status === "active" ? "Active" : "Disabled"}</Badge>
                    {i.status === "active" && <Cmd id={i.id} op="test" label="Send test" />}
                    <Cmd id={i.id} op={i.status === "active" ? "disable" : "enable"} label={i.status === "active" ? "Disable" : "Enable"} />
                    <Cmd id={i.id} op="delete" label="Delete" danger />
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Recent deliveries</CardTitle></CardHeader>
        <CardContent>
          {deliveries.length === 0 ? <p className="text-sm text-muted-foreground">No deliveries yet.</p> : (
            <div className="divide-y">
              {deliveries.map((d) => (
                <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <span>
                    <span className="font-mono text-xs">{d.event_type}</span>
                    <span className="text-muted-foreground"> → {list.find((i) => i.id === d.integration_id)?.name ?? "deleted"} · <LocalTime iso={d.created_at} mode="relative" /></span>
                  </span>
                  <span className="flex items-center gap-3 text-xs">
                    <span className={d.status === "failed" ? "text-destructive" : d.status === "sent" ? "text-emerald-600" : "text-muted-foreground"}>
                      {d.status}{d.response_status ? ` · HTTP ${d.response_status}` : ""}{d.attempts > 1 ? ` · ${d.attempts} attempts` : ""}
                    </span>
                    {d.last_error && <span className="max-w-60 truncate text-muted-foreground" title={d.last_error}>{d.last_error}</span>}
                    {d.status === "failed" && <Cmd id={d.id} op="retry" label="Retry" />}
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
