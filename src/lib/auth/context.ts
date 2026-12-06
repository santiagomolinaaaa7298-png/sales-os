import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { Permission, RoleKey } from "@/lib/auth/roles";

export const ACTIVE_ORG_COOKIE = "sos_org";

export interface OrgSummary { id: string; name: string; slug: string; role: RoleKey }
export interface AppContext {
  user: { id: string; email: string; fullName: string | null };
  orgs: OrgSummary[];
  org: OrgSummary;
  permissions: Set<Permission>;
  /** Super Admin or Business Owner somewhere (DB enforces the same rule). */
  canCreateOrg: boolean;
}

/** Resolves the signed-in user, their orgs, the active org and its permissions.
 *  Permissions come from the DB (my_permissions RPC) — same source RLS uses. */
export const getAppContext = cache(async (): Promise<AppContext> => {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const load = () => Promise.all([
    supabase.from("organization_memberships")
      .select("role_key, organizations(id, name, slug)")
      .eq("user_id", user.id).eq("status", "active"),
    supabase.from("profiles").select("full_name").eq("id", user.id).maybeSingle(),
  ]);
  let [{ data: memberships, error }, { data: profile }] = await load();
  // No organization yet: pick up any pending invitation for this (confirmed) email.
  if (!error && !memberships?.length) {
    const { data: n } = await supabase.rpc("accept_my_invitations");
    if (n) [{ data: memberships, error }, { data: profile }] = await load();
  }
  if (error) throw new Error(`Failed to load memberships: ${error.message}`);

  const orgs: OrgSummary[] = (memberships ?? []).flatMap((m) => {
    const o = m.organizations as unknown as { id: string; name: string; slug: string } | null;
    return o ? [{ ...o, role: m.role_key as RoleKey }] : [];
  });
  if (orgs.length === 0) redirect("/onboarding");

  const wanted = (await cookies()).get(ACTIVE_ORG_COOKIE)?.value;
  const org = orgs.find((o) => o.id === wanted) ?? orgs[0];

  const { data: perms, error: pErr } = await supabase.rpc("my_permissions", { org: org.id });
  if (pErr) throw new Error(`Failed to load permissions: ${pErr.message}`);

  return {
    user: { id: user.id, email: user.email ?? "", fullName: profile?.full_name ?? null },
    orgs, org,
    permissions: new Set((perms as unknown as string[]) as Permission[]),
    canCreateOrg: orgs.some((o) => o.role === "super_admin" || o.role === "business_owner"),
  };
});

/** Server-side guard for pages/actions. */
export async function requirePermission(p: Permission) {
  const ctx = await getAppContext();
  if (!ctx.permissions.has(p)) redirect("/overview?denied=" + encodeURIComponent(p));
  return ctx;
}
