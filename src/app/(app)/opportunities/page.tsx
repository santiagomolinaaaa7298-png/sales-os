import Link from "next/link";
import { redirect } from "next/navigation";
import { getAppContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { getActiveOffers, getMembers, nameOf } from "@/lib/sales/data";
import { Badge, Card, EmptyState } from "@/components/ui/card";
import { LocalTime } from "@/components/ui/datetime";
import { PageHeader } from "@/components/shell/page-header";

export default async function OpportunitiesPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const ctx = await getAppContext();
  if (!ctx.permissions.has("contacts.read_all") && !ctx.permissions.has("contacts.read_own")) redirect("/overview?denied=opportunities");
  const { status = "open" } = await searchParams;
  const supabase = await createClient();
  let q = supabase.from("opportunities").select("id, contact_id, offer_id, stage_id, value, status, setter_id, closer_id, updated_at, closed_at")
    .eq("organization_id", ctx.org.id).order("updated_at", { ascending: false }).limit(300);
  if (status !== "all") q = q.eq("status", status);
  const [{ data: opps, error }, members, offers] = await Promise.all([q, getMembers(ctx.org.id), getActiveOffers(ctx.org.id)]);
  if (error) throw new Error(error.message);
  const cids = [...new Set((opps ?? []).map((o) => o.contact_id))];
  const sids = [...new Set((opps ?? []).map((o) => o.stage_id))];
  const [{ data: contacts }, { data: stages }] = await Promise.all([
    cids.length ? supabase.from("contacts").select("id, full_name").in("id", cids.slice(0, 300)) : Promise.resolve({ data: [] as { id: string; full_name: string }[] }),
    sids.length ? supabase.from("pipeline_stages").select("id, name").in("id", sids) : Promise.resolve({ data: [] as { id: string; name: string }[] }),
  ]);
  const cname = new Map((contacts ?? []).map((c) => [c.id, c.full_name]));
  const sname = new Map((stages ?? []).map((s) => [s.id, s.name]));
  const oname = new Map(offers.map((o) => [o.id, o.name]));

  return (
    <div className="space-y-6">
      <PageHeader title="Opportunities" description="Every deal, one row each. Use the Pipeline to move them.">
        <div className="flex gap-1 text-sm">
          {["open", "won", "lost", "all"].map((s) => (
            <Link key={s} href={`?status=${s}`} className={`rounded-md px-3 py-1.5 capitalize ${status === s ? "bg-muted font-medium" : "text-muted-foreground hover:bg-muted"}`}>{s}</Link>
          ))}
        </div>
      </PageHeader>
      {(opps ?? []).length === 0 ? <EmptyState title="No opportunities" /> : (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr><th className="px-5 py-2 font-medium">Contact</th><th className="px-3 py-2 font-medium">Stage</th><th className="px-3 py-2 font-medium">Value</th>
                <th className="px-3 py-2 font-medium">Offer</th><th className="px-3 py-2 font-medium">Setter</th><th className="px-3 py-2 font-medium">Closer</th><th className="px-3 py-2 font-medium">Updated</th></tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(opps ?? []).map((o) => (
                <tr key={o.id} className="hover:bg-muted/50">
                  <td className="px-5 py-2.5"><Link href={`/contacts/${o.contact_id}`} className="font-medium hover:underline">{cname.get(o.contact_id) ?? "Contact"}</Link></td>
                  <td className="px-3 py-2.5"><Badge>{sname.get(o.stage_id) ?? "—"}</Badge></td>
                  <td className="px-3 py-2.5 tabular-nums">{o.value != null ? Number(o.value).toLocaleString() : "—"}</td>
                  <td className="px-3 py-2.5 text-muted-foreground">{oname.get(o.offer_id) ?? "—"}</td>
                  <td className="px-3 py-2.5 text-muted-foreground">{nameOf(members, o.setter_id)}</td>
                  <td className="px-3 py-2.5 text-muted-foreground">{nameOf(members, o.closer_id)}</td>
                  <td className="px-3 py-2.5 text-muted-foreground"><LocalTime iso={o.updated_at} mode="date" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
