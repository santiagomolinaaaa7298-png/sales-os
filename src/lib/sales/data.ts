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

export interface Reminders {
  pendingReports: { id: string; contactId: string; endsAt: string }[];
  upcomingCalls: { id: string; contactId: string; startsAt: string; meetingUrl: string | null }[];
  overdueTasks: number;
  dueSoonTasks: number;
  names: Record<string, string>;
  total: number;
}

/** The signed-in user's own reminders, derived live from operational tables (nothing stored). */
export const getMyReminders = cache(async (ctx: AppContext): Promise<Reminders> => {
  const supabase = await createClient();
  const now = new Date();
  const in24h = new Date(now.getTime() + 24 * 3600e3);
  const me = ctx.user.id, org = ctx.org.id;
  const [pending, upcoming, overdue, soon] = await Promise.all([
    supabase.from("v_pending_outcomes").select("id, contact_id, ends_at").eq("organization_id", org).eq("closer_id", me).order("ends_at").limit(20),
    supabase.from("appointments").select("id, contact_id, starts_at, meeting_url").eq("organization_id", org).eq("status", "scheduled")
      .or(`closer_id.eq.${me},setter_id.eq.${me}`).gt("starts_at", now.toISOString()).lte("starts_at", in24h.toISOString()).order("starts_at").limit(20),
    supabase.from("tasks").select("*", { count: "exact", head: true }).eq("organization_id", org).eq("assignee_id", me).eq("status", "open").lt("due_at", now.toISOString()),
    supabase.from("tasks").select("*", { count: "exact", head: true }).eq("organization_id", org).eq("assignee_id", me).eq("status", "open")
      .gte("due_at", now.toISOString()).lte("due_at", in24h.toISOString()),
  ]);
  const p = pending.data ?? [], u = upcoming.data ?? [];
  const cids = [...new Set([...p.map((x) => x.contact_id), ...u.map((x) => x.contact_id)])];
  const { data: cs } = cids.length ? await supabase.from("contacts").select("id, full_name").in("id", cids) : { data: [] };
  return {
    pendingReports: p.map((x) => ({ id: x.id, contactId: x.contact_id, endsAt: x.ends_at })),
    upcomingCalls: u.map((x) => ({ id: x.id, contactId: x.contact_id, startsAt: x.starts_at, meetingUrl: x.meeting_url })),
    overdueTasks: overdue.count ?? 0, dueSoonTasks: soon.count ?? 0,
    names: Object.fromEntries((cs ?? []).map((c) => [c.id, c.full_name])),
    total: p.length + (overdue.count ?? 0) + u.filter((x) => new Date(x.starts_at).getTime() - now.getTime() < 2 * 3600e3).length,
  };
});
