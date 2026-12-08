"use client";
import { useActionState, useEffect, useState } from "react";
import { toast } from "sonner";
import { submitPostCallReport } from "@/lib/sales/actions";
import { Input, Label, Select } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { DateTimeInput } from "@/components/ui/datetime";
import { cn } from "@/lib/utils";

export interface Existing {
  attendance: "showed" | "no_show" | "cancelled"; outcome: string | null; qualification: string | null; lead_score: number | null;
  urgency: string | null; stated_budget: number | null; main_objection_id: string | null; reason: string | null; notes: string | null;
  contract_value: number | null; cash_collected: number | null; payment_type: string | null; follow_up_at: string | null;
  objection_ids: string[];
}

function Choice({ name, options, value, onChange }: { name: string; options: [string, string][]; value: string; onChange: (v: string) => void }) {
  return (
    <div role="radiogroup" className="flex flex-wrap gap-2">
      {options.map(([v, label]) => (
        <label key={v} className={cn("cursor-pointer rounded-md border px-3 py-2 text-sm transition-colors",
          value === v ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted")}>
          <input type="radio" name={name} value={v} checked={value === v} onChange={() => onChange(v)} className="sr-only" />
          {label}
        </label>
      ))}
    </div>
  );
}

export function ReportForm({ appointmentId, objections, currency, existing }: {
  appointmentId: string; objections: { id: string; label: string }[]; currency: string; existing: Existing | null;
}) {
  // one key per form instance: double-clicks and network retries replay instead of duplicating
  const [key] = useState(() => crypto.randomUUID());
  const [state, run] = useActionState(submitPostCallReport, null);
  const [attendance, setAttendance] = useState<string>(existing?.attendance ?? "");
  const [outcome, setOutcome] = useState<string>(existing?.outcome ?? "");
  useEffect(() => { if (state && !state.ok) toast.error(state.error); }, [state]);
  const in3days = new Date(); in3days.setDate(in3days.getDate() + 3); in3days.setHours(10, 0, 0, 0);

  return (
    <form action={run} className="space-y-6">
      <input type="hidden" name="appointment" value={appointmentId} />
      <input type="hidden" name="idempotency_key" value={key} />

      <section className="space-y-2">
        <Label>¿El lead se presentó? *</Label>
        <Choice name="attendance" value={attendance} onChange={setAttendance}
          options={[["showed", "Asistió"], ["no_show", "No-show"], ["cancelled", "Cancelada"]]} />
      </section>

      {attendance === "showed" && (
        <>
          <section className="space-y-2">
            <Label>Resultado *</Label>
            <Choice name="outcome" value={outcome} onChange={setOutcome}
              options={[["won", "Cerrada / ganada"], ["follow_up", "Seguimiento"], ["lost", "Perdida"], ["disqualified", "Descalificada"]]} />
          </section>

          {outcome === "won" && (
            <section className="grid gap-3 rounded-md border border-emerald-500/40 p-4 sm:grid-cols-3">
              <div className="space-y-1"><Label htmlFor="cv">Valor del contrato ({currency}) *</Label>
                <Input id="cv" name="contract_value" type="number" min="1" step="0.01" required defaultValue={existing?.contract_value ?? ""} /></div>
              <div className="space-y-1"><Label htmlFor="cc">Cobrado hoy</Label>
                <Input id="cc" name="cash_collected" type="number" min="0" step="0.01" defaultValue={existing?.cash_collected ?? ""} /></div>
              <div className="space-y-1"><Label htmlFor="pt">Pago *</Label>
                <Select id="pt" name="payment_type" required className="w-full" defaultValue={existing?.payment_type ?? ""}>
                  <option value="" disabled>Elige…</option><option value="paid_in_full">Pago completo</option>
                  <option value="payment_plan">Plan de pagos</option><option value="deposit">Depósito</option></Select></div>
              <p className="text-xs text-muted-foreground sm:col-span-3">Se registran como cifras reportadas, sin verificar. Finanzas verifica los pagos en la Fase 4.</p>
            </section>
          )}
          {outcome === "follow_up" && (
            <section className="space-y-1 rounded-md border border-amber-500/40 p-4">
              <Label htmlFor="fu">Fecha de seguimiento *</Label>
              <DateTimeInput id="fu" name="follow_up_at" required min="now"
                defaultDate={existing?.follow_up_at ? new Date(existing.follow_up_at) : in3days} />
              <p className="text-xs text-muted-foreground">Crea un seguimiento y una tarea para el closer.</p>
            </section>
          )}

          <section className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1"><Label htmlFor="q">Calificación</Label>
              <Select id="q" name="qualification" className="w-full" defaultValue={existing?.qualification ?? ""}>
                <option value="">—</option><option value="qualified">Calificado</option><option value="unqualified">No calificado</option></Select></div>
            <div className="space-y-1"><Label htmlFor="ls">Puntaje del lead</Label>
              <Select id="ls" name="lead_score" className="w-full" defaultValue={existing?.lead_score?.toString() ?? ""}>
                <option value="">—</option>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}</Select></div>
            <div className="space-y-1"><Label htmlFor="u">Urgencia</Label>
              <Select id="u" name="urgency" className="w-full" defaultValue={existing?.urgency ?? ""}>
                <option value="">—</option><option value="low">Baja</option><option value="medium">Media</option><option value="high">Alta</option></Select></div>
            <div className="space-y-1"><Label htmlFor="b">Presupuesto declarado</Label>
              <Input id="b" name="stated_budget" type="number" min="0" step="0.01" defaultValue={existing?.stated_budget ?? ""} /></div>
            <div className="space-y-1 sm:col-span-2"><Label htmlFor="mo">Objeción principal</Label>
              <Select id="mo" name="main_objection_id" className="w-full" defaultValue={existing?.main_objection_id ?? ""}>
                <option value="">—</option>{objections.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</Select></div>
          </section>

          {objections.length > 0 && (
            <section className="space-y-2">
              <Label>Otras objeciones</Label>
              <div className="flex flex-wrap gap-3 text-sm">
                {objections.map((o) => (
                  <label key={o.id} className="flex items-center gap-1.5">
                    <input type="checkbox" name="objection_ids" value={o.id} defaultChecked={existing?.objection_ids.includes(o.id)} />{o.label}
                  </label>
                ))}
              </div>
            </section>
          )}
        </>
      )}

      {attendance && (
        <section className="space-y-3">
          <div className="space-y-1"><Label htmlFor="r">{attendance === "showed" ? "¿Por qué este resultado?" : "Motivo"}</Label>
            <Input id="r" name="reason" maxLength={500} defaultValue={existing?.reason ?? ""} /></div>
          <div className="space-y-1"><Label htmlFor="n">Notas</Label>
            <textarea id="n" name="notes" maxLength={5000} rows={4} defaultValue={existing?.notes ?? ""}
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" /></div>
        </section>
      )}

      <SubmitButton disabled={!attendance || (attendance === "showed" && !outcome)} pendingText="Guardando…" className="w-full sm:w-auto">
        {existing ? "Guardar cambios" : "Enviar reporte"}
      </SubmitButton>
    </form>
  );
}
