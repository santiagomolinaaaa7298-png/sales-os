"use client";
import { useTransition } from "react";
import { toast } from "sonner";
import { setOfferStatus } from "@/lib/orgs/actions";
import { Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/card";

export function OfferStatus({ id, status, editable }: { id: string; status: "active" | "paused" | "archived"; editable: boolean }) {
  const [pending, start] = useTransition();
  if (!editable) return <Badge>{status}</Badge>;
  return (
    <Select aria-label="Offer status" defaultValue={status} disabled={pending}
      onChange={(e) => start(async () => {
        const r = await setOfferStatus(id, e.target.value as typeof status);
        if (r.ok) toast.success(r.message ?? "Saved"); else toast.error(r.error);
      })}>
      <option value="active">Active</option><option value="paused">Paused</option><option value="archived">Archived</option>
    </Select>
  );
}
