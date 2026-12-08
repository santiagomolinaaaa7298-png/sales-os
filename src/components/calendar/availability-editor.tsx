"use client";
import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { saveAvailability } from "@/lib/calendars/actions";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";

export type Range = { weekday: number; start: string; end: string };
const DAYS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
const ORDER = [1, 2, 3, 4, 5, 6, 0];

/** Weekly hours editor. Saves the whole week in one RPC (replaces previous ranges). */
export function AvailabilityEditor({ userId, initialTz, initial }: { userId: string; initialTz: string | null; initial: Range[] }) {
  const browserTz = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "UTC";
  const [tz, setTz] = useState(initialTz ?? browserTz);
  const [ranges, setRanges] = useState<Range[]>(initial);
  const [pending, start] = useTransition();
  const zones = useMemo(() => {
    const all = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
    return all.includes(tz) ? all : [tz, ...all];
  }, [tz]);

  const set = (i: number, patch: Partial<Range>) => setRanges(ranges.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const add = (d: number) => {
    const last = ranges.filter((r) => r.weekday === d).at(-1);
    setRanges([...ranges, last ? { weekday: d, start: last.end, end: last.end < "20:00" ? "21:00" : "23:30" } : { weekday: d, start: "09:00", end: "17:00" }]);
  };
  const copyToWeekdays = () => {
    const mon = ranges.filter((r) => r.weekday === 1);
    setRanges([...ranges.filter((r) => r.weekday === 0 || r.weekday === 6 || r.weekday === 1),
      ...[2, 3, 4, 5].flatMap((d) => mon.map((r) => ({ ...r, weekday: d })))]);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">Zona horaria</span>
        <Select value={tz} onChange={(e) => setTz(e.target.value)} className="max-w-64" aria-label="Zona horaria">
          {zones.map((z) => <option key={z} value={z}>{z}</option>)}</Select>
      </div>
      <div className="divide-y divide-border rounded-md border border-border">
        {ORDER.map((d) => {
          const rows = ranges.map((r, i) => ({ r, i })).filter(({ r }) => r.weekday === d);
          return (
            <div key={d} className="flex flex-wrap items-start gap-3 px-3 py-2 text-sm">
              <div className="w-24 pt-1.5 font-medium">{DAYS[d]}</div>
              <div className="flex flex-1 flex-col gap-1">
                {rows.length === 0 && <span className="pt-1.5 text-muted-foreground">No disponible</span>}
                {rows.map(({ r, i }) => (
                  <div key={i} className="flex items-center gap-1">
                    <Input type="time" step={300} value={r.start} onChange={(e) => set(i, { start: e.target.value })} className="h-8 w-28" aria-label={`${DAYS[d]} inicio`} />
                    <span className="text-muted-foreground">–</span>
                    <Input type="time" step={300} value={r.end} onChange={(e) => set(i, { end: e.target.value })} className="h-8 w-28" aria-label={`${DAYS[d]} fin`} />
                    <Button type="button" size="sm" variant="ghost" onClick={() => setRanges(ranges.filter((_, j) => j !== i))} aria-label="Quitar horario">✕</Button>
                  </div>
                ))}
              </div>
              <Button type="button" size="sm" variant="ghost" onClick={() => add(d)}>+ Agregar horario</Button>
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={pending} onClick={() => start(async () => {
          const r = await saveAvailability(userId, tz, ranges);
          if (r.ok) toast.success(r.message ?? "Guardado"); else toast.error(r.error);
        })}>{pending ? "Guardando…" : "Guardar disponibilidad"}</Button>
        <Button type="button" variant="ghost" onClick={copyToWeekdays}>Copiar lunes a mar–vie</Button>
      </div>
    </div>
  );
}
