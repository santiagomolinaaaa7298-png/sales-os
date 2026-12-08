"use client";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import { addStage, deleteStage, renameStage, reorderStages } from "@/lib/sales/actions";
import { Input, Select } from "@/components/ui/input";

interface Stage { id: string; name: string; kind: string; position: number }

export function StageEditor({ pipelineId, stages: initial, counts }: { pipelineId: string; stages: Stage[]; counts: Record<string, number> }) {
  const [stages, setStages] = useState(initial);
  const [pending, start] = useTransition();
  const [deleting, setDeleting] = useState<string | null>(null);
  const [moveTo, setMoveTo] = useState("");
  const [newName, setNewName] = useState("");
  const [after, setAfter] = useState("");
  useEffect(() => setStages(initial), [initial]);

  const run = (fn: () => Promise<{ ok: boolean; error?: string; message?: string }>, onFail?: () => void) =>
    start(async () => { const r = await fn(); if (!r.ok) { toast.error(r.error); onFail?.(); } else if (r.message) toast.success(r.message); });

  const move = (i: number, d: -1 | 1) => {
    const j = i + d; if (j < 0 || j >= stages.length) return;
    const prev = stages, next = [...stages]; [next[i], next[j]] = [next[j], next[i]];
    setStages(next);
    run(() => reorderStages(pipelineId, next.map((s) => s.id)), () => setStages(prev));
  };

  return (
    <div className="space-y-4">
      <ol className="divide-y divide-border rounded-lg border border-border">
        {stages.map((s, i) => (
          <li key={s.id} className="space-y-2 px-3 py-2">
            <div className="flex items-center gap-2">
              <span className="w-6 text-xs tabular-nums text-muted-foreground">{i + 1}</span>
              <Input defaultValue={s.name} maxLength={60} aria-label={`Nombre de la etapa ${i + 1}`} disabled={pending} className="h-8 flex-1"
                onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== s.name) run(() => renameStage(s.id, v), () => { e.target.value = s.name; }); }}
                onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
              <span className="hidden w-24 text-xs text-muted-foreground sm:inline">{s.kind === "custom" ? "personalizada" : `predeterminada · ${s.kind.replace("_", "-")}`}</span>
              <span className="w-10 text-right text-xs tabular-nums text-muted-foreground" title="Oportunidades en esta etapa">{counts[s.id] ?? 0}</span>
              <button aria-label="Subir" disabled={pending || i === 0} onClick={() => move(i, -1)} className="rounded p-1 hover:bg-muted disabled:opacity-30"><ArrowUp className="h-4 w-4" /></button>
              <button aria-label="Bajar" disabled={pending || i === stages.length - 1} onClick={() => move(i, 1)} className="rounded p-1 hover:bg-muted disabled:opacity-30"><ArrowDown className="h-4 w-4" /></button>
              {s.kind === "custom"
                ? <button aria-label={`Eliminar ${s.name}`} disabled={pending} onClick={() => { setDeleting(deleting === s.id ? null : s.id); setMoveTo(""); }} className="rounded p-1 text-destructive hover:bg-muted"><Trash2 className="h-4 w-4" /></button>
                : <span className="w-6" />}
            </div>
            {deleting === s.id && (
              <div className="flex flex-wrap items-center gap-2 pl-8 text-sm">
                {(counts[s.id] ?? 0) > 0 && (
                  <Select value={moveTo} onChange={(e) => setMoveTo(e.target.value)} aria-label="Mover oportunidades a" className="h-8">
                    <option value="">Mover {counts[s.id]} oportunidad(es) a…</option>
                    {stages.filter((x) => x.id !== s.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                  </Select>
                )}
                <button disabled={pending || ((counts[s.id] ?? 0) > 0 && !moveTo)}
                  onClick={() => run(async () => { const r = await deleteStage(s.id, moveTo || null); if (r.ok) setDeleting(null); return r; })}
                  className="h-8 rounded-md bg-destructive px-3 text-white disabled:opacity-50">Eliminar etapa</button>
                <button onClick={() => setDeleting(null)} className="h-8 rounded-md px-3 hover:bg-muted">Cancelar</button>
              </div>
            )}
          </li>
        ))}
      </ol>
      <form className="flex flex-wrap gap-2" onSubmit={(e) => {
        e.preventDefault(); const v = newName.trim(); if (!v) return;
        run(async () => { const r = await addStage(pipelineId, v, after || null); if (r.ok) setNewName(""); return r; });
      }}>
        <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Nombre de la nueva etapa…" maxLength={60} aria-label="Nombre de la nueva etapa" className="max-w-xs" />
        <Select value={after} onChange={(e) => setAfter(e.target.value)} aria-label="Posición">
          <option value="">al final</option>
          {stages.map((s) => <option key={s.id} value={s.id}>después de {s.name}</option>)}
        </Select>
        <button disabled={pending || !newName.trim()} className="h-9 rounded-md bg-primary px-4 text-sm text-primary-foreground disabled:opacity-50">Agregar etapa</button>
      </form>
    </div>
  );
}
