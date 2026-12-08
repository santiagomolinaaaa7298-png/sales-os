"use client";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { deleteCalendar } from "@/lib/calendars/actions";
import { Button } from "@/components/ui/button";

export function DeleteCalendar({ id }: { id: string }) {
  const [confirm, setConfirm] = useState(false);
  const [pending, start] = useTransition();
  if (!confirm) return <Button variant="destructive" size="sm" onClick={() => setConfirm(true)}>Eliminar…</Button>;
  return (
    <div className="flex gap-2">
      <Button variant="destructive" size="sm" disabled={pending} onClick={() => start(async () => {
        const r = await deleteCalendar(id);
        if (r && !r.ok) toast.error(r.error);
      })}>{pending ? "Eliminando…" : "Sí, eliminar"}</Button>
      <Button variant="ghost" size="sm" onClick={() => setConfirm(false)}>Cancelar</Button>
    </div>
  );
}
