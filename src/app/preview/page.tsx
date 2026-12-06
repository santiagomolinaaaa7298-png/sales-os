import { notFound } from "next/navigation";
import { MODULES, visibleModules } from "@/lib/navigation";
import { Sidebar } from "@/components/shell/sidebar";
import { Topbar } from "@/components/shell/topbar";
import { Badge, Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/shell/page-header";
import type { OrgSummary } from "@/lib/auth/context";

/** DEV-ONLY visual preview with clearly labelled sample data. Disabled in production. */
export default async function Preview({ searchParams }: { searchParams: Promise<{ role?: string }> }) {
  if (process.env.NODE_ENV === "production" && process.env.ENABLE_UI_PREVIEW !== "1") notFound();
  const role = (await searchParams).role === "closer" ? "closer" : "business_owner";
  const perms = role === "closer"
    ? new Set(["members.read", "contacts.read_own", "contacts.write", "call_outcomes.report", "commissions.read_own"])
    : new Set(MODULES.flatMap((m) => m.anyOf));
  const modules = visibleModules(perms);
  const org: OrgSummary = { id: "preview", name: "Demo Org (preview)", slug: "demo", role };
  const members = [
    ["Ana Pérez", "ana@demo.dev", "Business Owner"], ["Luis Gómez", "luis@demo.dev", "Sales Manager"],
    ["Marta Ruiz", "marta@demo.dev", "Closer"], ["Diego Sanz", "diego@demo.dev", "Setter"],
  ];
  return (
    <div className="flex h-screen overflow-hidden">
      <Sidebar modules={modules} />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="bg-amber-500/15 px-4 py-1 text-center text-xs text-amber-700 dark:text-amber-300">
          PREVIEW MODE — sample data, not connected to the database
        </div>
        <Topbar orgs={[org]} org={org} email="ana@demo.dev" modules={modules} />
        <main className="flex-1 space-y-6 overflow-y-auto p-6">
          <PageHeader title="Welcome, Ana" description={org.name} />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[["Offers you can access", 2], ["Workspaces", 1], ["Teams", 2], ["Members", 4]].map(([l, v]) => (
              <Card key={l}><CardContent className="pt-5"><div className="text-xs text-muted-foreground">{l}</div>
                <div className="mt-1 text-2xl font-semibold tabular-nums">{v}</div></CardContent></Card>
            ))}
          </div>
          <Card><CardHeader><CardTitle>Team members</CardTitle></CardHeader>
            <CardContent className="divide-y divide-border p-0">
              {members.map(([n, e, r]) => (
                <div key={e} className="flex items-center gap-3 px-5 py-3">
                  <div className="flex-1"><div className="text-sm font-medium">{n}</div><div className="text-xs text-muted-foreground">{e}</div></div>
                  <Badge>{r}</Badge>
                </div>
              ))}
            </CardContent></Card>
          <Card><CardHeader><CardTitle>Build status</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {[1, 2, 3, 4, 5].map((p) => (
                <div key={p} className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="w-16 text-muted-foreground">Phase {p}</span>
                  {MODULES.filter((m) => m.phase === p).map((m) => (
                    <Badge key={m.slug} className={m.status === "live" ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400" : ""}>{m.label}</Badge>
                  ))}
                </div>
              ))}
            </CardContent></Card>
        </main>
      </div>
    </div>
  );
}
