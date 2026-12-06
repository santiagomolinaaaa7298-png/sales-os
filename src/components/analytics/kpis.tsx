import { Card, CardContent } from "@/components/ui/card";
import type { MetricRow } from "@/lib/analytics/data";
import { money, pct } from "@/lib/analytics/format";

export function Kpis({ m, currency, from, to }: { m: MetricRow; currency: string; from: string; to: string }) {
  const tiles = [
    { label: "Calls booked", value: m.booked },
    { label: "Shows", value: m.shows, sub: `${m.no_shows} no-show · ${m.cancelled} cancelled` },
    { label: "Show rate", value: pct(m.show_rate), sub: "shows ÷ (shows + no-shows)" },
    { label: "Close rate", value: pct(m.close_rate), sub: `${m.won} won ÷ ${m.shows} shows` },
    { label: "Qualified close rate", value: pct(m.qualified_close_rate), sub: `${m.qualified} qualified shows` },
    { label: "Contracted revenue", value: money(m.contracted, currency), sub: `AOV ${money(m.aov, currency)}` },
    { label: "Cash collected (reported)", value: money(m.cash_reported, currency), sub: "Unverified until payments are tracked (Phase 4)" },
    { label: "Cash per show", value: money(m.cash_per_show, currency), sub: `Per booked call ${money(m.cash_per_booked, currency)}` },
  ];
  const fmt = (s: string) => new Date(s).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">{fmt(from)} → {fmt(new Date(new Date(to).getTime() - 1).toISOString())}</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {tiles.map((t) => (
          <Card key={t.label}><CardContent className="pt-5">
            <div className="text-xs text-muted-foreground">{t.label}</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">{t.value}</div>
            {t.sub && <div className="mt-1 text-xs text-muted-foreground">{t.sub}</div>}
          </CardContent></Card>
        ))}
      </div>
    </div>
  );
}
