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
    { label: "Llamadas agendadas", v: t.booked, rate: t.leads ? t.booked / t.leads : null },
    { label: "Shows", v: t.shows, rate: t.show_rate },
    { label: "Cerradas ganadas", v: t.won, rate: t.close_rate },
  ];
  return (
    <div className="space-y-6">
      <PageHeader title="Analítica de marketing" description="Fuente del lead → ingresos, por atribución de primer contacto (fuente UTM o canal)." />
      <Filters period={period} offer={offer ?? undefined} offers={offers} />
      <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
        <Badge className="mr-2">Calidad de datos: faltante</Badge>
        El gasto en anuncios aún no está conectado (integraciones de la Fase 5), así que no se muestran CPL, CAC ni ROAS. El cash lo reportan los reps y no está verificado.
        {t.leads > 0 && <> {pct(unattributed / t.leads)} de los leads de este periodo no tienen atribución.</>}
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        {funnel.map((f) => (
          <Card key={f.label}><CardContent className="pt-5">
            <div className="text-xs text-muted-foreground">{f.label}</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">{f.v}</div>
            {"rate" in f && <div className="mt-1 text-xs text-muted-foreground">{pct(f.rate ?? null)} desde el paso anterior</div>}
          </CardContent></Card>
        ))}
      </div>
      <Card><CardHeader><CardTitle>Por fuente del lead</CardTitle></CardHeader>
        <MetricsTable rows={bySource.rows} labelOf={(k) => k} currency={currency} keyHeader="Fuente" marketing /></Card>
    </div>
  );
}
