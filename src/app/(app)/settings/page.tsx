import { redirect } from "next/navigation";
import { getAppContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { createOffer, createWorkspace, updateOrganization } from "@/lib/orgs/actions";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label, Select } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState } from "@/components/ui/card";
import { PageHeader } from "@/components/shell/page-header";
import Link from "next/link";
import { ROLE_LABELS } from "@/lib/auth/roles";
import { OfferStatus } from "./offer-status";
import { OrgSwitchButton } from "./org-switch";

export default async function SettingsPage() {
  const ctx = await getAppContext();
  if (!["org.manage", "workspaces.manage", "offers.manage", "audit.read"].some((x) => ctx.permissions.has(x as Parameters<typeof ctx.permissions.has>[0])))
    redirect("/overview?denied=org.manage");
  const can = (p: Parameters<typeof ctx.permissions.has>[0]) => ctx.permissions.has(p);
  const supabase = await createClient();
  const [{ data: org }, { data: workspaces }, { data: offers }, audit] = await Promise.all([
    supabase.from("organizations").select("name, slug, timezone, default_currency, cycle_start_day").eq("id", ctx.org.id).single(),
    supabase.from("workspaces").select("id, name, slug").eq("organization_id", ctx.org.id).order("created_at"),
    supabase.from("offers").select("id, name, slug, currency, status, workspace_id").eq("organization_id", ctx.org.id).order("created_at"),
    can("audit.read")
      ? supabase.from("audit_logs").select("id, action, entity_type, entity_id, actor_id, created_at")
          .eq("organization_id", ctx.org.id).order("created_at", { ascending: false }).limit(25)
      : Promise.resolve({ data: null }),
  ]);
  const wsName = new Map((workspaces ?? []).map((w) => [w.id, w.name]));
  const disabled = !can("org.manage");

  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader title="Settings" description={`Organization, workspaces, offers and audit trail — ${ctx.org.name}.`} />

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <div><CardTitle>Your organizations</CardTitle>
            <p className="text-xs text-muted-foreground">Each organization is fully isolated: data, team, roles and offer access never cross between them.</p></div>
          {ctx.canCreateOrg && <Link href="/organizations/new" className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:opacity-90">New organization</Link>}
        </CardHeader>
        <CardContent className="divide-y divide-border p-0">
          {ctx.orgs.map((o) => (
            <div key={o.id} className="flex items-center gap-3 px-5 py-2.5 text-sm">
              <span className="font-medium">{o.name}</span>
              <Badge>{ROLE_LABELS[o.role]}</Badge>
              <span className="ml-auto">{o.id === ctx.org.id ? <span className="text-xs text-muted-foreground">Active</span> : <OrgSwitchButton id={o.id} />}</span>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Organization</CardTitle></CardHeader>
        <CardContent>
          <ActionForm action={updateOrganization} className="grid gap-4 sm:grid-cols-2">
            <fieldset disabled={disabled} className="contents">
              <div className="space-y-1.5"><Label htmlFor="name">Name</Label><Input id="name" name="name" defaultValue={org?.name} required /></div>
              <div className="space-y-1.5"><Label htmlFor="timezone">Timezone (IANA)</Label><Input id="timezone" name="timezone" defaultValue={org?.timezone} required /></div>
              <div className="space-y-1.5"><Label htmlFor="cur">Default currency</Label><Input id="cur" name="default_currency" defaultValue={org?.default_currency} maxLength={3} required /></div>
              <div className="space-y-1.5"><Label htmlFor="cyc">Commercial cycle start day (1–28)</Label>
                <Input id="cyc" name="cycle_start_day" type="number" min={1} max={28} defaultValue={org?.cycle_start_day} required /></div>
              {!disabled && <div><SubmitButton>Save</SubmitButton></div>}
            </fieldset>
          </ActionForm>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Workspaces</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-2">{(workspaces ?? []).map((w) => <Badge key={w.id}>{w.name}</Badge>)}</div>
          {can("workspaces.manage") && (
            <ActionForm action={createWorkspace} resetOnSuccess className="flex gap-2">
              <Input name="name" placeholder="New workspace" className="max-w-xs" required aria-label="Workspace name" />
              <SubmitButton variant="outline">Add workspace</SubmitButton>
            </ActionForm>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Offers</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          {offers?.length ? (
            <div className="divide-y divide-border rounded-md border border-border">
              {offers.map((o) => (
                <div key={o.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                  <span className="font-medium">{o.name}</span>
                  <span className="text-xs text-muted-foreground">{wsName.get(o.workspace_id)} · {o.currency}</span>
                  <span className="ml-auto"><OfferStatus id={o.id} status={o.status as "active" | "paused" | "archived"} editable={can("offers.manage")} /></span>
                </div>
              ))}
            </div>
          ) : <EmptyState title="No offers yet" description="Offers hold their own pipelines, calendars, commission rules and dashboards." />}
          {can("offers.manage") && (
            <ActionForm action={createOffer} resetOnSuccess className="flex flex-wrap gap-2">
              <Input name="name" placeholder="Offer name" className="max-w-xs" required aria-label="Offer name" />
              <Select name="workspace_id" aria-label="Workspace">{(workspaces ?? []).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select>
              <Input name="currency" defaultValue={org?.default_currency ?? "USD"} maxLength={3} className="w-20" aria-label="Currency" />
              <SubmitButton variant="outline">Add offer</SubmitButton>
            </ActionForm>
          )}
        </CardContent>
      </Card>

      {audit.data && (
        <Card>
          <CardHeader><CardTitle>Audit log (latest 25)</CardTitle></CardHeader>
          <CardContent>
            <table className="w-full text-left text-xs">
              <thead className="text-muted-foreground"><tr><th className="py-1.5">When</th><th>Action</th><th>Entity</th><th>Actor</th></tr></thead>
              <tbody className="divide-y divide-border">
                {audit.data.map((a) => (
                  <tr key={a.id}><td className="py-1.5 tabular-nums">{new Date(a.created_at).toLocaleString()}</td>
                    <td>{a.action}</td><td>{a.entity_type}</td><td className="font-mono">{a.actor_id === ctx.user.id ? "you" : a.actor_id?.slice(0, 8) ?? "system"}</td></tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
