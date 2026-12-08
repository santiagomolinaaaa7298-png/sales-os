import { PERIODS, type GroupKey } from "@/lib/analytics/data";

const sel = "h-9 rounded-md border bg-background px-2 text-sm";

/** Plain GET form: filters live in the URL (shareable, no client state). */
export function Filters({ period, offer, offers, group, groups }: {
  period: string; offer?: string; offers?: { id: string; name: string }[];
  group?: GroupKey; groups?: { key: string; label: string }[];
}) {
  return (
    <form method="get" className="flex flex-wrap items-end gap-2">
      <label className="grid gap-1 text-xs text-muted-foreground">Periodo
        <select name="period" defaultValue={period} className={sel}>
          {PERIODS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
        </select>
      </label>
      {offers && offers.length > 1 && (
        <label className="grid gap-1 text-xs text-muted-foreground">Oferta
          <select name="offer" defaultValue={offer ?? ""} className={sel}>
            <option value="">Todas las ofertas</option>
            {offers.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </label>
      )}
      {groups && (
        <label className="grid gap-1 text-xs text-muted-foreground">Desglosar por
          <select name="group" defaultValue={group} className={sel}>
            {groups.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}
          </select>
        </label>
      )}
      <button className="h-9 rounded-md border px-3 text-sm font-medium hover:bg-muted">Aplicar</button>
    </form>
  );
}
