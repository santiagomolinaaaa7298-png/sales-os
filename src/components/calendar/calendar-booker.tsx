"use client";
import { useCallback, useState, useTransition } from "react";
import { toast } from "sonner";
import { bookFromCalendar, calendarSlots } from "@/lib/calendars/actions";
import { SlotPicker } from "./slot-picker";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";

/** Book a contact into a calendar's free slot; the database assigns the closer round-robin. */
export function CalendarBooker({ contactId, calendars }: { contactId: string; calendars: { id: string; name: string; max_days_ahead: number }[] }) {
  const [cal, setCal] = useState(calendars[0].id);
  const [slot, setSlot] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [key, setKey] = useState(0);
  const [pending, start] = useTransition();
  const load = useCallback((from: string, to: string) => calendarSlots(cal, from, to), [cal]);
  const current = calendars.find((c) => c.id === cal)!;
  return (
    <div className="space-y-3 p-3">
      {calendars.length > 1 && (
        <div className="space-y-1"><Label htmlFor="cal">Calendario</Label>
          <Select id="cal" value={cal} onChange={(e) => { setCal(e.target.value); setSlot(null); }} className="w-full">
            {calendars.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></div>
      )}
      <SlotPicker key={`${cal}-${key}`} load={load} value={slot} onChange={setSlot} maxDays={current.max_days_ahead} />
      <div className="space-y-1"><Label htmlFor="cal-notes">Notas para el closer</Label>
        <Input id="cal-notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} /></div>
      <Button type="button" disabled={!slot || pending} onClick={() => start(async () => {
        const r = await bookFromCalendar(cal, contactId, slot!, notes);
        if (r.ok) { toast.success(r.message ?? "Agendada"); setSlot(null); setNotes(""); }
        else { toast.error(r.error); setSlot(null); setKey(key + 1); }
      })}>{pending ? "Agendando…" : slot ? `Agendar ${new Date(slot).toLocaleString("es", { dateStyle: "medium", timeStyle: "short" })}` : "Elige un horario"}</Button>
    </div>
  );
}
