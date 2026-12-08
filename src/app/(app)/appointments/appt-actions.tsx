"use client";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { cancelAppointment, rescheduleAppointment } from "@/lib/sales/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function ApptActions({ id }: { id: string }) {
  const [mode, setMode] = useState<"idle" | "cancel" | "reschedule">("idle");
  const [value, setValue] = useState("");
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ ok: boolean; message?: string; error?: string }>) => start(async () => {
    const r = await fn();
    if (r.ok) { toast.success(r.message ?? "Guardado"); setMode("idle"); setValue(""); } else toast.error(r.error ?? "Error");
  });

  if (mode === "idle") return (
    <div className="flex gap-1">
      <Button size="sm" variant="ghost" onClick={() => setMode("reschedule")}>Reagendar</Button>
      <Button size="sm" variant="ghost" onClick={() => setMode("cancel")}>Cancelar</Button>
    </div>
  );
  return (
    <form className="flex w-full flex-wrap gap-2 sm:w-auto" onSubmit={(e) => {
      e.preventDefault();
      if (mode === "cancel") run(() => cancelAppointment(id, value));
      else if (value) run(() => rescheduleAppointment(id, new Date(value).toISOString()));
    }}>
      {mode === "cancel"
        ? <Input value={value} onChange={(e) => setValue(e.target.value)} placeholder="Motivo (opcional)" className="h-8 w-48" aria-label="Motivo de cancelación" />
        : <Input type="datetime-local" required value={value} onChange={(e) => setValue(e.target.value)} className="h-8 w-52" aria-label="Nuevo horario" />}
      <Button size="sm" variant={mode === "cancel" ? "destructive" : "default"} disabled={pending}>{mode === "cancel" ? "Cancelar llamada" : "Mover"}</Button>
      <Button size="sm" variant="ghost" type="button" onClick={() => setMode("idle")}>Volver</Button>
    </form>
  );
}
