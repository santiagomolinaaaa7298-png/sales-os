"use client";
import { useTransition } from "react";
import { toast } from "sonner";
import { setTaskStatus } from "@/lib/sales/actions";

export function TaskToggle({ id, done }: { id: string; done: boolean }) {
  const [pending, start] = useTransition();
  return (
    <input type="checkbox" className="h-4 w-4" aria-label={done ? "Marcar como abierta" : "Marcar como hecha"} checked={done} disabled={pending}
      onChange={() => start(async () => { const r = await setTaskStatus(id, done ? "open" : "done"); if (!r.ok) toast.error(r.error); })} />
  );
}
