"use client";
import { Button } from "@/components/ui/button";
export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto max-w-md space-y-3 py-20 text-center">
      <h2 className="text-lg font-semibold">Algo salió mal</h2>
      <p className="text-sm text-muted-foreground">{error.digest ? `Referencia: ${error.digest}` : "Intenta de nuevo."}</p>
      <Button variant="outline" onClick={reset}>Reintentar</Button>
    </div>
  );
}
