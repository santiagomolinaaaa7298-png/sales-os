import { Card, CardContent } from "@/components/ui/card";
import type { MetricRow } from "@/lib/analytics/data";
import { money, pct } from "@/lib/analytics/format";

export function Kpis({ m, currency, from, to }: { m: MetricRow; currency: string; from: string; to: string }) {
  const tiles = [
    { label: "Llamadas agendadas", value: m.booked },
    { label: "Asistencias", value: m.shows, sub: `${m.no_shows} no-show · ${m.cancelled} canceladas` },
    { label: "Tasa de asistencia", value: pct(m.show_rate), sub: "asistencias ÷ (asistencias + no-shows)" },
    { label: "Tasa de cierre", value: pct(m.close_rate), sub: `${m.won} ganadas ÷ ${m.shows} asistencias` },
    { label: "Tasa de cierre calificada", value: pct(m.qualified_close_rate), sub: `${m.qualified} asistencias calificadas` },
    { label: "Ingresos contratados", value: money(m.contracted, currency), sub: `Ticket promedio ${money(m.aov, currency)}` },
    { label: "Cobrado (reportado)", value: money(m.cash_reported, currency), sub: "Sin verificar hasta registrar pagos (Fase 4)" },
    { label: "Cobrado por asistencia", value: money(m.cash_per_show, currency), sub: `Por llamada agendada ${money(m.cash_per_booked, currency)}` },
  ];
  const fmt = (s: string) => new Date(s).toLocaleDateString("es", { month: "short", day: "numeric", year: "numeric" });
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
