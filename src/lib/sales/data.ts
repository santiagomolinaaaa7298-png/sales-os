import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import type { AppContext } from "@/lib/auth/context";
import type { RoleKey } from "@/lib/auth/roles";

export interface Member { id: string; name: string; email: string; role: RoleKey; canRunCalls: boolean }

/** Active members + whether their role can run calls (from role_permissions — the DB is the source). */
export const getMembers = cache(async (orgId: string): Promise<Member[]> => {
  const supabase = await createClient();
  const [{ data: ms }, { data: rp }] = await Promise.all([
    supabase.from("organization_memberships").select("user_id, role_key").eq("organization_id", orgId).eq("status", "active"),
    supabase.from("role_permissions").select("role_key").eq("permission_key", "call_outcomes.report"),
  ]);
  const callers = new Set((rp ?? []).map((r) => r.role_key));
  const ids = (ms ?? []).map((m) => m.user_id);
  const { data: profiles } = ids.length
    ? await supabase.from("profiles").select("id, email, full_name").in("id", ids)
    : { data: [] as { id: string; email: string; full_name: string | null }[] };
  const pm = new Map((profiles ?? []).map((p) => [p.id, p]));
  return (ms ?? []).map((m) => {
    const p = pm.get(m.user_id);
    return { id: m.user_id, name: p?.full_name || p?.email || "Member", email: p?.email ?? "", role: m.role_key as RoleKey, canRunCalls: callers.has(m.role_key) };
  }).sort((a, b) => a.name.localeCompare(b.name));
});

export const getActiveOffers = cache(async (orgId: string) => {
  const supabase = await createClient();
  const { data } = await supabase.from("offers").select("id, name, currency").eq("organization_id", orgId).eq("status", "active").order("name");
  return data ?? [];
});

export const nameOf = (members: Member[], id: string | null | undefined) =>
  id ? members.find((m) => m.id === id)?.name ?? "—" : "—";

export const canReport = (ctx: AppContext, closerId: string) =>
  (closerId === ctx.user.id && ctx.permissions.has("call_outcomes.report")) || ctx.permissions.has("call_outcomes.edit_any");
