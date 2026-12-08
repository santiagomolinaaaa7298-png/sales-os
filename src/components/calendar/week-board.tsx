"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

export type BoardAppt = {
  id: string; contact_id: string; contact: string; closer_id: string; setter: string | null;
  starts_at: string; ends_at: string; status: string; attendance: string | null; meeting_url: string | null;
};
type Closer = { id: string; name: string };

const STATUS_LABELS: Record<string, string> = { scheduled: "agendada", completed: "completada", cancelled: "cancelada", rescheduled: "reagendada" };
const PALETTE = ["#3b82f6", "#10b981", "#f59e0b", "#ec4899", "#8b5cf6", "#14b8a6", "#ef4444", "#84cc16", "#06b6d4", "#f97316"];
const HOUR_PX = 52;
const DAYS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const mondayOf = (d: Date) => { const m = new Date(d.getFullYear(), d.getMonth(), d.getDate()); m.setDate(m.getDate() - ((m.getDay() + 6) % 7)); return m; };
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const fmtTime = (d: Date) => d.toLocaleTimeString("es", { hour: "numeric", minute: "2-digit" });

/** Week grid of booked calls, one colour per closer. Renders in the viewer's local timezone. */
export function WeekBoard({ week, appts, closers }: { week: string; appts: BoardAppt[]; closers: Closer[] }) {
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => { setNow(new Date()); const t = setInterval(() => setNow(new Date()), 60_000); return () => clearInterval(t); }, []);

  const start = useMemo(() => mondayOf(new Date(`${week}T12:00:00`)), [week]);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const color = useMemo(() => new Map(closers.map((c, i) => [c.id, PALETTE[i % PALETTE.length]])), [closers]);
  const inWeek = appts.filter((a) => { const s = new Date(a.starts_at); return s >= start && s < addDays(start, 7); });
  const visible = inWeek.filter((a) => !hidden.has(a.closer_id));

  // Hour range: 8–21 by default, widened to fit any call this week.
  let lo = 8, hi = 21;
  for (const a of inWeek) { const s = new Date(a.starts_at), e = new Date(a.ends_at);
    lo = Math.min(lo, s.getHours()); hi = Math.max(hi, e.getHours() + (e.getMinutes() ? 1 : 0)); }
  hi = Math.min(Math.max(hi, lo + 1), 24);
  const hours = Array.from({ length: hi - lo }, (_, i) => lo + i);
  const top = (d: Date) => ((d.getHours() - lo) + d.getMinutes() / 60) * HOUR_PX;

  const toggle = (id: string) => setHidden((h) => { const n = new Set(h); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const label = `${start.toLocaleDateString("es", { month: "short", day: "numeric" })} – ${addDays(start, 6).toLocaleDateString("es", { month: "short", day: "numeric", year: "numeric" })}`;
  const count = (id: string) => inWeek.filter((a) => a.closer_id === id && a.status !== "cancelled" && a.status !== "rescheduled").length;
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-lg font-semibold">{label}</div>
          <div className="text-xs text-muted-foreground">{visible.length} llamada{visible.length === 1 ? "" : "s"} · horarios en {tz}</div>
        </div>
        <div className="flex items-center gap-1 text-sm">
          <Link href={`?week=${ymd(addDays(start, -7))}`} scroll={false} className="rounded-md border border-border px-3 py-1.5 hover:bg-muted">‹ Anterior</Link>
          <Link href="?" scroll={false} className="rounded-md border border-border px-3 py-1.5 hover:bg-muted">Esta semana</Link>
          <Link href={`?week=${ymd(addDays(start, 7))}`} scroll={false} className="rounded-md border border-border px-3 py-1.5 hover:bg-muted">Siguiente ›</Link>
        </div>
      </div>

      {closers.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {closers.map((c) => (
            <button key={c.id} type="button" onClick={() => toggle(c.id)}
              className={`flex items-center gap-1.5 rounded-full border border-border px-3 py-1 text-xs ${hidden.has(c.id) ? "opacity-40" : ""}`}>
              <span className="h-2 w-2 rounded-full" style={{ background: color.get(c.id) }} />{c.name}
              <span className="text-muted-foreground">{count(c.id)}</span>
            </button>
          ))}
        </div>
      )}

      <div className="overflow-x-auto rounded-lg border border-border">
        <div className="grid min-w-[860px]" style={{ gridTemplateColumns: "56px repeat(7, minmax(0, 1fr))" }}>
          <div className="border-b border-border" />
          {days.map((d, i) => {
            const today = now && ymd(d) === ymd(now);
            return (
              <div key={i} className={`flex items-baseline justify-between border-b border-l border-border px-2 py-2 ${today ? "bg-primary/10" : ""}`}>
                <span className={`text-xs uppercase ${today ? "text-primary" : "text-muted-foreground"}`}>{DAYS[i]}</span>
                <span className={`text-lg font-semibold ${today ? "text-primary" : ""}`}>{d.getDate()}</span>
              </div>
            );
          })}

          <div className="relative" style={{ height: hours.length * HOUR_PX }}>
            {hours.map((h) => (
              <div key={h} className="absolute right-2 -translate-y-1/2 text-[10px] text-muted-foreground" style={{ top: (h - lo) * HOUR_PX }}>
                {h > lo && new Date(2000, 0, 1, h).toLocaleTimeString("es", { hour: "numeric" })}
              </div>
            ))}
          </div>
          {days.map((d, i) => {
            const dayAppts = visible.filter((a) => ymd(new Date(a.starts_at)) === ymd(d))
              .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
            // side-by-side lanes for overlapping calls (different closers at the same time)
            const lanes: { a: BoardAppt; lane: number; of: number }[] = [];
            let group: { a: BoardAppt; lane: number }[] = [], groupEnd = 0;
            const flush = () => { const of = Math.max(...group.map((g) => g.lane)) + 1; group.forEach((g) => lanes.push({ ...g, of })); group = []; };
            for (const a of dayAppts) {
              const s = new Date(a.starts_at).getTime(), e = new Date(a.ends_at).getTime();
              if (group.length && s >= groupEnd) flush();
              const used = new Set(group.filter((g) => new Date(g.a.ends_at).getTime() > s).map((g) => g.lane));
              let lane = 0; while (used.has(lane)) lane++;
              group.push({ a, lane }); groupEnd = Math.max(groupEnd, e);
            }
            if (group.length) flush();
            const today = now && ymd(d) === ymd(now);
            return (
              <div key={i} className={`relative border-l border-border ${today ? "bg-primary/5" : ""}`} style={{ height: hours.length * HOUR_PX }}>
                {hours.map((h) => <div key={h} className="absolute inset-x-0 border-t border-border/50" style={{ top: (h - lo) * HOUR_PX }} />)}
                {today && now && now.getHours() >= lo && now.getHours() < hi && (
                  <div className="absolute inset-x-0 z-20 h-px bg-primary" style={{ top: top(now) }}>
                    <div className="-ml-1 -mt-1 h-2 w-2 rounded-full bg-primary" /></div>
                )}
                {lanes.map(({ a, lane, of }) => {
                  const s = new Date(a.starts_at), e = new Date(a.ends_at);
                  const h = Math.max(((e.getTime() - s.getTime()) / 3600e3) * HOUR_PX - 2, 20);
                  const c = color.get(a.closer_id) ?? "#64748b";
                  const dead = a.status === "cancelled" || a.status === "rescheduled";
                  const noShow = a.attendance === "no_show";
                  const pending = a.status === "scheduled" && now && e <= now;
                  const closerName = closers.find((x) => x.id === a.closer_id)?.name ?? "Closer";
                  return (
                    <Link key={a.id} href={pending ? `/appointments/${a.id}/report` : `/contacts/${a.contact_id}`}
                      title={`${a.contact} · ${fmtTime(s)}–${fmtTime(e)}\nCloser: ${closerName}${a.setter ? `\nSetter: ${a.setter}` : ""}\nEstado: ${noShow ? "no-show" : pending ? "resultado pendiente" : STATUS_LABELS[a.status] ?? a.status}`}
                      className={`absolute z-10 overflow-hidden rounded-md border px-1.5 py-1 text-[11px] leading-tight hover:z-30 hover:ring-1 hover:ring-foreground/30 ${dead ? "opacity-45" : ""}`}
                      style={{ top: top(s) + 1, height: h, left: `calc(${(lane / of) * 100}% + 2px)`, width: `calc(${100 / of}% - 4px)`,
                        background: `${c}22`, borderColor: `${c}66`, borderLeft: `3px solid ${c}` }}>
                      <div className="flex items-start justify-between gap-1">
                        <span className={`truncate font-medium ${dead ? "line-through" : ""}`}>{a.contact}</span>
                        {noShow && <span className="shrink-0 rounded bg-red-500/80 px-1 text-[9px] font-semibold text-white">NO-SHOW</span>}
                        {pending && <span className="shrink-0 rounded bg-amber-500/80 px-1 text-[9px] font-semibold text-white">REPORTAR</span>}
                      </div>
                      {h > 30 && <div className={`truncate text-muted-foreground ${dead ? "line-through" : ""}`}>{fmtTime(s)} · {closerName}</div>}
                    </Link>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
