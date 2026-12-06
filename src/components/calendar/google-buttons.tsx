"use client";
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { disconnectGoogle, retryGoogleSync } from "@/lib/calendars/google-actions";
import { Button } from "@/components/ui/button";

export function GoogleButtons({ connected, failed }: { connected: boolean; failed: number }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  const run = (fn: () => Promise<{ ok: boolean; message?: string; error?: string }>) => start(async () => {
    const r = await fn(); if (r.ok) toast.success(r.message ?? "Done"); else toast.error(r.error ?? "Error");
  });
  return (
    <div className="flex flex-wrap gap-2">
      {/* full page navigation: route handler redirects to Google */}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <a href="/api/google/connect" className="inline-flex h-8 items-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90">
        {connected ? "Reconnect Google" : "Connect Google Calendar"}</a>
      {connected && <Button size="sm" variant="ghost" disabled={pending} onClick={() => router.refresh()}>Refresh status</Button>}
      {connected && failed > 0 && <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(retryGoogleSync)}>Retry failed ({failed})</Button>}
      {connected && <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(disconnectGoogle)}>Disconnect</Button>}
    </div>
  );
}
