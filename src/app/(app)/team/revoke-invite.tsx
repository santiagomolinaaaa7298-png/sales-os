"use client";
import { useTransition } from "react";
import { toast } from "sonner";
import { revokeInvitation } from "@/lib/orgs/actions";

export function RevokeInvite({ id }: { id: string }) {
  const [pending, start] = useTransition();
  return (
    <button disabled={pending} className="rounded-md border border-border px-2.5 py-1 text-xs hover:bg-muted disabled:opacity-50"
      onClick={() => start(async () => { const r = await revokeInvitation(id); if (r.ok) toast.success(r.message ?? "Listo"); else toast.error(r.error); })}>
      {pending ? "Revocando…" : "Revocar"}
    </button>
  );
}
