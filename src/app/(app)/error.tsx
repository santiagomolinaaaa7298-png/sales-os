"use client";
import { Button } from "@/components/ui/button";
export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto max-w-md space-y-3 py-20 text-center">
      <h2 className="text-lg font-semibold">Something went wrong</h2>
      <p className="text-sm text-muted-foreground">{error.digest ? `Reference: ${error.digest}` : "Please try again."}</p>
      <Button variant="outline" onClick={reset}>Retry</Button>
    </div>
  );
}
