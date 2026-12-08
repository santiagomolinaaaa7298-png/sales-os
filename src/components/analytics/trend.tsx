import type { MetricRow } from "@/lib/analytics/data";

/** Daily shows vs. won as paired bars. Values come straight from sales_metrics(group = day). */
export function Trend({ rows }: { rows: MetricRow[] }) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">No hay llamadas en este periodo.</p>;
  const max = Math.max(1, ...rows.map((r) => r.shows + r.no_shows));
  return (
    <div>
      <div className="mb-3 flex gap-4 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-foreground/25" />Realizadas + no-show</span>
        <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-primary" />Asistencias</span>
        <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-emerald-500" />Ganadas</span>
      </div>
      <div className="flex h-40 items-end gap-1 overflow-x-auto">
        {rows.map((r) => (
          <div key={r.key} className="group relative flex h-full min-w-5 flex-1 flex-col justify-end"
            title={`${r.key}: ${r.shows} asistencias, ${r.no_shows} no-shows, ${r.won} ganadas`}>
            <div className="relative w-full rounded-t-sm bg-foreground/15" style={{ height: `${((r.shows + r.no_shows) / max) * 100}%` }}>
              <div className="absolute inset-x-0 bottom-0 rounded-t-sm bg-primary" style={{ height: `${r.shows + r.no_shows ? (r.shows / (r.shows + r.no_shows)) * 100 : 0}%` }} />
              <div className="absolute inset-x-1 bottom-0 rounded-t-sm bg-emerald-500" style={{ height: `${r.shows + r.no_shows ? (r.won / (r.shows + r.no_shows)) * 100 : 0}%` }} />
            </div>
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-muted-foreground"><span>{rows[0].key}</span><span>{rows[rows.length - 1].key}</span></div>
    </div>
  );
}
