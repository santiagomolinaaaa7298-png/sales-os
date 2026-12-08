import { redirect } from "next/navigation";
import { requirePermission } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { ROLE_KEYS, ROLE_LABELS, type RoleKey } from "@/lib/auth/roles";
import { addMember } from "@/lib/orgs/actions";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Select } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/shell/page-header";
import { MemberRow } from "./member-row";
import { RevokeInvite } from "./revoke-invite";

export default async function TeamPage() {
  const ctx = await requirePermission("members.read");
  if (!ctx.permissions.has("members.manage") && !ctx.permissions.has("teams.manage")) redirect("/overview?denied=members.manage");
  const canManage = ctx.permissions.has("members.manage");
  const supabase = await createClient();
  const [{ data: members, error }, { data: offers }, { data: access }, { data: roles }] = await Promise.all([
    supabase.from("organization_memberships").select("id, user_id, role_key, status, created_at")
      .eq("organization_id", ctx.org.id).order("created_at"),
    supabase.from("offers").select("id, name").eq("organization_id", ctx.org.id).neq("status", "archived").order("name"),
    canManage ? supabase.from("offer_access").select("user_id, offer_id").eq("organization_id", ctx.org.id) : Promise.resolve({ data: [] }),
    supabase.from("roles").select("key, rank"),
  ]);
  const { data: invites } = await supabase.from("organization_invitations").select("id, email, role_key, created_at")
    .eq("organization_id", ctx.org.id).eq("status", "pending").order("created_at", { ascending: false });
  // Other organizations where the actor can also manage members (each membership stays independent).
  const { data: managerRoles } = canManage && ctx.orgs.length > 1
    ? await supabase.from("role_permissions").select("role_key").eq("permission_key", "members.manage")
    : { data: [] as { role_key: string }[] };
  const mgr = new Set((managerRoles ?? []).map((r) => r.role_key));
  const otherOrgs = ctx.orgs.filter((o) => o.id !== ctx.org.id && mgr.has(o.role));
  if (error) throw new Error(error.message);
  const ids = (members ?? []).map((m) => m.user_id);
  const { data: profiles } = ids.length
    ? await supabase.from("profiles").select("id, email, full_name").in("id", ids)
    : { data: [] as { id: string; email: string; full_name: string | null }[] };
  const pmap = new Map((profiles ?? []).map((p) => [p.id, p]));
  const rank = new Map((roles ?? []).map((r) => [r.key, r.rank as number]));
  const myRank = rank.get(ctx.org.role) ?? 0;
  const grantable = ROLE_KEYS.filter((r) => myRank >= 100 || (rank.get(r) ?? 999) < myRank);

  return (
    <div className="space-y-6">
      <PageHeader title={`Gestión de equipo — ${ctx.org.name}`}
        description="Integrantes, roles y acceso a ofertas solo de esta organización. Cada organización tiene su propio equipo: el rol de una persona aquí no le da acceso a tus otras organizaciones." />
      {canManage && (
        <Card>
          <CardHeader><CardTitle>Agregar integrante</CardTitle>
            <p className="text-xs text-muted-foreground">Si la persona aún no tiene cuenta, se guarda una invitación que se activa cuando se registre con este email. Tendrá acceso solo a las organizaciones marcadas abajo.</p></CardHeader>
          <CardContent>
            <ActionForm action={addMember} resetOnSuccess className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <Input name="email" type="email" placeholder="rep@empresa.com" required className="max-w-xs" aria-label="Email" />
                <Select name="role" defaultValue="closer" aria-label="Rol">
                  {grantable.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                </Select>
                <SubmitButton pendingText="Agregando…">Agregar</SubmitButton>
              </div>
              {otherOrgs.length > 0 && (
                <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                  <legend className="mb-1 text-xs text-muted-foreground">Organizaciones</legend>
                  <input type="hidden" name="org_picker" value="1" />
                  <label className="flex items-center gap-1.5"><input type="checkbox" name="orgs" value={ctx.org.id} defaultChecked /> {ctx.org.name}</label>
                  {otherOrgs.map((o) => (
                    <label key={o.id} className="flex items-center gap-1.5"><input type="checkbox" name="orgs" value={o.id} /> {o.name}</label>
                  ))}
                </fieldset>
              )}
            </ActionForm>
          </CardContent>
        </Card>
      )}
      {(invites?.length ?? 0) > 0 && (
        <Card>
          <CardHeader><CardTitle>Invitaciones pendientes ({invites!.length})</CardTitle>
            <p className="text-xs text-muted-foreground">Pídeles que se registren en esta app con exactamente este email. El acceso empieza cuando confirmen el email.</p></CardHeader>
          <CardContent className="divide-y divide-border p-0">
            {invites!.map((i) => (
              <div key={i.id} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                <span>{i.email}</span>
                <span className="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">{ROLE_LABELS[i.role_key as RoleKey] ?? i.role_key}</span>
                <span className="text-xs text-muted-foreground">{new Date(i.created_at).toLocaleDateString("es")}</span>
                {canManage && <span className="ml-auto"><RevokeInvite id={i.id} /></span>}
              </div>
            ))}
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader><CardTitle>Integrantes ({members?.length ?? 0})</CardTitle></CardHeader>
        <CardContent className="divide-y divide-border p-0">
          {(members ?? []).map((m) => {
            const p = pmap.get(m.user_id);
            const editable = canManage && m.user_id !== ctx.user.id && (myRank >= 100 || (rank.get(m.role_key) ?? 999) < myRank);
            return (
              <MemberRow key={m.id} id={m.id} userId={m.user_id} name={p?.full_name ?? p?.email ?? "Desconocido"} email={p?.email ?? ""}
                role={m.role_key as RoleKey} status={m.status as "active" | "suspended"} editable={editable} grantable={grantable}
                offers={offers ?? []} granted={(access ?? []).filter((a) => a.user_id === m.user_id).map((a) => a.offer_id)}
                showAccess={canManage && (rank.get(m.role_key) ?? 0) < 60} />
            );
          })}
        </CardContent>
      </Card>
    </div>
  );
}
