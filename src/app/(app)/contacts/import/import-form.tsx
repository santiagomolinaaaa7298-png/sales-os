"use client";
import Link from "next/link";
import { useActionState, useEffect } from "react";
import { toast } from "sonner";
import { importContacts } from "@/lib/sales/actions";
import { Label, Select } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";

export function ImportForm({ offers }: { offers: { id: string; name: string }[] }) {
  const [state, run] = useActionState(importContacts, null);
  useEffect(() => { if (state && !state.ok) toast.error(state.error); }, [state]);
  const summary = state && state.ok && "summary" in state ? state.summary : null;
  return (
    <div className="space-y-5">
      <form action={run} className="flex flex-wrap items-end gap-3">
        <div className="space-y-1.5"><Label htmlFor="offer">Oferta</Label>
          <Select id="offer" name="offer" required>{offers.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select></div>
        <div className="space-y-1.5"><Label htmlFor="file">Archivo CSV</Label>
          <input id="file" name="file" type="file" accept=".csv,text/csv" required className="block text-sm file:mr-3 file:rounded-md file:border file:border-border file:bg-background file:px-3 file:py-1.5 file:text-sm" /></div>
        <SubmitButton pendingText="Importando…">Importar</SubmitButton>
      </form>
      {summary && (
        <div role="status" className="space-y-3 rounded-md border border-border p-4 text-sm">
          <div className="flex flex-wrap gap-4">
            <span><b className="tabular-nums">{summary.created}</b> creados</span>
            <span><b className="tabular-nums">{summary.duplicates}</b> duplicados omitidos</span>
            <span className={summary.failed ? "text-destructive" : ""}><b className="tabular-nums">{summary.failed}</b> fallidos</span>
            <span className="text-muted-foreground">de {summary.total} filas</span>
          </div>
          {summary.ignored.length > 0 && <p className="text-muted-foreground">Columnas ignoradas: {summary.ignored.join(", ")}</p>}
          {summary.errors.length > 0 && (
            <ul className="max-h-60 space-y-1 overflow-y-auto text-xs">
              {summary.errors.map((e) => <li key={e.row}><span className="text-muted-foreground">Línea {e.row}:</span> {e.error}</li>)}
              {summary.failed > summary.errors.length && <li className="text-muted-foreground">…y {summary.failed - summary.errors.length} más</li>}
            </ul>
          )}
          {summary.created > 0 && <Link href="/contacts" className="inline-block underline">Ver contactos</Link>}
        </div>
      )}
    </div>
  );
}
