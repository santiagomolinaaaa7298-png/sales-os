import { requirePermission } from "@/lib/auth/context";
import { getActiveOffers } from "@/lib/sales/data";
import { EMPTY, getMetrics, getOrgCurrency, parsePeriod } from "@/lib/analytics/data";
import { pct } from "@/lib/analytics/format";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Filters } from "@/components/analytics/filters";
import { MetricsTable } from "@/components/analytics/metrics-table";

export default async function MarketingAnalytics({ searchParams }: { searchParams: Promise<{ period?: string; offer?: string }> }) {
  const ctx = await requirePermission("analytics.marketing");
  const sp = await searchParams;
  const period = parsePeriod(sp.period);
  const offer = sp.offer || null;
  const [offers, currency, total, bySource] = await Promise.all([
    getActiveOffers(ctx.org.id), getOrgCurrency(ctx.org.id),
    getMetrics(ctx.org.id, period, { offer }), getMetrics(ctx.org.id, period, { offer, group: "source" }),
  ]);
  const t = total.rows[0] ?? EMPTY;
  const unattributed = bySource.rows.find((r) => r.key === "Unattributed")?.leads ?? 0;
  const funnel = [
    { label: "Leads", v: t.leads },
    { label: "Calls booked", v: t.booked, rate: t.leads ? t.booked / t.leads : null },
    { label: "Shows", v: t.shows, rate: t.show_rate },
    { label: "Closed won", v: t.won, rate: t.close_rate },
  ];
  return (
    <div className="space-y-6">
      <PageHeader title="Marketing Analytics" description="Lead source → revenue, by first-touch attribution (UTM source or channel)." />
      <Filters period={period} offer={offer ?? undefined} offers={offers} />
      <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
        <Badge className="mr-2">Data quality: missing</Badge>
        Ad spend is not connected yet (Phase 5 integrations), so CPL, CAC and ROAS are not shown. Cash is rep-reported, not verified.
        {t.leads > 0 && <> {pct(unattributed / t.leads)} of leads in this period have no attribution.</>}
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        {funnel.map((f) => (
          <Card key={f.label}><CardContent className="pt-5">
            <div className="text-xs text-muted-foreground">{f.label}</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">{f.v}</div>
            {"rate" in f && <div className="mt-1 text-xs text-muted-foreground">{pct(f.rate ?? null)} from previous step</div>}
          </CardContent></Card>
        ))}
      </div>
      <Card><CardHeader><CardTitle>By lead source</CardTitle></CardHeader>
        <MetricsTable rows={bySource.rows} labelOf={(k) => k} currency={currency} keyHeader="Source" marketing /></Card>
    </div>
  );
}
