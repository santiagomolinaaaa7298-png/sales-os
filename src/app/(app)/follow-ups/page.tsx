import Link from "next/link";
import { getAppContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { getMembers, nameOf } from "@/lib/sales/data";
import { Card, CardContent, CardHeader, CardTitle, EmptyState } from "@/components/ui/card";
import { LocalTime } from "@/components/ui/datetime";
import { PageHeader } from "@/components/shell/page-header";

export default async function FollowUpsPage() {
  const ctx = await getAppContext();
  const supabase = await createClient();
  const [{ data: fus, error }, members] = await Promise.all([
    supabase.from("follow_ups").select("id, contact_id, owner_id, due_at, notes").eq("organization_id", ctx.org.id)
      .eq("status", "open").order("due_at").limit(300),
    getMembers(ctx.org.id),
  ]);
  if (error) throw new Error(error.message);
  const cids = [...new Set((fus ?? []).map((f) => f.contact_id))];
  const { data: contacts } = cids.length ? await supabase.from("contacts").select("id, full_name").in("id", cids) : { data: [] };
  const cname = new Map((contacts ?? []).map((c) => [c.id, c.full_name]));
  const now = Date.now();
  const overdue = (fus ?? []).filter((f) => new Date(f.due_at).getTime() < now);
  const later = (fus ?? []).filter((f) => new Date(f.due_at).getTime() >= now);

  const List = ({ items }: { items: typeof overdue }) => (
    <CardContent className="divide-y divide-border p-0">
      {items.map((f) => (
        <div key={f.id} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
          <div className="min-w-48 flex-1">
            <Link href={`/contacts/${f.contact_id}`} className="font-medium hover:underline">{cname.get(f.contact_id) ?? "Contacto"}</Link>
            {f.notes && <div className="text-xs text-muted-foreground">{f.notes}</div>}
          </div>
          <span className="text-xs text-muted-foreground">{nameOf(members, f.owner_id)}</span>
          <span className="text-xs"><LocalTime iso={f.due_at} /></span>
        </div>
      ))}
    </CardContent>
  );

  return (
    <div className="space-y-6">
      <PageHeader title="Seguimientos" description="Se crean cuando una llamada se reporta como seguimiento. Complétalos desde Tareas." />
      {(fus ?? []).length === 0 ? <EmptyState title="No hay seguimientos abiertos" /> : (
        <>
          {overdue.length > 0 && <Card className="border-destructive/40"><CardHeader><CardTitle>Vencidos ({overdue.length})</CardTitle></CardHeader><List items={overdue} /></Card>}
          {later.length > 0 && <Card><CardHeader><CardTitle>Próximos ({later.length})</CardTitle></CardHeader><List items={later} /></Card>}
        </>
      )}
    </div>
  );
}
