"use client";
import { useEffect, useMemo, useState, useTransition } from "react";
import type { SlotsResult } from "@/lib/calendars/actions";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const DAY = 86400e3;
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

/** Free start times from the database, one week at a time, shown in the viewer's timezone. */
export function SlotPicker({ load, value, onChange, maxDays = 21 }: {
  load: (from: string, to: string) => Promise<SlotsResult>;
  value: string | null; onChange: (iso: string | null) => void; maxDays?: number;
}) {
  const [week, setWeek] = useState(0);
  const [slots, setSlots] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const weeks = Math.max(1, Math.ceil(maxDays / 7));

  useEffect(() => {
    const from = new Date(Date.now() + week * 7 * DAY);
    if (week > 0) from.setHours(0, 0, 0, 0);
    const to = new Date(Date.now() + (week + 1) * 7 * DAY); to.setHours(0, 0, 0, 0);
    start(async () => {
      const r = await load(from.toISOString(), to.toISOString());
      if (r.ok) { setSlots(r.slots); setError(null); setDay(r.slots[0] ? dayKey(new Date(r.slots[0])) : null); }
      else { setSlots([]); setError(r.error); }
    });
  }, [week, load]);

  const byDay = useMemo(() => {
    const m = new Map<string, Date[]>();
    for (const s of slots ?? []) { const d = new Date(s); const k = dayKey(d); m.set(k, [...(m.get(k) ?? []), d]); }
    return m;
  }, [slots]);
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <Button type="button" size="sm" variant="ghost" disabled={week === 0 || pending} onClick={() => { setWeek(week - 1); onChange(null); }}>← Anterior</Button>
        <span className="text-xs text-muted-foreground">Horarios en {tz}</span>
        <Button type="button" size="sm" variant="ghost" disabled={week >= weeks - 1 || pending} onClick={() => { setWeek(week + 1); onChange(null); }}>Siguiente →</Button>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {pending || slots === null ? <p className="text-sm text-muted-foreground">Cargando horarios libres…</p>
        : byDay.size === 0 ? <p className="text-sm text-muted-foreground">No hay horarios libres esta semana{week < weeks - 1 ? "; prueba la siguiente." : "."}</p>
        : (
          <>
            <div className="flex flex-wrap gap-1">
              {[...byDay.entries()].map(([k, ds]) => (
                <button key={k} type="button" onClick={() => setDay(k)}
                  className={cn("rounded-md border px-2.5 py-1.5 text-xs", day === k ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted")}>
                  {ds[0].toLocaleDateString("es", { weekday: "short", month: "short", day: "numeric" })}
                  <span className="ml-1 opacity-70">({ds.length})</span>
                </button>
              ))}
            </div>
            <div className="grid grid-cols-3 gap-1 sm:grid-cols-5">
              {(byDay.get(day ?? "") ?? []).map((d) => {
                const iso = d.toISOString();
                return (
                  <button key={iso} type="button" onClick={() => onChange(iso)} aria-pressed={value === iso}
                    className={cn("rounded-md border px-2 py-1.5 text-sm tabular-nums", value === iso ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted")}>
                    {d.toLocaleTimeString("es", { hour: "numeric", minute: "2-digit" })}
                  </button>
                );
              })}
            </div>
          </>
        )}
    </div>
  );
}
