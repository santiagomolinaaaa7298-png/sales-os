"use client";
import { useTransition } from "react";
import { toast } from "sonner";
import { ROLE_LABELS, type RoleKey } from "@/lib/auth/roles";
import { changeMemberRole, setMemberStatus, toggleOfferAccess } from "@/lib/orgs/actions";
import type { ActionResult } from "@/lib/actions";
import { Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

const report = (r: ActionResult): void => { if (r.ok) toast.success(r.message ?? "Guardado"); else toast.error(r.error); };

export function MemberRow(p: {
  id: string; userId: string; name: string; email: string; role: RoleKey; status: "active" | "suspended";
  editable: boolean; grantable: readonly RoleKey[]; offers: { id: string; name: string }[]; granted: string[]; showAccess: boolean;
}) {
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-wrap items-center gap-3 px-5 py-3">
      <div className="min-w-48 flex-1">
        <div className="text-sm font-medium">{p.name}</div>
        <div className="text-xs text-muted-foreground">{p.email}</div>
      </div>
      {p.status === "suspended" && <Badge className="text-destructive">Suspendido</Badge>}
      {p.editable ? (
        <Select aria-label={`Rol de ${p.name}`} defaultValue={p.role} disabled={pending}
          onChange={(e) => start(async () => report(await changeMemberRole(p.id, e.target.value)))}>
          {p.grantable.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
        </Select>
      ) : <Badge>{ROLE_LABELS[p.role]}</Badge>}
      {p.editable && (
        <Button variant="ghost" size="sm" disabled={pending}
          onClick={() => start(async () => report(await setMemberStatus(p.id, p.status === "active" ? "suspended" : "active")))}>
          {p.status === "active" ? "Suspender" : "Reactivar"}
        </Button>
      )}
      {p.showAccess && p.offers.length > 0 && (
        <div className="flex w-full flex-wrap gap-3 pl-0 text-xs text-muted-foreground">
          Acceso a ofertas:
          {p.offers.map((o) => (
            <label key={o.id} className="flex items-center gap-1">
              <input type="checkbox" defaultChecked={p.granted.includes(o.id)} disabled={pending}
                onChange={(e) => { const g = e.target.checked; start(async () => report(await toggleOfferAccess(p.userId, o.id, g))); }} />
              {o.name}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
