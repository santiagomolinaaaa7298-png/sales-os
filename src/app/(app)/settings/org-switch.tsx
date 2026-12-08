"use client";
import { useTransition } from "react";
import { switchOrganization } from "@/lib/orgs/actions";

export function OrgSwitchButton({ id }: { id: string }) {
  const [pending, start] = useTransition();
  return (
    <button disabled={pending} onClick={() => start(() => switchOrganization(id, "/settings"))}
      className="rounded-md border border-border px-2.5 py-1 text-xs hover:bg-muted disabled:opacity-50">
      {pending ? "Cambiando…" : "Cambiar"}
    </button>
  );
}
