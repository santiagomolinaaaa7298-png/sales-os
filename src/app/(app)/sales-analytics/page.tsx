import { requirePermission } from "@/lib/auth/context";
import { getActiveOffers, getMembers } from "@/lib/sales/data";
import { EMPTY, GROUPS, getMetrics, getOrgCurrency, parsePeriod, type GroupKey } from "@/lib/analytics/data";
import { PageHeader } from "@/components/shell/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Filters } from "@/components/analytics/filters";
import { Kpis } from "@/components/analytics/kpis";
import { MetricsTable } from "@/components/analytics/metrics-table";
import { Trend } from "@/components/analytics/trend";
import { RealtimeRefresh } from "@/components/realtime-refresh";

const GROUP_LABELS: Record<string, string> = { closer: "Closer", setter: "Setter", offer: "Offer", source: "Lead source", day: "Day" };

export default async function SalesAnalytics({ searchParams }: { searchParams: Promise<{ period?: string; offer?: string; group?: string }> }) {
  const ctx = await requirePermission("analytics.sales");
  const sp = await searchParams;
  const period = parsePeriod(sp.period);
  const group: GroupKey = (GROUPS as readonly string[]).includes(sp.group ?? "") ? (sp.group as GroupKey) : "closer";
  const offer = sp.offer || null;
  const [offers, members, currency, total, breakdown, daily] = await Promise.all([
    getActiveOffers(ctx.org.id), getMembers(ctx.org.id), getOrgCurrency(ctx.org.id),
    getMetrics(ctx.org.id, period, { offer }),
    getMetrics(ctx.org.id, period, { offer, group }),
    getMetrics(ctx.org.id, period, { offer, group: "day" }),
  ]);
  const labelOf = (k: string) => {
    if (k === "none") return group === "setter" ? "No setter" : "—";
    if (group === "closer" || group === "setter") return members.find((m) => m.id === k)?.name ?? "Former member";
    if (group === "offer") return offers.find((o) => o.id === k)?.name ?? "Archived offer";
    return k;
  };
  return (
    <div className="space-y-6">
      <RealtimeRefresh table="appointments" orgId={ctx.org.id} />
      <PageHeader title="Sales Analytics" description="Computed in the database from appointments and post-call reports. Formulas: METRICS_DICTIONARY.md." />
      <Filters period={period} offer={offer ?? undefined} offers={offers} group={group}
        groups={GROUPS.map((g) => ({ key: g, label: GROUP_LABELS[g] }))} />
      <Kpis m={total.rows[0] ?? EMPTY} currency={currency} from={total.from} to={total.to} />
      <Card><CardHeader><CardTitle>Daily calls</CardTitle></CardHeader><CardContent><Trend rows={daily.rows} /></CardContent></Card>
      <Card><CardHeader><CardTitle>By {GROUP_LABELS[group].toLowerCase()}</CardTitle></CardHeader>
        <MetricsTable rows={breakdown.rows} labelOf={labelOf} currency={currency} keyHeader={GROUP_LABELS[group]} /></Card>
    </div>
  );
}
