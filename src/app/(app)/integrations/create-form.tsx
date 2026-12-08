"use client";
import { useActionState, useEffect, useRef } from "react";
import { toast } from "sonner";
import { createIntegration, type CreateResult } from "@/lib/integrations/actions";
import { SubmitButton } from "@/components/ui/submit-button";

const inp = "h-9 rounded-md border bg-background px-2 text-sm";

/** Shows the webhook signing secret once, right after creation. */
export function CreateIntegrationForm() {
  const [state, run] = useActionState<CreateResult | null, FormData>(createIntegration, null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!state) return;
    if (state.ok) { toast.success(state.message); ref.current?.reset(); } else toast.error(state.error);
  }, [state]);
  return (
    <div className="space-y-3">
      <form ref={ref} action={run} className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-xs text-muted-foreground">Tipo
          <select name="kind" className={inp}><option value="slack">Slack (incoming webhook)</option><option value="discord">Discord (webhook)</option><option value="webhook">Webhook (JSON firmado)</option></select></label>
        <label className="grid gap-1 text-xs text-muted-foreground">Nombre
          <input name="name" required maxLength={80} placeholder="#sales-wins" className={inp} /></label>
        <label className="grid flex-1 gap-1 text-xs text-muted-foreground">URL
          <input name="url" type="url" required maxLength={500} placeholder="https://hooks.slack.com/services/…" className={inp + " min-w-64"} /></label>
        <SubmitButton size="sm" pendingText="Agregando…">Agregar integración</SubmitButton>
      </form>
      {state?.ok && state.secret && (
        <div role="status" className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          <p className="font-medium">Secreto de firma: cópialo ahora, no se mostrará de nuevo:</p>
          <code className="mt-1 block break-all font-mono text-xs">{state.secret}</code>
          <p className="mt-1 text-xs text-muted-foreground">Verifica cada solicitud: el HMAC-SHA256 en hex de <code>X-SalesOS-Timestamp + &quot;.&quot; + raw body</code> debe ser igual a <code>X-SalesOS-Signature</code> (después de <code>sha256=</code>).</p>
        </div>
      )}
    </div>
  );
}
