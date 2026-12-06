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
    if (r.ok) { toast.success(r.message ?? "Saved"); setMode("idle"); setValue(""); } else toast.error(r.error ?? "Error");
  });

  if (mode === "idle") return (
    <div className="flex gap-1">
      <Button size="sm" variant="ghost" onClick={() => setMode("reschedule")}>Reschedule</Button>
      <Button size="sm" variant="ghost" onClick={() => setMode("cancel")}>Cancel</Button>
    </div>
  );
  return (
    <form className="flex w-full flex-wrap gap-2 sm:w-auto" onSubmit={(e) => {
      e.preventDefault();
      if (mode === "cancel") run(() => cancelAppointment(id, value));
      else if (value) run(() => rescheduleAppointment(id, new Date(value).toISOString()));
    }}>
      {mode === "cancel"
        ? <Input value={value} onChange={(e) => setValue(e.target.value)} placeholder="Reason (optional)" className="h-8 w-48" aria-label="Cancel reason" />
        : <Input type="datetime-local" required value={value} onChange={(e) => setValue(e.target.value)} className="h-8 w-52" aria-label="New time" />}
      <Button size="sm" variant={mode === "cancel" ? "destructive" : "default"} disabled={pending}>{mode === "cancel" ? "Cancel call" : "Move"}</Button>
      <Button size="sm" variant="ghost" type="button" onClick={() => setMode("idle")}>Back</Button>
    </form>
  );
}
