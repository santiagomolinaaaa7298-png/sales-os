"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { browserClient } from "@/lib/supabase/browser";

/** Re-renders the current server page when rows of `table` change in this org (Supabase Realtime, RLS-filtered). */
export function RealtimeRefresh({ table, orgId }: { table: "appointments" | "tasks" | "opportunities"; orgId: string }) {
  const router = useRouter();
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const ch = browserClient().channel(`rt-${table}-${orgId}`)
      .on("postgres_changes", { event: "*", schema: "public", table, filter: `organization_id=eq.${orgId}` }, () => {
        clearTimeout(t); t = setTimeout(() => router.refresh(), 400);
      }).subscribe();
    return () => { clearTimeout(t); void browserClient().removeChannel(ch); };
  }, [table, orgId, router]);
  return null;
}
