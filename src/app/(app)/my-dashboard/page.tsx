import Link from "next/link";
import { getAppContext } from "@/lib/auth/context";
import { EMPTY, getMetrics, getOrgCurrency, parsePeriod } from "@/lib/analytics/data";
import { getMyReminders } from "@/lib/sales/data";
import { PageHeader } from "@/components/shell/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Filters } from "@/components/analytics/filters";
import { Kpis } from "@/components/analytics/kpis";
import { Trend } from "@/components/analytics/trend";
import { RemindersCard } from "@/components/sales/reminders-card";
import { RealtimeRefresh } from "@/components/realtime-refresh";

export default async function MyDashboard({ searchParams }: { searchParams: Promise<{ period?: string }> }) {
  const ctx = await getAppContext();
  const period = parsePeriod((await searchParams).period);
  const sales = ctx.permissions.has("contacts.read_all") || ctx.permissions.has("contacts.read_own");
  const [currency, mine, daily, reminders] = await Promise.all([
    getOrgCurrency(ctx.org.id),
    getMetrics(ctx.org.id, period, { user: ctx.user.id }),
    getMetrics(ctx.org.id, period, { user: ctx.user.id, group: "day" }),
    sales ? getMyReminders(ctx) : Promise.resolve(null),
  ]);
  return (
    <div className="space-y-6">
      <RealtimeRefresh table="appointments" orgId={ctx.org.id} />
      <PageHeader title="Mi panel" description="Llamadas donde eres el closer o el setter.">
        <Link href="/leaderboards" className="text-sm font-medium underline-offset-4 hover:underline">Ranking →</Link>
      </PageHeader>
      <Filters period={period} />
      {reminders && <RemindersCard r={reminders} />}
      <Kpis m={mine.rows[0] ?? EMPTY} currency={currency} from={mine.from} to={mine.to} />
      <Card><CardHeader><CardTitle>Mis llamadas diarias</CardTitle></CardHeader><CardContent><Trend rows={daily.rows} /></CardContent></Card>
      <p className="text-xs text-muted-foreground">Las comisiones aparecerán aquí cuando se lance el módulo financiero (Fase 4).</p>
    </div>
  );
}
