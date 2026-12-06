"use client";
import { useActionState, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { createLeadSource, type LeadSourceResult } from "@/lib/integrations/actions";
import { SubmitButton } from "@/components/ui/submit-button";
import { CopyLink } from "@/components/calendar/copy-link";

const inp = "h-9 rounded-md border bg-background px-2 text-sm";

/** Creates an inbound lead source and shows its webhook URL once. */
export function LeadSourceForm({ offers }: { offers: { id: string; name: string }[] }) {
  const [state, run] = useActionState<LeadSourceResult | null, FormData>(createLeadSource, null);
  const [origin, setOrigin] = useState("");
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => setOrigin(window.location.origin), []);
  useEffect(() => {
    if (!state) return;
    if (state.ok) { toast.success(state.message); ref.current?.reset(); } else toast.error(state.error);
  }, [state]);
  const url = state?.ok && state.token ? `${origin}/api/inbound/leads/${state.token}` : null;
  return (
    <div className="space-y-3">
      <form ref={ref} action={run} className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-xs text-muted-foreground">From
          <select name="kind" className={inp}><option value="ghl">GoHighLevel</option><option value="webhook">Other (JSON webhook)</option></select></label>
        <label className="grid gap-1 text-xs text-muted-foreground">Name
          <input name="name" required maxLength={80} placeholder="GHL — new leads" className={inp} /></label>
        <label className="grid gap-1 text-xs text-muted-foreground">Leads go to offer
          <select name="offer" required className={inp}>{offers.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
        <SubmitButton size="sm" pendingText="Creating…">Create webhook URL</SubmitButton>
      </form>
      {url && (
        <div role="status" className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          <p className="font-medium">Webhook URL — copy it now, it will not be shown again (it works like a password):</p>
          <code className="block break-all font-mono text-xs">{url}</code>
          <CopyLink url={url} />
          <p className="text-xs text-muted-foreground">In GoHighLevel: Automation → Workflows → trigger <b>Contact Created</b> (or Form Submitted) → action <b>Webhook</b> → Method POST, URL above. GHL sends the contact fields automatically.</p>
        </div>
      )}
    </div>
  );
}
