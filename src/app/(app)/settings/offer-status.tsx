"use client";
import { useTransition } from "react";
import { toast } from "sonner";
import { setOfferStatus } from "@/lib/orgs/actions";
import { Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/card";

export function OfferStatus({ id, status, editable }: { id: string; status: "active" | "paused" | "archived"; editable: boolean }) {
  const [pending, start] = useTransition();
  if (!editable) return <Badge>{{ active: "Activa", paused: "Pausada", archived: "Archivada" }[status]}</Badge>;
  return (
    <Select aria-label="Estado de la oferta" defaultValue={status} disabled={pending}
      onChange={(e) => start(async () => {
        const r = await setOfferStatus(id, e.target.value as typeof status);
        if (r.ok) toast.success(r.message ?? "Guardado"); else toast.error(r.error);
      })}>
      <option value="active">Activa</option><option value="paused">Pausada</option><option value="archived">Archivada</option>
    </Select>
  );
}
