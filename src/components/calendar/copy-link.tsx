"use client";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

export function CopyLink({ url }: { url: string }) {
  return (
    <Button type="button" size="sm" variant="ghost" onClick={async () => {
      try { await navigator.clipboard.writeText(url); toast.success("Link copiado"); } catch { toast.error("No se pudo copiar; selecciona el link manualmente"); }
    }}>Copiar link</Button>
  );
}
