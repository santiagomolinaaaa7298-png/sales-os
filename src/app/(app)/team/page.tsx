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

export default async function TeamPage() {
  const ctx = await requirePermission("members.read");
  const canManage = ctx.permissions.has("members.manage");
  const supabase = await createClient();
  const [{ data: members, error }, { data: offers }, { data: access }, { data: roles }] = await Promise.all([
    supabase.from("organization_memberships").select("id, user_id, role_key, status, created_at")
      .eq("organization_id", ctx.org.id).order("created_at"),
    supabase.from("offers").select("id, name").eq("organization_id", ctx.org.id).neq("status", "archived").order("name"),
    canManage ? supabase.from("offer_access").select("user_id, offer_id").eq("organization_id", ctx.org.id) : Promise.resolve({ data: [] }),
    supabase.from("roles").select("key, rank"),
  ]);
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
      <PageHeader title="Team Management" description="Members, roles and offer access. Managers see every offer; other roles only offers granted here." />
      {canManage && (
        <Card>
          <CardHeader><CardTitle>Add member</CardTitle>
            <p className="text-xs text-muted-foreground">The person must have signed up first. Email invitations arrive in Phase 5.</p></CardHeader>
          <CardContent>
            <ActionForm action={addMember} resetOnSuccess className="flex flex-wrap gap-2">
              <Input name="email" type="email" placeholder="rep@company.com" required className="max-w-xs" aria-label="Email" />
              <Select name="role" defaultValue="closer" aria-label="Role">
                {grantable.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
              </Select>
              <SubmitButton pendingText="Adding…">Add</SubmitButton>
            </ActionForm>
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader><CardTitle>Members ({members?.length ?? 0})</CardTitle></CardHeader>
        <CardContent className="divide-y divide-border p-0">
          {(members ?? []).map((m) => {
            const p = pmap.get(m.user_id);
            const editable = canManage && m.user_id !== ctx.user.id && (myRank >= 100 || (rank.get(m.role_key) ?? 999) < myRank);
            return (
              <MemberRow key={m.id} id={m.id} userId={m.user_id} name={p?.full_name ?? p?.email ?? "Unknown"} email={p?.email ?? ""}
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
