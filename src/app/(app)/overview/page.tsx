import Link from "next/link";
import { getAppContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { MODULES, visibleModules } from "@/lib/navigation";
import { Badge, Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/shell/page-header";
import { getMyReminders } from "@/lib/sales/data";
import { RemindersCard } from "@/components/sales/reminders-card";
import { RealtimeRefresh } from "@/components/realtime-refresh";

export default async function Overview({ searchParams }: { searchParams: Promise<{ denied?: string }> }) {
  const ctx = await getAppContext();
  const { denied } = await searchParams;
  const supabase = await createClient();
  const count = (t: "offers" | "teams" | "workspaces" | "organization_memberships") =>
    supabase.from(t).select("*", { count: "exact", head: true }).eq("organization_id", ctx.org.id).then((r) => r.count ?? 0);
  // Organization-level figures and build status are for admins only.
  const isAdmin = ctx.permissions.has("org.manage");
  const [offers, teams, workspaces, members] = isAdmin
    ? await Promise.all([count("offers"), count("teams"), count("workspaces"), count("organization_memberships")])
    : [0, 0, 0, 0];
  const sales = ctx.permissions.has("contacts.read_all") || ctx.permissions.has("contacts.read_own");
  const reminders = sales ? await getMyReminders(ctx) : null;
  const stats = [
    { label: "Ofertas a las que tienes acceso", value: offers },
    { label: "Espacios de trabajo", value: workspaces },
    { label: "Equipos", value: teams },
    { label: "Integrantes", value: members },
  ];
  const phases = [1, 2, 3, 4, 5].map((p) => ({ p, mods: MODULES.filter((m) => m.phase === p) }));

  return (
    <div className="space-y-6">
      <PageHeader title={`Bienvenido${ctx.user.fullName ? `, ${ctx.user.fullName.split(" ")[0]}` : ""}`} description={ctx.org.name} />
      {denied && <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">No tienes acceso a esa página ({denied}).</div>}
      {reminders && <><RealtimeRefresh table="appointments" orgId={ctx.org.id} /><RealtimeRefresh table="tasks" orgId={ctx.org.id} /><RemindersCard r={reminders} /></>}
      {!isAdmin && (
        <Card>
          <CardHeader><CardTitle>Tu espacio de trabajo</CardTitle></CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {visibleModules(ctx.permissions).filter((m) => m.slug !== "overview" && m.status === "live").map((m) => (
              <Link key={m.slug} href={`/${m.slug}`}><Badge>{m.label}</Badge></Link>
            ))}
          </CardContent>
        </Card>
      )}
      {isAdmin && <>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map((s) => (
          <Card key={s.label}><CardContent className="pt-5">
            <div className="text-xs text-muted-foreground">{s.label}</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">{s.value}</div>
          </CardContent></Card>
        ))}
      </div>
      <Card>
        <CardHeader><CardTitle>Estado de desarrollo</CardTitle>
          <p className="text-sm text-muted-foreground">Los KPIs de ventas aparecen aquí cuando existan citas y resultados de llamadas (Fase 2–3). No se muestra ninguna métrica sin datos reales.</p>
        </CardHeader>
        <CardContent className="space-y-3">
          {phases.map(({ p, mods }) => (
            <div key={p} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="w-16 text-muted-foreground">Fase {p}</span>
              {mods.map((m) => (
                <Link key={m.slug} href={`/${m.slug}`}><Badge className={m.status === "live" ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400" : ""}>{m.label}</Badge></Link>
              ))}
            </div>
          ))}
        </CardContent>
      </Card>
      </>}
    </div>
  );
}
