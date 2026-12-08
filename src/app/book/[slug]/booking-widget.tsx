"use client";
import { useCallback, useState, useTransition } from "react";
import { publicBook, publicSlots, type BookResult } from "@/lib/calendars/actions";
import { SlotPicker } from "@/components/calendar/slot-picker";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

export function BookingWidget({ slug, maxDays, refCode }: { slug: string; maxDays: number; refCode?: string }) {
  const [slot, setSlot] = useState<string | null>(null);
  const [done, setDone] = useState<Extract<BookResult, { ok: true }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [key, setKey] = useState(0);
  const [pending, start] = useTransition();
  const load = useCallback((from: string, to: string) => publicSlots(slug, from, to), [slug]);

  if (done) return (
    <div role="status" className="space-y-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-5">
      <h2 className="text-lg font-semibold">¡Listo, quedó agendada!</h2>
      <p className="text-sm">{new Date(done.starts_at).toLocaleString("es", { dateStyle: "full", timeStyle: "short" })} ({Intl.DateTimeFormat().resolvedOptions().timeZone})</p>
      {done.meeting_url && <p className="text-sm">Únete aquí a esa hora: <a href={done.meeting_url} className="font-medium text-primary underline" target="_blank" rel="noreferrer">{done.meeting_url}</a></p>}
      <p className="text-xs text-muted-foreground">Guarda esta información: es posible que no recibas un correo de confirmación.</p>
    </div>
  );

  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <h2 className="text-sm font-semibold">1. Elige un horario</h2>
        <SlotPicker key={key} load={load} value={slot} onChange={setSlot} maxDays={maxDays} />
      </section>
      {slot && (
        <form className="space-y-3" onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          const v = (k: string) => String(fd.get(k) ?? "");
          start(async () => {
            const r = await publicBook(slug, { starts_at: slot, name: v("name"), email: v("email"), phone: v("phone"), notes: v("notes"),
              timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, website: v("website"), ref: refCode });
            if (r.ok) setDone(r);
            else { setError(r.error); if (/no longer available|ya no está disponible/.test(r.error)) { setSlot(null); setKey(key + 1); } }
          });
        }}>
          <h2 className="text-sm font-semibold">2. Tus datos — {new Date(slot).toLocaleString("es", { dateStyle: "medium", timeStyle: "short" })}</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1"><Label htmlFor="name">Nombre completo</Label><Input id="name" name="name" required maxLength={160} autoComplete="name" /></div>
            <div className="space-y-1"><Label htmlFor="email">Correo</Label><Input id="email" name="email" type="email" required maxLength={254} autoComplete="email" /></div>
            <div className="space-y-1"><Label htmlFor="phone">Teléfono (opcional)</Label><Input id="phone" name="phone" type="tel" maxLength={32} autoComplete="tel" /></div>
            <div className="space-y-1 sm:col-span-2"><Label htmlFor="notes">¿Algo que debamos saber? (opcional)</Label><Input id="notes" name="notes" maxLength={2000} /></div>
            {/* honeypot: hidden from people, bots fill it */}
            <div aria-hidden className="absolute -left-[9999px]"><label>Website<input name="website" tabIndex={-1} autoComplete="off" /></label></div>
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <Button type="submit" disabled={pending}>{pending ? "Agendando…" : "Confirmar cita"}</Button>
          <p className="text-xs text-muted-foreground">Solo usamos estos datos para esta llamada.</p>
        </form>
      )}
    </div>
  );
}
