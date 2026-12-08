import type { MetricRow } from "@/lib/analytics/data";
import { money, pct } from "@/lib/analytics/format";

export function MetricsTable({ rows, labelOf, currency, keyHeader, marketing }: {
  rows: MetricRow[]; labelOf: (k: string) => string; currency: string; keyHeader: string; marketing?: boolean;
}) {
  if (rows.length === 0) return <p className="p-5 text-sm text-muted-foreground">No hay actividad en este periodo.</p>;
  const cols: { h: string; v: (r: MetricRow) => string | number }[] = [
    ...(marketing ? [{ h: "Leads", v: (r: MetricRow) => r.leads }] : []),
    { h: "Agendadas", v: (r) => r.booked },
    { h: "Asistencias", v: (r) => r.shows },
    { h: "Tasa de asistencia", v: (r) => pct(r.show_rate) },
    { h: "Calificadas", v: (r) => r.qualified },
    { h: "Ganadas", v: (r) => r.won },
    { h: "Tasa de cierre", v: (r) => pct(r.close_rate) },
    { h: "Contratado", v: (r) => money(r.contracted, currency) },
    { h: "Cobrado (reportado)", v: (r) => money(r.cash_reported, currency) },
    { h: marketing ? "Cobrado / agendada" : "Cobrado / asistencia", v: (r) => money(marketing ? r.cash_per_booked : r.cash_per_show, currency) },
  ];
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr className="border-b text-left text-xs text-muted-foreground">
          <th className="px-4 py-2 font-medium">{keyHeader}</th>
          {cols.map((c) => <th key={c.h} className="px-3 py-2 text-right font-medium">{c.h}</th>)}
        </tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-b last:border-0">
              <td className="px-4 py-2 font-medium">{labelOf(r.key)}</td>
              {cols.map((c) => <td key={c.h} className="px-3 py-2 text-right tabular-nums">{c.v(r)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
