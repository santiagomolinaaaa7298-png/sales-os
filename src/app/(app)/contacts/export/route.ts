import { NextResponse } from "next/server";
import { getAppContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { getActiveOffers, getMembers } from "@/lib/sales/data";
import { toCsv } from "@/lib/csv";

export const dynamic = "force-dynamic";
const MAX = 20000;

/** CSV export of the contacts the user can see (RLS applies — this is the user's own client). */
export async function GET(req: Request) {
  const ctx = await getAppContext();
  if (!ctx.permissions.has("contacts.export")) return new NextResponse("Acceso denegado", { status: 403 });
  const offerFilter = new URL(req.url).searchParams.get("offer");
  const supabase = await createClient();
  const [members, offers] = await Promise.all([getMembers(ctx.org.id), getActiveOffers(ctx.org.id)]);
  const email = new Map(members.map((m) => [m.id, m.email]));
  const offerName = new Map(offers.map((o) => [o.id, o.name]));

  const contacts: { id: string; full_name: string; email: string | null; phone: string | null; offer_id: string; tags: string[]; setter_id: string | null; closer_id: string | null; created_at: string }[] = [];
  for (let from = 0; from < MAX; from += 1000) {
    let q = supabase.from("contacts").select("id, full_name, email, phone, offer_id, tags, setter_id, closer_id, created_at")
      .eq("organization_id", ctx.org.id).is("archived_at", null).order("created_at").range(from, from + 999);
    if (offerFilter && /^[0-9a-f-]{36}$/.test(offerFilter)) q = q.eq("offer_id", offerFilter);
    const { data, error } = await q;
    if (error) return new NextResponse("La exportación falló", { status: 500 });
    contacts.push(...(data ?? []));
    if ((data ?? []).length < 1000) break;
  }
  const stageOf = new Map<string, { stage: string; status: string; value: number | null }>();
  const ids = contacts.map((c) => c.id);
  const { data: stages } = await supabase.from("pipeline_stages").select("id, name").eq("organization_id", ctx.org.id);
  const sname = new Map((stages ?? []).map((s) => [s.id, s.name]));
  for (let i = 0; i < ids.length; i += 300) {
    const { data } = await supabase.from("opportunities").select("contact_id, stage_id, status, value, created_at")
      .in("contact_id", ids.slice(i, i + 300)).order("created_at", { ascending: false });
    for (const o of data ?? []) if (!stageOf.has(o.contact_id))
      stageOf.set(o.contact_id, { stage: sname.get(o.stage_id) ?? "", status: o.status, value: o.value == null ? null : Number(o.value) });
  }
  const rows = [["full_name", "email", "phone", "offer", "stage", "deal_status", "deal_value", "tags", "setter_email", "closer_email", "created_at"],
    ...contacts.map((c) => {
      const o = stageOf.get(c.id);
      return [c.full_name, c.email, c.phone, offerName.get(c.offer_id) ?? "", o?.stage ?? "", o?.status ?? "", o?.value ?? "",
        (c.tags ?? []).join(", "), c.setter_id ? email.get(c.setter_id) ?? "" : "", c.closer_id ? email.get(c.closer_id) ?? "" : "", c.created_at];
    })];
  const date = new Date().toISOString().slice(0, 10);
  return new NextResponse(toCsv(rows), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="contacts-${date}.csv"`,
      "cache-control": "no-store",
    },
  });
}
